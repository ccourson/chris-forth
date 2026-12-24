// A deliberately small, DOM-independent Forth virtual machine.
(function (root) {
  'use strict';
  const words = typeof module === 'object' && module.exports ? require('./words.js') : root.FORTH_WORDS;
  const owns = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
  const numberPattern = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
  const reserved = new Set([':', ';']);

  // Keep an optional source map alongside tokens, without changing the saved
  // dictionary format or the public tokenize() result.
  function scanTokens(source, sourceId) {
    const tokens = [];
    const input = String(source);
    let i = 0, line = 1, column = 1;
    const advance = () => {
      if (input[i] === '\n') { line++; column = 1; }
      else column++;
      i++;
    };
    while (i < input.length) {
      if (/\s/.test(input[i])) { advance(); continue; }
      if (input[i] === '\\') {
        while (i < input.length && input[i] !== '\n') advance();
        continue;
      }
      if (input[i] === '(') {
        const end = input.indexOf(')', i + 1);
        if (end === -1) throw new Error('Unclosed parenthesis comment');
        while (i <= end) advance();
        continue;
      }
      const start = i;
      const location = { sourceId, line, column, start };
      while (i < input.length && !/\s/.test(input[i])) advance();
      location.end = i;
      tokens.push({ token: input.slice(start, i).toLowerCase(), location });
    }
    return tokens;
  }

  function tokenize(source) {
    return scanTokens(source).map(({ token }) => token);
  }
  const tokenValue = (entry) => typeof entry === 'string' ? entry : entry?.token;

  function validateName(name) {
    if (typeof name !== 'string' || !name || /\s/.test(name) || /^[\\(]/.test(name) || owns(words, name) || reserved.has(name) || numberPattern.test(name)) {
      throw new Error('Invalid or reserved word name: ' + (name || '(missing)'));
    }
  }

  // Compile matching control words into local jump targets. Each call frame has
  // its own instruction pointer; loops do not grow the JavaScript call stack.
  function compile(tokens, allowDefinitions = true) {
    const code = [];
    const open = [];
    for (let i = 0; i < tokens.length; i++) {
      const entry = tokens[i];
      const token = tokenValue(entry);
      const at = code.length;
      const instruction = { token, location: entry?.location || null };
      if (token === ':') {
        if (!allowDefinitions || open.length) throw new Error('Definitions must be at the top level');
        const name = tokenValue(tokens[++i]);
        validateName(name);
        const end = tokens.findIndex((entry, index) => index > i && tokenValue(entry) === ';');
        if (end < 0) throw new Error('Missing ; for definition: ' + name);
        const body = tokens.slice(i + 1, end);
        instruction.definition = { name, body: body.map(tokenValue), code: compile(body, false) };
        i = end;
      } else if (token === 'constant' || token === 'variable') {
        if (!allowDefinitions || open.length) throw new Error('Definitions must be at the top level');
        const name = tokenValue(tokens[++i]);
        validateName(name);
        instruction.namedDefinition = { name, kind: token };
      } else if (token === ';') {
        throw new Error('Unexpected ;');
      } else if (token === 'if' || token === 'begin') {
        open.push({ token, at });
      } else if (token === 'else') {
        const previous = open.pop();
        if (!previous || previous.token !== 'if') throw new Error('Unexpected else');
        code[previous.at].jump = at + 1;
        open.push({ token, at });
      } else if (token === 'then') {
        const previous = open.pop();
        if (!previous || !['if', 'else'].includes(previous.token)) throw new Error('Unexpected then');
        code[previous.at].jump = at + 1;
      } else if (token === 'until') {
        const previous = open.pop();
        if (!previous || previous.token !== 'begin') throw new Error('Unexpected until');
        instruction.jump = previous.at + 1;
      }
      code.push(instruction);
    }
    if (open.length) throw new Error('Unclosed ' + open.at(-1).token + ' block');
    return code;
  }

  // A cancellable timer also provides a real event-loop yield for long runs.
  // Unlike a resolved Promise, this lets the browser paint and handle Stop.
  function delay(milliseconds, signal) {
    return new Promise((resolve, reject) => {
      if (signal.aborted) { reject(signal.reason); return; }
      const abort = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        reject(signal.reason);
      };
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', abort);
        resolve();
      }, milliseconds);
      signal.addEventListener('abort', abort, { once: true });
    });
  }

  class ForthInterpreter {
    constructor({ write = () => {}, maxSteps = 10000, maxDepth = 128, maxCells = 4096 } = {}) {
      this.stack = [];
      this.dictionary = words;
      this.clearDictionary();
      this.maxCells = maxCells;
      this.write = write;
      this.maxSteps = maxSteps;
      this.maxDepth = maxDepth;
      this.frames = [];
      this.steps = 0;
      this.last = null;
      this.sourceId = 0;
      this.session = null;
      this.waiting = null;
    }
    require(count) {
      if (this.stack.length < count) throw new Error('Stack underflow (need ' + count + ')');
    }
    requireAddress(address) {
      if (!Number.isInteger(address) || address < 0 || address >= this.memory.length) {
        throw new Error('Invalid memory address: ' + address);
      }
    }
    clearStack() { this.stack.length = 0; }
    clearDictionary() {
      this.userWords = Object.create(null);
      this.compiled = Object.create(null);
      this.constants = Object.create(null);
      this.variables = Object.create(null);
      this.memory = [];
    }
    get customNames() {
      return [...Object.keys(this.userWords), ...Object.keys(this.constants), ...Object.keys(this.variables)];
    }
    removeName(name) {
      delete this.userWords[name];
      delete this.compiled[name];
      delete this.constants[name];
      delete this.variables[name];
    }
    defineWord(name, body, code = compile(body, false)) {
      validateName(name);
      this.removeName(name);
      this.userWords[name] = body.slice();
      this.compiled[name] = code;
    }
    defineConstant(name, value) {
      validateName(name);
      if (!Number.isFinite(value)) throw new Error('Invalid constant value');
      this.removeName(name);
      this.constants[name] = value;
    }
    defineVariable(name) {
      validateName(name);
      if (this.memory.length >= this.maxCells) throw new Error('Memory limit reached (' + this.maxCells + ' cells)');
      this.removeName(name);
      this.variables[name] = this.memory.length;
      this.memory.push(0);
    }
    // Save the cell array as well as address bindings: this preserves pointers
    // stored in variables and keeps existing custom-word saves compatible.
    snapshotState() {
      return {
        userWords: Object.fromEntries(Object.entries(this.userWords).map(([name, body]) => [name, body.slice()])),
        constants: { ...this.constants },
        variables: { ...this.variables },
        memory: this.memory.slice()
      };
    }
    restoreState(state) {
      if (!state || typeof state !== 'object' || Array.isArray(state)) return 1;
      this.clearDictionary();
      let skipped = this.restoreWords(state.userWords);
      const entries = (value) => value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value) : [];
      if (state.memory !== undefined) {
        if (Array.isArray(state.memory) && state.memory.length <= this.maxCells && state.memory.every(Number.isFinite)) {
          this.memory = state.memory.slice();
        } else skipped++;
      }
      for (const [rawName, value] of entries(state.constants)) {
        try { this.defineConstant(rawName.toLowerCase(), value); }
        catch (_) { skipped++; }
      }
      for (const [rawName, address] of entries(state.variables)) {
        try {
          const name = rawName.toLowerCase();
          validateName(name);
          this.requireAddress(address);
          this.removeName(name);
          this.variables[name] = address;
        } catch (_) { skipped++; }
      }
      return skipped;
    }
    // The persistence shape remains compatible with the original forthState.
    restoreWords(state) {
      if (!state || typeof state !== 'object' || Array.isArray(state)) return 0;
      let skipped = 0;
      for (const [rawName, rawBody] of Object.entries(state)) {
        try {
          if (!Array.isArray(rawBody) || !rawBody.every((t) => typeof t === 'string')) throw new Error('Invalid body');
          this.defineWord(rawName.toLowerCase(), rawBody.map((token) => token.toLowerCase()));
        } catch (_) { skipped++; }
      }
      return skipped;
    }
    get active() { return this.frames.length > 0; }
    // The next instruction is the true program counter, including jumps and
    // calls into user words. A sourceId prevents a stored definition from
    // accidentally pointing to an unrelated line in a new editor program.
    describeInstruction(inst, frame) {
      const callSite = this.frames.slice().reverse().find(
        (entry) => entry.callSite?.sourceId === this.sourceId
      )?.callSite || null;
      return {
        token: inst.definition ? ': ' + inst.definition.name : inst.namedDefinition ? inst.token + ' ' + inst.namedDefinition.name : inst.token,
        frame: frame.name,
        location: inst.location,
        callSite
      };
    }
    get next() {
      const frame = this.frames.at(-1);
      // While an async instruction is pending, its frame has already advanced
      // but cannot be unwound until that instruction settles.
      if (this.waiting) return null;
      return frame ? this.describeInstruction(frame.code[frame.ip], frame) : null;
    }
    stop() {
      const session = this.session;
      this.session = null;
      this.waiting = null;
      this.frames.length = 0;
      if (session) session.controller.abort();
    }
    start(source) {
      this.stop();
      this.steps = 0;
      this.last = null;
      const code = compile(scanTokens(source, ++this.sourceId));
      this.session = { controller: new AbortController(), running: false };
      if (code.length) this.frames.push({ code, ip: 0, name: 'program' });
    }
    // Async primitives receive the session's signal. They must cooperate with
    // cancellation and check it before applying any effects after an await.
    delay(milliseconds, signal) { return delay(milliseconds, signal); }
    step() {
      this.assertIdle();
      return this.performStep(false);
    }
    async stepAsync() {
      this.assertIdle();
      return this.performStep(true);
    }
    assertIdle() {
      if (this.waiting || this.session?.running) throw new Error('Execution already in progress');
    }
    finishStep() {
      while (this.active && this.frames.at(-1).ip >= this.frames.at(-1).code.length) this.frames.pop();
      return { done: !this.active, ...this.last, steps: this.steps };
    }
    performStep(allowAsync) {
      if (!this.active) return { done: true };
      const session = this.session;
      try {
        if (this.steps >= this.maxSteps) throw new Error('Execution limit reached (' + this.maxSteps + ' steps)');
        const frame = this.frames.at(-1);
        const inst = frame.code[frame.ip++];
        this.steps++;
        this.last = this.describeInstruction(inst, frame);
        const primitive = owns(this.dictionary, inst.token) ? this.dictionary[inst.token] : null;
        if (primitive?.async) {
          if (!allowAsync) throw new Error("Word '" + inst.token + "' requires asynchronous execution (stepAsync or executeAsync)");
          this.waiting = this.last;
          const result = primitive.run(this, session.controller.signal);
          return Promise.resolve(result).then(
            () => {
              if (this.session !== session) return { done: true, stopped: true };
              this.waiting = null;
              return this.finishStep();
            },
            (error) => {
              if (this.session !== session) return { done: true, stopped: true };
              this.stop();
              throw error;
            }
          );
        }
        this.runInstruction(inst, frame);
        return this.finishStep();
      } catch (error) {
        this.stop();
        throw error;
      }
    }
    // Continue the current program in bounded batches. The observer sees
    // both entry to a wait and completion of a batch/async instruction.
    async runAsync({ onProgress = () => {}, quantum = 128 } = {}) {
      this.assertIdle();
      if (!Number.isSafeInteger(quantum) || quantum < 1) throw new Error('Invalid execution quantum');
      if (!this.active) return { done: true, stopped: false, steps: this.steps };
      const session = this.session;
      session.running = true;
      const signal = session.controller.signal;
      let batch = 0;
      const stopped = () => ({ done: true, stopped: true });
      try {
        while (this.session === session && this.active) {
          const result = this.performStep(true);
          if (this.waiting) {
            onProgress();
            await result;
            if (this.session !== session) return stopped();
            onProgress();
            batch = 0;
          } else if (++batch >= quantum && this.active) {
            onProgress();
            await delay(0, signal);
            batch = 0;
          }
        }
        return this.session === session ? { done: true, stopped: false, steps: this.steps } : stopped();
      } catch (error) {
        if (signal.aborted && this.session !== session && error === signal.reason) return stopped();
        if (this.session === session) this.stop();
        throw error;
      } finally {
        session.running = false;
      }
    }
    async executeAsync(source, options) {
      this.start(source);
      const session = this.session;
      const result = await this.runAsync(options);
      if (result.stopped || this.session !== session) throw session.controller.signal.reason || new Error('Execution stopped');
      return this.stack.slice();
    }
    runInstruction(inst, frame) {
      const token = inst.token;
      if (inst.definition) {
        const { name, body, code } = inst.definition;
        this.defineWord(name, body, code);
      } else if (inst.namedDefinition) {
        const { name, kind } = inst.namedDefinition;
        if (kind === 'constant') {
          this.require(1);
          this.defineConstant(name, this.stack.at(-1));
          this.stack.pop();
        } else this.defineVariable(name);
      } else if (token === 'if' || token === 'until') {
        this.require(1);
        if (this.stack.pop() === 0) frame.ip = inst.jump;
      } else if (token === 'else') {
        frame.ip = inst.jump;
      } else if (token === 'then' || token === 'begin') {
        // These are visible stepping points but need no runtime action.
      } else if (numberPattern.test(token)) {
        const value = Number(token);
        if (!Number.isFinite(value)) throw new Error('Number out of range: ' + token);
        this.stack.push(value);
      } else if (owns(this.dictionary, token)) {
        this.dictionary[token].run(this);
      } else if (owns(this.constants, token)) {
        this.stack.push(this.constants[token]);
      } else if (owns(this.variables, token)) {
        this.stack.push(this.variables[token]);
      } else if (owns(this.compiled, token)) {
        if (this.frames.length >= this.maxDepth) throw new Error('Call-depth limit reached');
        const code = this.compiled[token];
        if (code.length) this.frames.push({ code, ip: 0, name: token, callSite: inst.location });
      } else {
        throw new Error("Unknown word: '" + token + "'");
      }
    }
    execute(source) {
      this.start(source);
      while (this.active) this.step();
      return this.stack.slice();
    }
  }

  if (typeof module === 'object' && module.exports) module.exports = { ForthInterpreter, tokenize, compile };
  else root.ForthInterpreter = ForthInterpreter;
})(globalThis);
