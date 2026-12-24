const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ForthInterpreter, tokenize } = require('../docs/js/forth/engine.js');

test('postfix operations, decimals and stack primitives', () => {
  const vm = new ForthInterpreter();
  assert.deepEqual(vm.execute(' 12 8 + 3 * 2 / 3 - '), [27]);
  vm.clearStack();
  assert.deepEqual(vm.execute('10 20 swap over dup drop'), [20, 10, 20]);
  vm.clearStack();
  assert.deepEqual(vm.execute('1.5 2e1 * 30 ='), [1]);
});

test('comments, case insensitive words and output', () => {
  const output = [];
  const vm = new ForthInterpreter({ write: (s) => output.push(s) });
  assert.deepEqual(tokenize(' 7 \\ comment\n DUP ( another comment ) . '), ['7', 'dup', '.']);
  assert.deepEqual(vm.execute(': SQUARE DUP * ; 7 square dup .'), [49]);
  assert.deepEqual(output, ['49']);
});

test('unknown words and malformed numeric tokens halt execution', () => {
  const vm = new ForthInterpreter();
  assert.throws(() => vm.execute('10 2abc 20'), /Unknown word/);
  assert.deepEqual(vm.stack, [10]);
  assert.equal(vm.active, false);
  assert.throws(() => vm.execute('1e999'), /Number out of range/);
});

test('underflow and divide by zero preserve failing operands', () => {
  const vm = new ForthInterpreter();
  assert.throws(() => vm.execute('8 + 1'), /Stack underflow/);
  assert.deepEqual(vm.stack, [8]);
  assert.throws(() => vm.execute('0 / 1'), /Division by zero/);
  assert.deepEqual(vm.stack, [8, 0]);
});

test('conditional branches work in both top-level and nested definitions', () => {
  const vm = new ForthInterpreter();
  assert.deepEqual(vm.execute('0 if 11 else 22 then 1 if 33 else 44 then'), [22, 33]);
  vm.clearStack();
  assert.deepEqual(vm.execute(': nested if 0 if 11 else 22 then else 33 then ; : outer nested ; 1 outer 0 outer'), [22, 33]);
});

test('loops have local jump targets, including nested loops', () => {
  const output = [];
  const vm = new ForthInterpreter({ write: (s) => output.push(s) });
  assert.deepEqual(vm.execute(': count begin dup . 1 - dup 0 = until drop ; 3 count'), []);
  assert.deepEqual(output, ['3', '2', '1']);
  assert.deepEqual(vm.execute('2 begin 2 begin 1 - dup 0 = until drop 1 - dup 0 = until drop'), []);
});

test('invalid structures are rejected before executing the program', () => {
  const vm = new ForthInterpreter();
  for (const source of ['99 if 1', ': bad 1', 'else', 'then', 'until', 'begin if until then', '( unfinished', ': dup 1 ;']) {
    assert.throws(() => vm.execute(source));
    assert.deepEqual(vm.stack, []);
    assert.equal(vm.active, false);
  }
  assert.equal(Object.keys(vm.userWords).length, 0);
});

test('single-step supports nested calls and reports the frame', () => {
  const vm = new ForthInterpreter();
  vm.start(': double dup + ; 4 double');
  assert.equal(vm.step().token, ': double');
  assert.equal(vm.step().token, '4');
  assert.equal(vm.step().token, 'double');
  assert.equal(vm.step().frame, 'double');
  assert.deepEqual(vm.stack, [4, 4]);
  assert.equal(vm.step().done, true);
  assert.deepEqual(vm.stack, [8]);
});

test('infinite loops and recursive definitions are bounded', () => {
  const vm = new ForthInterpreter({ maxSteps: 20, maxDepth: 8 });
  assert.throws(() => vm.execute('begin 0 until'), /Execution limit/);
  assert.equal(vm.steps, 20);
  assert.throws(() => vm.execute(': recurse recurse ; recurse'), /Call-depth limit/);
  assert.equal(vm.active, false);
});

test('old persistence shape restores words safely, including prototype-like names', () => {
  const vm = new ForthInterpreter();
  const data = JSON.parse('{"square":["dup","*"],"__proto__":["123"],"bad":3}');
  assert.equal(vm.restoreWords(data), 1);
  assert.deepEqual(vm.execute('3 square __proto__'), [9, 123]);
  vm.clearDictionary();
  assert.throws(() => vm.execute('square'), /Unknown word/);
  assert.deepEqual(vm.stack, [9, 123]);
});

test('step positions distinguish words on a line and skip comments and blank lines', () => {
  const vm = new ForthInterpreter();
  vm.start('\\ comment\n\n10  20\n( a\nmultiline comment )\n+');
  assert.equal(vm.next.token, '10');
  assert.equal(vm.next.location.line, 3);
  assert.equal(vm.next.location.column, 1);
  const first = vm.step();
  assert.equal(first.location.line, 3);
  assert.equal(vm.next.token, '20');
  assert.equal(vm.next.location.column, 5);
  vm.step();
  assert.equal(vm.next.location.line, 6);
  assert.equal(vm.next.token, '+');
  assert.equal(vm.step().done, true);
  assert.equal(vm.next, null);
});

test('step positions enter multiline definitions and return to call-site continuation', () => {
  const vm = new ForthInterpreter();
  vm.start(': double\n  dup\n  + ;\n4 double\n.');
  assert.equal(vm.next.location.line, 1);
  vm.step();
  assert.equal(vm.next.location.line, 4);
  vm.step();
  assert.equal(vm.next.location.column, 3);
  vm.step();
  assert.equal(vm.next.frame, 'double');
  assert.equal(vm.next.location.line, 2);
  assert.equal(vm.next.location.sourceId, vm.sourceId);
  vm.step();
  assert.equal(vm.next.location.line, 3);
  vm.step();
  assert.equal(vm.next.frame, 'program');
  assert.equal(vm.next.location.line, 5);
});

test('step positions follow branch and loop jumps rather than skipped lines', () => {
  const vm = new ForthInterpreter();
  vm.start('0\nif\n  100\nelse\n  200\nthen');
  vm.step();
  vm.step();
  assert.equal(vm.next.location.line, 5);
  assert.equal(vm.next.token, '200');
  vm.execute('2');
  vm.start('begin\n1 -\ndup 0 =\nuntil\ndrop');
  while (vm.next.token !== 'until') vm.step();
  vm.step();
  assert.equal(vm.next.location.line, 2);
  while (vm.active) vm.step();
  assert.deepEqual(vm.stack, []);
});

test('restored words provide the current call site without inventing source lines', () => {
  const vm = new ForthInterpreter();
  vm.restoreWords({ twice: ['dup', '+'] });
  vm.start('4\ntwice\n.');
  vm.step();
  vm.step();
  assert.equal(vm.next.frame, 'twice');
  assert.equal(vm.next.location, null);
  assert.equal(vm.next.callSite.line, 2);
  assert.equal(vm.next.callSite.sourceId, vm.sourceId);
  vm.step();
  vm.step();
  assert.equal(vm.next.location.line, 3);
});

test('a word from an earlier source keeps an old source identity and a new call site', () => {
  const vm = new ForthInterpreter();
  vm.execute(': old\n  dup ;');
  const originalSource = vm.sourceId;
  vm.start('5 old');
  vm.step();
  vm.step();
  assert.equal(vm.next.location.sourceId, originalSource);
  assert.notEqual(vm.next.location.sourceId, vm.sourceId);
  assert.equal(vm.next.callSite.sourceId, vm.sourceId);
  assert.equal(vm.next.callSite.column, 3);
});

test('rot, depth and .s preserve the documented stack effects', () => {
  const output = [];
  const vm = new ForthInterpreter({ write: (value) => output.push(value) });
  assert.deepEqual(vm.execute('.s depth'), [0]);
  assert.deepEqual(output, ['<0>']);
  vm.clearStack();
  assert.deepEqual(vm.execute('1 2 3 rot depth .s'), [2, 3, 1, 3]);
  assert.deepEqual(output, ['<0>', '<4> 2 3 1 3']);
});

test('comparison words use 1 for true and 0 for false', () => {
  const vm = new ForthInterpreter();
  assert.deepEqual(vm.execute('1 2 < 2 1 < 2 1 > 1 2 > 3 3 > 0 0= 9 0='), [1, 0, 1, 0, 0, 1, 0]);
  assert.deepEqual(vm.execute('4 3 > if 99 else 100 then').at(-1), 99);
});

test('abs, min, max and round work with fractional and negative values', () => {
  const vm = new ForthInterpreter();
  assert.deepEqual(vm.execute('-3.5 abs -7 3 min -7 3 max 2.49 round 2.5 round -1.5 round -0.25 round'), [3.5, -7, 3, 2, 3, -1, 0]);
  vm.clearStack();
  assert.deepEqual(vm.execute(': clamp 0 max 1000 min ; -20 clamp 1450 clamp 500 clamp'), [0, 1000, 500]);
});

test('new arithmetic and stack words check underflow before changing operands', () => {
  const vm = new ForthInterpreter();
  for (const word of ['rot', '<', '>', 'min', 'max', '0=', 'abs', 'round', '@', '!']) {
    assert.throws(() => vm.execute(word), /Stack underflow/);
    assert.deepEqual(vm.stack, []);
  }
  assert.throws(() => vm.execute('1 2 rot'), /Stack underflow/);
  assert.deepEqual(vm.stack, [1, 2]);
});

test('constant consumes one value and its name pushes that value', () => {
  const vm = new ForthInterpreter();
  assert.deepEqual(vm.execute('250 2 * constant Center'), []);
  assert.deepEqual(vm.execute('CENTER center +'), [1000]);
  assert.equal(vm.constants.center, 500);
  vm.clearStack();
  assert.throws(() => vm.execute('constant empty'), /Stack underflow/);
  assert.equal(Object.hasOwn(vm.constants, 'empty'), false);
});

test('variable creates a zeroed cell and @ and ! use its address', () => {
  const vm = new ForthInterpreter();
  assert.deepEqual(vm.execute('variable x variable y x @ y @'), [0, 0]);
  assert.equal(vm.variables.x, 0);
  assert.equal(vm.variables.y, 1);
  vm.clearStack();
  assert.deepEqual(vm.execute('42 x ! 7 y ! x @ y @'), [42, 7]);
  assert.deepEqual(vm.memory, [42, 7]);
  assert.notEqual(vm.variables.x, vm.variables.y);
});

test('variables and constants work inside previously compiled user definitions', () => {
  const vm = new ForthInterpreter();
  assert.deepEqual(vm.execute('10 constant increment variable target : bump target @ increment + target ! ; bump bump target @'), [20]);
  assert.deepEqual(vm.memory, [20]);
});

test('memory access checks addresses and leaves operands intact on failure', () => {
  const vm = new ForthInterpreter();
  vm.execute('variable x 7 x !');
  for (const address of [-1, 0.5, 1, 10000]) {
    vm.clearStack();
    assert.throws(() => vm.execute(address + ' @'), /Invalid memory address/);
    assert.deepEqual(vm.stack, [address]);
    vm.clearStack();
    assert.throws(() => vm.execute('99 ' + address + ' !'), /Invalid memory address/);
    assert.deepEqual(vm.stack, [99, address]);
    assert.deepEqual(vm.memory, [7]);
  }
});

test('named definitions validate syntax and reserve built-in names', () => {
  const vm = new ForthInterpreter();
  for (const source of ['50 constant', 'variable', 'variable dup', '99 constant 2', ': bad variable inner ;', '1 if variable inner then']) {
    assert.throws(() => vm.execute(source));
    assert.deepEqual(vm.stack, []);
    assert.deepEqual(vm.customNames, []);
  }
});

test('redefining a custom name replaces its binding but old allocated cells stay valid', () => {
  const vm = new ForthInterpreter();
  vm.execute('variable name 7 name ! 20 constant name');
  assert.deepEqual(vm.customNames, ['name']);
  assert.deepEqual(vm.execute('name 0 @'), [20, 7]);
  vm.execute(': name 42 ;');
  assert.equal(Object.hasOwn(vm.constants, 'name'), false);
  assert.equal(vm.execute('name').at(-1), 42);
  vm.execute('variable name');
  assert.equal(Object.hasOwn(vm.userWords, 'name'), false);
  assert.equal(vm.variables.name, 1);
});

test('memory allocation is bounded and clearDictionary resets allocated cells', () => {
  const vm = new ForthInterpreter({ maxCells: 2 });
  vm.execute('variable x variable y');
  assert.throws(() => vm.execute('variable z'), /Memory limit reached/);
  assert.deepEqual(vm.customNames, ['x', 'y']);
  vm.clearDictionary();
  assert.deepEqual(vm.customNames, []);
  assert.deepEqual(vm.memory, []);
  assert.throws(() => vm.execute('0 @'), /Invalid memory address/);
});

test('snapshot and restore preserve variables, addresses, constants and old saves', () => {
  const vm = new ForthInterpreter();
  vm.execute('500 constant center variable target variable pointer center target ! target pointer ! : read-target pointer @ @ ;');
  const saved = JSON.parse(JSON.stringify(vm.snapshotState()));
  const restored = new ForthInterpreter();
  assert.equal(restored.restoreState(saved), 0);
  assert.deepEqual(restored.execute('center target @ read-target'), [500, 500, 500]);
  assert.deepEqual(restored.memory, [500, 0]);
  const legacy = new ForthInterpreter();
  assert.equal(legacy.restoreState({ userWords: { square: ['dup', '*'] }}), 0);
  assert.deepEqual(legacy.execute('7 square'), [49]);
});

test('snapshot validation ignores invalid or reserved memory bindings', () => {
  const vm = new ForthInterpreter();
  const malformed = { userWords: { square: ['dup', '*'] }, constants: { good: 3, bad: null }, variables: { invalid: 99, valid: 0, dup: 0 }, memory: [17] };
  assert.equal(vm.restoreState(malformed), 3);
  assert.deepEqual(vm.execute('good valid @ 2 square'), [3, 17, 4]);
  assert.equal(vm.restoreState({ memory: [null], variables: { x: 0 } }), 2);
  assert.deepEqual(vm.memory, []);
});

test('stepping constant and variable declarations preserves the source location', () => {
  const vm = new ForthInterpreter();
  vm.start('500 constant center\nvariable target\ncenter target !\ntarget @');
  vm.step();
  assert.equal(vm.next.token, 'constant center');
  assert.equal(vm.next.location.line, 1);
  vm.step();
  assert.equal(vm.next.token, 'variable target');
  assert.equal(vm.next.location.line, 2);
  vm.step();
  assert.equal(vm.next.location.line, 3);
  while (vm.active) vm.step();
  assert.deepEqual(vm.stack, [500]);
});

test('async execution preserves synchronous arithmetic and returns a stack copy', async () => {
  const vm = new ForthInterpreter();
  assert.deepEqual(await vm.executeAsync('4 5 +'), [9]);
  const result = await vm.executeAsync('2 *');
  assert.deepEqual(result, [18]);
  result.push(100);
  assert.deepEqual(vm.stack, [18]);
  assert.deepEqual(await vm.executeAsync(''), [18]);
});

test('stepping ms waits on its own source location and pauses at the next word', async () => {
  const vm = new ForthInterpreter();
  vm.start('10\n5 ms\n20');
  await vm.stepAsync();
  await vm.stepAsync();
  const pending = vm.stepAsync();
  assert.equal(vm.active, true);
  assert.equal(vm.waiting.token, 'ms');
  assert.equal(vm.waiting.location.line, 2);
  assert.equal(vm.waiting.location.column, 3);
  assert.equal(vm.next, null);
  assert.deepEqual(vm.stack, [10]);
  const result = await pending;
  assert.equal(result.token, 'ms');
  assert.equal(result.done, false);
  assert.equal(vm.waiting, null);
  assert.equal(vm.next.token, '20');
  assert.equal(vm.next.location.line, 3);
  assert.equal((await vm.stepAsync()).done, true);
  assert.deepEqual(vm.stack, [10, 20]);
});

test('a final ms instruction keeps the program active until its timer settles', async () => {
  const vm = new ForthInterpreter();
  vm.start('0 ms');
  await vm.stepAsync();
  const pending = vm.stepAsync();
  assert.equal(vm.active, true);
  assert.equal(vm.waiting.token, 'ms');
  assert.equal((await pending).done, true);
  assert.equal(vm.active, false);
  assert.equal(vm.next, null);
});

test('zero ms yields to the event loop, even in a short program', async () => {
  const vm = new ForthInterpreter();
  let timerRan = false;
  const timer = setTimeout(() => { timerRan = true; }, 0);
  try {
    const result = vm.executeAsync('0 ms 42');
    assert.equal(timerRan, false);
    assert.deepEqual(await result, [42]);
    assert.equal(timerRan, true);
  } finally { clearTimeout(timer); }
});

test('runAsync waits in nested words and continues after each delay in order', async () => {
  const output = [];
  const waits = [];
  const vm = new ForthInterpreter({ write: (s) => output.push(s) });
  const source = ': pause\n  0 ms ;\n: count\n  begin dup . pause 1 - dup 0= until drop ;\n3 count 99';
  vm.start(source);
  const result = await vm.runAsync({ onProgress: () => {
    if (vm.waiting) waits.push([vm.waiting.frame, vm.waiting.location.line, output.slice()]);
  } });
  assert.equal(result.stopped, false);
  assert.deepEqual(output, ['3', '2', '1']);
  assert.deepEqual(waits, [['pause', 2, ['3']], ['pause', 2, ['3', '2']], ['pause', 2, ['3', '2', '1']]]);
  assert.deepEqual(vm.stack, [99]);
});

test('a saved asynchronous word uses its call site for source highlighting', async () => {
  const vm = new ForthInterpreter();
  vm.restoreWords({ pause: ['0', 'ms'] });
  vm.start('7\npause\n8');
  const waits = [];
  await vm.runAsync({ onProgress: () => {
    if (vm.waiting) waits.push(vm.waiting);
  } });
  assert.equal(waits.length, 1);
  assert.equal(waits[0].location, null);
  assert.equal(waits[0].callSite.line, 2);
  assert.deepEqual(vm.stack, [7, 8]);
});

test('Stop cancels a pending step promptly, preserving completed effects', { timeout: 1000 }, async () => {
  const vm = new ForthInterpreter();
  vm.start('9 60000 ms 88');
  await vm.stepAsync();
  await vm.stepAsync();
  const pending = vm.stepAsync();
  vm.stop();
  assert.deepEqual(await pending, { done: true, stopped: true });
  assert.deepEqual(vm.stack, [9]);
  assert.equal(vm.waiting, null);
  assert.equal(vm.active, false);
});

test('Stop cancels a running delay and never executes remaining instructions', { timeout: 1000 }, async () => {
  const output = [];
  const vm = new ForthInterpreter({ write: (s) => output.push(s) });
  vm.start('variable x 3 x ! 7 . 60000 ms 99 x ! 88 .');
  const pending = vm.runAsync();
  assert.equal(vm.waiting.token, 'ms');
  vm.stop();
  assert.deepEqual(await pending, { done: true, stopped: true });
  assert.deepEqual(vm.memory, [3]);
  assert.deepEqual(output, ['7']);
  assert.equal(vm.active, false);
});

test('old cancellation cannot clear a newly started program or wait', { timeout: 1000 }, async () => {
  const vm = new ForthInterpreter();
  vm.start('1 60000 ms 2');
  const old = vm.runAsync();
  vm.stop();
  vm.start('3 60000 ms 4');
  const current = vm.runAsync();
  assert.deepEqual(await old, { done: true, stopped: true });
  assert.equal(vm.waiting.token, 'ms');
  assert.equal(vm.active, true);
  assert.deepEqual(vm.stack, [1, 3]);
  vm.stop();
  assert.deepEqual(await current, { done: true, stopped: true });
  assert.deepEqual(await vm.executeAsync('5'), [1, 3, 5]);
});

test('starting a new execution cancels the old executeAsync promise', { timeout: 1000 }, async () => {
  const vm = new ForthInterpreter();
  const old = vm.executeAsync('1 60000 ms 2');
  const next = vm.executeAsync('3');
  await assert.rejects(old, { name: 'AbortError' });
  assert.deepEqual(await next, [1, 3]);
});

test('overlapping stepping and continuing are rejected without changing an active wait', { timeout: 1000 }, async () => {
  const vm = new ForthInterpreter();
  vm.start('60000 ms 99');
  vm.step();
  const pending = vm.stepAsync();
  assert.throws(() => vm.step(), /already in progress/);
  await assert.rejects(vm.stepAsync(), /already in progress/);
  await assert.rejects(vm.runAsync(), /already in progress/);
  assert.equal(vm.waiting.token, 'ms');
  assert.equal(vm.steps, 2);
  vm.stop();
  assert.equal((await pending).stopped, true);
});

test('a computation without ms yields to Stop between bounded batches', { timeout: 1000 }, async () => {
  const vm = new ForthInterpreter({ maxSteps: 100000 });
  vm.start('0 begin 1 + 0 until');
  const timer = setTimeout(() => vm.stop(), 0);
  try {
    assert.equal((await vm.runAsync({ quantum: 16 })).stopped, true);
    assert.equal(vm.active, false);
    assert.ok(vm.steps >= 16 && vm.steps < vm.maxSteps);
    assert.ok(vm.stack[0] > 0);
  } finally { clearTimeout(timer); }
});

test('invalid durations preserve operands and clear the waiting state', async () => {
  const vm = new ForthInterpreter();
  await assert.rejects(vm.executeAsync('ms'), /Stack underflow/);
  for (const duration of [-1, 0.5, 2147483648]) {
    vm.clearStack();
    await assert.rejects(vm.executeAsync(duration + ' ms 9'), /Invalid delay/);
    assert.deepEqual(vm.stack, [duration]);
    assert.equal(vm.waiting, null);
    assert.equal(vm.active, false);
  }
});

test('synchronous execute rejects ms without starting a timer or consuming its operand', () => {
  const vm = new ForthInterpreter();
  assert.throws(() => vm.execute('60000 ms 42'), /requires asynchronous execution/);
  assert.deepEqual(vm.stack, [60000]);
  assert.equal(vm.waiting, null);
  assert.equal(vm.active, false);
  assert.deepEqual(vm.execute('drop 7'), [7]);
});

test('runtime errors after an async word preserve previous effects and allow recovery', async () => {
  const vm = new ForthInterpreter();
  await assert.rejects(vm.executeAsync('4 0 ms 7 missing'), /Unknown word/);
  assert.deepEqual(vm.stack, [4, 7]);
  assert.equal(vm.active, false);
  assert.equal(vm.waiting, null);
  assert.deepEqual(await vm.executeAsync('+'), [11]);
});

test('step and call-depth limits still apply across async waits', async () => {
  const vm = new ForthInterpreter({ maxSteps: 8 });
  await assert.rejects(vm.executeAsync('begin 0 ms 0 until'), /Execution limit/);
  assert.equal(vm.steps, 8);
  assert.equal(vm.waiting, null);
  const recursive = new ForthInterpreter({ maxDepth: 3 });
  await assert.rejects(recursive.executeAsync(': repeat-me 0 ms repeat-me ; repeat-me'), /Call-depth limit/);
  assert.equal(recursive.active, false);
});

test('runAsync continues a paused program without resetting stack or program counter', async () => {
  const vm = new ForthInterpreter();
  vm.start('7 0 ms 6 +');
  vm.step();
  vm.step();
  assert.equal(vm.next.token, 'ms');
  const result = await vm.runAsync();
  assert.equal(result.steps, 5);
  assert.equal(result.stopped, false);
  assert.deepEqual(vm.stack, [13]);
});
