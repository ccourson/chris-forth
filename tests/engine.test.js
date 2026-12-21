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
