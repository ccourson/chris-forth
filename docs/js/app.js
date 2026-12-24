// Workbench UI: the engine has no dependency on any of these DOM elements.
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const editor = $('editor');
  const input = $('input');
  const output = $('output');
  const examples = {
    square: '\\ Define a reusable word\n: square dup * ;\n\n\\ Calculate 7 squared\n7 square\n\ndup .',
    arithmetic: '\\ Arithmetic is postfix: operands, then operator\n12 8 +\n3 *\ndup .',
    stack: '\\ Watch the top of the stack change\n10 20\nswap\nover\ndup\ndrop',
    conditional: '\\ The flag controls which branch runs\n: choose if 100 else 200 then ;\n\n1 choose\n0 choose',
    loop: '\\ Count down to zero\n: countdown begin dup . 1 - dup 0 = until drop ;\n\n5 countdown',
    memory: '\\ Named values and a writable memory cell\n500 constant center\nvariable target\n\ncenter target !\ntarget @ 20 + target !\ntarget @\n.s',
    timing: '\\ Count down with a half-second pause\n: timed-count\n  begin\n    dup .\n    500 ms\n    1 - dup 0=\n  until drop ;\n\n5 timed-count',
    limits: '\\ Keep a value between 0 and 1000\n: clamp 0 max 1000 min ;\n\n-20 clamp .\n1450 clamp .\n500 clamp .'
  };
  const stateKey = 'forthState';
  const draftKey = 'chrisForth.workbench.draft';
  const history = [];
  let historyIndex = 0;
  let historyDraft = '';
  let filter = 'all';
  let selected = 'dup';
  let dictionarySignature = '';
  let storageAvailable = true;
  let initialLoad = true;
  let programSession = false;
  let busy = false;
  // Ignore completions from a canceled program, even if another has started.
  let operationId = 0;
  let stepTrace = false;
  let executionMarker = null;
  let outputLimitNoted = false;

  function appendLog(message, kind = 'info') {
    const line = document.createElement('div');
    line.className = 'log-line log-' + kind;
    line.textContent = message;
    output.append(line);
    // A bounded console keeps a long-running program from filling the DOM.
    while (output.childElementCount > 400) {
      output.firstElementChild.remove();
      outputLimitNoted = true;
    }
    output.scrollTop = output.scrollHeight;
  }

  const vm = new ForthInterpreter({ write: (message) => appendLog(message, 'result') });
  // Expose the tiny VM for educational inspection in browser DevTools.
  window.forth = vm;
  window.addEventListener('resize', scrollEditor);

  function storageRead(key) {
    try { return localStorage.getItem(key); }
    catch (_) { storageAvailable = false; return null; }
  }
  function storageWrite(key, value) {
    try { localStorage.setItem(key, value); }
    catch (_) { storageAvailable = false; }
    $('save-state').textContent = storageAvailable ? 'Custom words saved locally' : 'Local storage unavailable';
  }
  function persistWords(serialized) {
    storageWrite(stateKey, serialized);
  }

  function textElement(tag, className, text) {
    const el = document.createElement(tag);
    el.className = className;
    el.textContent = text;
    return el;
  }
  function updateStack() {
    $('stack-depth').textContent = vm.stack.length;
    $('top-value').textContent = vm.stack.length ? String(vm.stack.at(-1)) : '—';
    const list = $('stack');
    list.replaceChildren();
    if (!vm.stack.length) {
      const empty = textElement('div', 'stack-empty', '');
      empty.append(textElement('strong', '', 'Stack is empty'), document.createTextNode('Run a program or enter a number.'));
      list.append(empty);
      return;
    }
    // Index 0 is the bottom. For a very deep stack show the top 100 entries.
    for (let index = vm.stack.length - 1; index >= Math.max(0, vm.stack.length - 100); index--) {
      const top = index === vm.stack.length - 1;
      const row = textElement('div', 'stack-row' + (top ? ' top' : ''), '');
      const address = textElement('span', 'stack-address', '#' + index);
      if (top) address.append(textElement('span', 'stack-top-tag', 'TOP'));
      row.append(address, textElement('span', 'stack-value', String(vm.stack[index])));
      list.append(row);
    }
    if (vm.stack.length > 100) list.append(textElement('div', 'empty-state', (vm.stack.length - 100) + ' older values below'));
  }

  function getWord(name) {
    if (Object.prototype.hasOwnProperty.call(vm.dictionary, name)) return vm.dictionary[name];
    if (Object.prototype.hasOwnProperty.call(vm.userWords, name)) {
      return { category: 'Custom', effect: ': ' + name + ' ' + vm.userWords[name].join(' ') + ' ;', description: 'User-defined word.' };
    }
    if (Object.prototype.hasOwnProperty.call(vm.constants, name)) {
      const value = vm.constants[name];
      return { category: 'Constants', effect: '( -- ' + value + ' )', label: '= ' + value, description: 'Constant value ' + value + '. Executing this word pushes the value onto the stack.' };
    }
    if (Object.prototype.hasOwnProperty.call(vm.variables, name)) {
      const address = vm.variables[name];
      const value = vm.memory[address];
      return { category: 'Variables', effect: '( -- addr )', label: '#' + address + ' = ' + value,
        description: 'Memory cell #' + address + ' currently holds ' + value + '. Executing the variable pushes its address. Use @ to read and ! to write its value.' };
    }
    return null;
  }

  function showHelp(name) {
    selected = name;
    const entry = getWord(name);
    const help = $('help');
    help.replaceChildren();
    if (!entry) {
      help.append(textElement('p', 'help-desc', 'Select a word in the dictionary to inspect its definition.'));
      $('insert-word').disabled = true;
      return;
    }
    const heading = textElement('div', 'help-word', '');
    heading.append(textElement('code', 'help-name', name), textElement('span', 'help-category', entry.category));
    help.append(heading, textElement('code', 'help-effect', entry.effect), textElement('p', 'help-desc', entry.description));
    $('insert-word').disabled = programSession;
    document.querySelectorAll('.word-button').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.word === name)));
  }

  function renderDictionary() {
    const names = Object.keys(vm.dictionary);
    const custom = vm.customNames.sort();
    const list = $('dictionary');
    $('word-count').textContent = names.length + ' built-in · ' + custom.length + ' custom';
    $('clear-dictionary-button').disabled = !custom.length || programSession;
    const query = $('word-search').value.trim().toLowerCase();
    const groups = new Map();
    const add = (name, type) => {
      const entry = getWord(name);
      if (filter !== 'all' && filter !== type) return;
      if (query && !(name + ' ' + entry.description + ' ' + entry.category).toLowerCase().includes(query)) return;
      if (!groups.has(entry.category)) groups.set(entry.category, []);
      groups.get(entry.category).push(name);
    };
    names.forEach((name) => add(name, 'builtin'));
    custom.forEach((name) => add(name, 'user'));
    list.replaceChildren();
    for (const [category, group] of groups) {
      const section = textElement('div', 'word-group', '');
      section.append(textElement('h3', 'group-label', category));
      for (const name of group) {
        const entry = getWord(name);
        const button = textElement('button', 'word-button', '');
        button.type = 'button';
        button.dataset.word = name;
        button.setAttribute('aria-pressed', String(name === selected));
        button.title = entry.description;
        button.append(textElement('code', '', name), textElement('span', 'effect', entry.label || (category === 'Custom' ? 'definition' : entry.effect)));
        button.addEventListener('click', () => showHelp(name));
        section.append(button);
      }
      list.append(section);
    }
    if (!groups.size) list.append(textElement('div', 'empty-state', query ? 'No matching words.' : 'No custom words yet. Define a word, constant or variable.'));
    if (!getWord(selected)) selected = 'dup';
    showHelp(selected);
  }

  function updateRuntime(message = 'Ready', style = '') {
    const state = $('run-state');
    state.className = 'state-label' + (style ? ' ' + style : '');
    state.replaceChildren(textElement('span', 'status-dot', ''), document.createTextNode(message));
    $('steps').textContent = String(vm.steps);
    $('last-word').textContent = vm.last?.token || '—';
    $('frame').textContent = vm.last?.frame || '—';
    $('stop-button').disabled = !programSession;
    $('run-button').textContent = busy ? (vm.waiting ? 'Waiting…' : 'Running…') : programSession ? '▶ Continue' : '▶ Run';
    $('run-button').disabled = busy;
    $('step-button').disabled = busy;
    editor.readOnly = programSession;
    $('load-example').disabled = programSession;
    $('example-select').disabled = programSession;
    $('clear-editor').disabled = programSession;
    $('clear-button').disabled = programSession;
    $('clear-dictionary-button').disabled = programSession || !vm.customNames.length;
    $('insert-word').disabled = programSession || !getWord(selected);
    input.disabled = programSession;
    $('repl-run').disabled = programSession;
    updateStack();
    const signature = JSON.stringify(vm.snapshotState());
    if (signature !== dictionarySignature) {
      dictionarySignature = signature;
      renderDictionary();
      if (!initialLoad) persistWords(signature);
    }
    updateExecutionMarker(message);
  }

  // Show the true next instruction when paused, not simply the next text line.
  // Saved words may have no source in this editor; highlight their call site.
  function updateExecutionMarker(message) {
    executionMarker = null;
    if (stepTrace) {
      const next = vm.waiting || (programSession ? vm.next : vm.last);
      if (next) {
        const direct = next.location?.sourceId === vm.sourceId;
        const location = direct ? next.location : next.callSite;
        const mode = vm.waiting ? 'waiting' : programSession ? 'next' : message === 'Error' ? 'error' : 'last';
        const prefix = mode === 'waiting' ? 'Waiting at' : mode === 'next' ? 'Next' : mode === 'error' ? 'Error at' : message === 'Stopped' ? 'Stopped at' : 'Last step';
        if (location) {
          const label = direct
            ? prefix + ': line ' + location.line + ' · ' + next.token
            : prefix + ': ' + next.token + ' in ' + next.frame + ' (call line ' + location.line + ')';
          executionMarker = { ...location, mode, label, direct };
        }
      }
    }
    const position = $('execution-position');
    position.hidden = !executionMarker;
    position.textContent = executionMarker?.label || '';
    position.className = executionMarker ? 'execution-position ' + executionMarker.mode : '';
    syncEditor();
    revealExecutionLine();
  }

  function syncEditor() {
    const lines = editor.value.split('\n').length;
    const gutter = document.createDocumentFragment();
    for (let line = 1; line <= lines; line++) {
      const selected = executionMarker?.line === line;
      const row = textElement('span', 'line-number' + (selected ? ' execution-' + executionMarker.mode : ''), String(line));
      if (selected) row.title = executionMarker.label;
      gutter.append(row);
    }
    $('line-numbers').replaceChildren(gutter);
    const pre = $('code-highlight');
    const fragment = document.createDocumentFragment();
    // Color tokens as text nodes rather than injecting source as HTML.
    const re = /\\[^\n]*|\([^)]*\)|[^\s]+|\s+/g;
    for (const match of editor.value.matchAll(re)) {
      const token = match[0];
      const lower = token.toLowerCase();
      let kind = '';
      if (token[0] === '\\' || token[0] === '(') kind = 'comment';
      else if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(token)) kind = 'number';
      else if ([':', ';', 'if', 'else', 'then', 'begin', 'until', 'constant', 'variable'].includes(lower)) kind = 'control';
      else if (getWord(lower)) kind = 'word';
      const current = executionMarker && match.index === executionMarker.start;
      const classes = [kind ? 'token-' + kind : '', current ? 'execution-token ' + executionMarker.mode : ''].filter(Boolean).join(' ');
      fragment.append(classes ? textElement('span', classes, token) : document.createTextNode(token));
    }
    fragment.append(document.createTextNode('\n'));
    pre.replaceChildren(fragment);
    scrollEditor();
    updatePosition();
  }
  function scrollEditor() {
    $('code-highlight').scrollTop = editor.scrollTop;
    $('code-highlight').scrollLeft = editor.scrollLeft;
    $('line-numbers').scrollTop = editor.scrollTop;
    const marker = $('execution-line');
    marker.hidden = !executionMarker;
    if (executionMarker) {
      const style = getComputedStyle(editor);
      const top = parseFloat(style.paddingTop) + (executionMarker.line - 1) * parseFloat(style.lineHeight);
      marker.style.top = (top - editor.scrollTop) + 'px';
      marker.style.height = style.lineHeight;
      marker.className = 'execution-line ' + executionMarker.mode;
    }
  }
  function revealExecutionLine() {
    if (!executionMarker) return;
    const style = getComputedStyle(editor);
    const height = parseFloat(style.lineHeight);
    const top = parseFloat(style.paddingTop) + (executionMarker.line - 1) * height;
    if (top < editor.scrollTop || top + height > editor.scrollTop + editor.clientHeight) {
      editor.scrollTop = Math.max(0, top - (editor.clientHeight - height) / 2);
    }
    scrollEditor();
  }
  function updatePosition() {
    const before = editor.value.slice(0, editor.selectionStart);
    const lines = before.split('\n');
    $('editor-position').textContent = 'Ln ' + lines.length + ', Col ' + (lines.at(-1).length + 1);
  }
  function changedEditor() {
    stepTrace = false;
    updateExecutionMarker('Ready');
    storageWrite(draftKey, editor.value);
  }

  function done() {
    programSession = false;
    busy = false;
    appendLog('ok', 'info');
    if (outputLimitNoted) {
      appendLog('Earlier output was truncated.', 'info');
      outputLimitNoted = false;
    }
    updateRuntime('Complete');
  }
  function fail(error) {
    vm.stop();
    programSession = false;
    busy = false;
    appendLog('Error: ' + error.message, 'error');
    updateRuntime('Error', 'error');
  }
  function stopped() {
    vm.stop();
    operationId++;
    programSession = false;
    busy = false;
    appendLog('Execution stopped.', 'info');
    updateRuntime('Stopped');
  }

  function showProgress() {
    updateRuntime(vm.waiting ? 'Waiting' : 'Running', vm.waiting ? 'waiting' : 'running');
  }

  async function runProgram(singleStep = false, replSource = null) {
    const fromRepl = replSource !== null;
    if (busy || (fromRepl && programSession)) return;
    const id = ++operationId;
    busy = true;
    try {
      if (!programSession) {
        stepTrace = !fromRepl;
        appendLog(fromRepl ? '> ' + replSource : '> Run program', 'command');
        vm.start(fromRepl ? replSource : editor.value);
        programSession = true;
      }
      if (singleStep) {
        const result = vm.stepAsync();
        if (vm.waiting) showProgress();
        await result;
        if (id !== operationId) return;
        busy = false;
        if (vm.active) updateRuntime('Paused', 'paused');
        else done();
      } else {
        showProgress();
        const result = await vm.runAsync({
          onProgress: () => { if (id === operationId) showProgress(); }
        });
        if (id !== operationId) return;
        if (result.stopped) stopped();
        else done();
      }
    } catch (error) {
      if (id === operationId) fail(error);
    } finally {
      if (id === operationId && fromRepl && !programSession) input.focus();
    }
  }

  editor.addEventListener('input', changedEditor);
  editor.addEventListener('scroll', scrollEditor);
  ['click', 'keyup', 'select', 'focus'].forEach((event) => editor.addEventListener(event, updatePosition));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault(); runProgram();
    }
  });
  $('run-button').addEventListener('click', () => runProgram());
  $('step-button').addEventListener('click', () => runProgram(true));
  $('stop-button').addEventListener('click', stopped);
  $('load-example').addEventListener('click', () => {
    editor.value = examples[$('example-select').value]; editor.setSelectionRange(0, 0); changedEditor(); editor.focus();
  });
  $('clear-editor').addEventListener('click', () => {
    editor.value = ''; changedEditor(); editor.focus();
  });
  $('clear-console').addEventListener('click', () => { output.replaceChildren(); outputLimitNoted = false; });
  $('clear-button').addEventListener('click', () => {
    stepTrace = false; vm.clearStack(); appendLog('Stack cleared.', 'info'); updateRuntime('Ready');
  });
  $('clear-dictionary-button').addEventListener('click', () => {
    if (!window.confirm('Remove all custom words, constants, variables and their saved memory?')) return;
    stepTrace = false; vm.clearDictionary(); appendLog('Custom dictionary and memory cleared.', 'info'); updateRuntime('Ready'); syncEditor();
  });
  $('word-search').addEventListener('input', renderDictionary);
  document.querySelectorAll('[data-filter]').forEach((button) => {
    button.addEventListener('click', () => {
      filter = button.dataset.filter;
      document.querySelectorAll('[data-filter]').forEach((el) => el.setAttribute('aria-pressed', String(el === button)));
      renderDictionary();
    });
  });
  $('insert-word').addEventListener('click', () => {
    const start = editor.selectionStart;
    const end = editor.selectionEnd;
    const before = start > 0 && !/\s/.test(editor.value[start - 1]) ? ' ' : '';
    const after = end < editor.value.length && /\s/.test(editor.value[end]) ? '' : ' ';
    editor.setRangeText(before + selected + after, start, end, 'end');
    changedEditor();
    editor.focus();
  });
  $('repl-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const source = input.value.trim();
    if (!source || programSession) return;
    if (history.at(-1) !== source) history.push(source);
    historyIndex = history.length;
    historyDraft = '';
    input.value = '';
    runProgram(false, source);
  });
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    if (!history.length) return;
    event.preventDefault();
    if (historyIndex === history.length) historyDraft = input.value;
    historyIndex = Math.max(0, Math.min(history.length, historyIndex + (event.key === 'ArrowUp' ? -1 : 1)));
    input.value = historyIndex === history.length ? historyDraft : history[historyIndex];
    input.setSelectionRange(input.value.length, input.value.length);
  });

  appendLog('Forth ready. Run the example or enter a command.', 'info');
  const saved = storageRead(stateKey);
  if (saved) {
    try {
      const skipped = vm.restoreState(JSON.parse(saved));
      if (skipped) appendLog('Skipped ' + skipped + ' invalid saved definitions or memory.', 'error');
    } catch (_) { appendLog('Saved dictionary could not be read.', 'error'); }
  }
  editor.value = storageRead(draftKey) ?? examples.square;
  if (!storageAvailable) $('save-state').textContent = 'Local storage unavailable';
  syncEditor();
  updateRuntime();
  initialLoad = false;
})();
