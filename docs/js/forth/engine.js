// A deliberately small, DOM-independent Forth virtual machine.
(function (root) {
  'use strict';
  const words = typeof module === 'object' && module.exports ? require('./words.js') : root.FORTH_WORDS;
  const owns = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
  const numberPattern = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
  const reserved = new Set([':', ';']);

  function tokenize(source) {
    const tokens = [];
    const input = String(source);
    let i = 0;
    while (i < input.length) {
      if (/\s/.test(input[i])) { i++; continue; }
      if (input[i] === '\\') {
        while (i < input.length && input[i] !== '\n') i++;
        continue;
      }
      if (input[i] === '(') {
        const end = input.indexOf(')', i + 1);
        if (end === -1) throw new Error('Unclosed parenthesis comment');
        i = end + 1;
        continue;
      }
      const start = i;
      while (i < input.length && !/\s/.test(input[i])) i++;
      tokens.push(input.slice(start, i).toLowerCase());
    }
    return tokens;
  }

  function validateName(name) {
    if (!name || owns(words, name) || reserved.has(name) || numberPattern.test(name)) {
      throw new Error('Invalid or reserved word name: ' + (name || '(missing)'));
    }
  }

  // Compile matching control words into local jump targets. Each call frame has
  // its own instruction pointer; loops do not grow the JavaScript call stack.
  function compile(tokens, allowDefinitions = true) {
    const code = [];
    const open = [];
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      const at = code.length;
      const instruction = { token };
      if (token === ':') {
        if (!allowDefinitions || open.length) throw new Error('Definitions must be at the top level');
        const name = tokens[++i];
        validateName(name);
        const end = tokens.indexOf(';', i + 1);
        if (end < 0) throw new Error('Missing ; for definition: ' + name);
        const body = tokens.slice(i + 1, end);
        instruction.definition = { name, body, code: compile(body, false) };
        i = end;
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

  class ForthInterpreter {
    constructor({ write = () => {}, maxSteps = 10000, maxDepth = 128 } = {}) {
      this.stack = [];
      this.dictionary = words;
      this.userWords = Object.create(null);
      this.compiled = Object.create(null);
      this.write = write;
      this.maxSteps = maxSteps;
      this.maxDepth = maxDepth;
      this.frames = [];
      this.steps = 0;
      this.last = null;
    }
    require(count) {
      if (this.stack.length < count) throw new Error('Stack underflow (need ' + count + ')');
    }
    clearStack() { this.stack.length = 0; }
    clearDictionary() {
      this.userWords = Object.create(null);
      this.compiled = Object.create(null);
    }
    defineWord(name, body, code = compile(body, false)) {
      validateName(name);
      this.userWords[name] = body.slice();
      this.compiled[name] = code;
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
    stop() { this.frames.length = 0; }
    start(source) {
      this.stop();
      this.steps = 0;
      this.last = null;
      const code = compile(tokenize(source));
      if (code.length) this.frames.push({ code, ip: 0, name: 'program' });
    }
    step() {
      if (!this.active) return { done: true };
      try {
        if (this.steps >= this.maxSteps) throw new Error('Execution limit reached (' + this.maxSteps + ' steps)');
        const frame = this.frames.at(-1);
        const inst = frame.code[frame.ip++];
        this.steps++;
        this.last = { token: inst.definition ? ': ' + inst.definition.name : inst.token, frame: frame.name };
        this.runInstruction(inst, frame);
        while (this.active && this.frames.at(-1).ip >= this.frames.at(-1).code.length) this.frames.pop();
        return { done: !this.active, ...this.last, steps: this.steps };
      } catch (error) {
        this.stop();
        throw error;
      }
    }
    runInstruction(inst, frame) {
      const token = inst.token;
      if (inst.definition) {
        const { name, body, code } = inst.definition;
        this.defineWord(name, body, code);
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
      } else if (owns(this.compiled, token)) {
        if (this.frames.length >= this.maxDepth) throw new Error('Call-depth limit reached');
        const code = this.compiled[token];
        if (code.length) this.frames.push({ code, ip: 0, name: token });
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
