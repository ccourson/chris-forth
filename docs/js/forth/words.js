// The primitive vocabulary: each word declares its stack effect, help and action.
(function (root) {
  'use strict';
  const primitive = (category, effect, description, run) => ({ category, effect, description, run });
  const binary = (operation) => (vm) => {
    vm.require(2);
    const a = vm.stack.at(-2);
    const b = vm.stack.at(-1);
    const result = operation(a, b);
    if (!Number.isFinite(result)) throw new Error('Non-finite arithmetic result');
    vm.stack.splice(-2, 2, result);
  };
  const unary = (operation) => (vm) => {
    vm.require(1);
    const result = operation(vm.stack.at(-1));
    if (!Number.isFinite(result)) throw new Error('Non-finite arithmetic result');
    vm.stack[vm.stack.length - 1] = result;
  };
  const words = Object.freeze({
    '+': primitive('Arithmetic', '( a b -- sum )', 'Add the top two numbers.', binary((a, b) => a + b)),
    '-': primitive('Arithmetic', '( a b -- diff )', 'Subtract the top number from the next.', binary((a, b) => a - b)),
    '*': primitive('Arithmetic', '( a b -- product )', 'Multiply the top two numbers.', binary((a, b) => a * b)),
    '/': primitive('Arithmetic', '( a b -- quotient )', 'Divide the next number by the top. Zero is not allowed.', binary((a, b) => {
      if (b === 0) throw new Error('Division by zero');
      return a / b;
    })),
    abs: primitive('Arithmetic', '( n -- |n| )', 'Return the absolute value.', unary(Math.abs)),
    min: primitive('Arithmetic', '( a b -- min )', 'Keep the smaller of two numbers.', binary(Math.min)),
    max: primitive('Arithmetic', '( a b -- max )', 'Keep the larger of two numbers.', binary(Math.max)),
    round: primitive('Arithmetic', '( n -- integer )', 'Round to the nearest integer; halves round toward positive infinity.', unary((n) => Math.round(n) || 0)),
    '=': primitive('Comparison', '( a b -- flag )', 'Push 1 if two numbers are equal, otherwise 0.', binary((a, b) => Number(a === b))),
    '<': primitive('Comparison', '( a b -- flag )', 'Push 1 if a is less than b, otherwise 0.', binary((a, b) => Number(a < b))),
    '>': primitive('Comparison', '( a b -- flag )', 'Push 1 if a is greater than b, otherwise 0.', binary((a, b) => Number(a > b))),
    '0=': primitive('Comparison', '( n -- flag )', 'Push 1 if the number is zero, otherwise 0.', unary((n) => Number(n === 0))),
    dup: primitive('Stack', '( a -- a a )', 'Copy the top item.', (vm) => {
      vm.require(1); vm.stack.push(vm.stack.at(-1));
    }),
    drop: primitive('Stack', '( a -- )', 'Discard the top item.', (vm) => {
      vm.require(1); vm.stack.pop();
    }),
    swap: primitive('Stack', '( a b -- b a )', 'Exchange the top two items.', (vm) => {
      vm.require(2); const b = vm.stack.pop(); const a = vm.stack.pop(); vm.stack.push(b, a);
    }),
    over: primitive('Stack', '( a b -- a b a )', 'Copy the second item onto the top.', (vm) => {
      vm.require(2); vm.stack.push(vm.stack.at(-2));
    }),
    rot: primitive('Stack', '( a b c -- b c a )', 'Move the third item to the top.', (vm) => {
      vm.require(3);
      vm.stack.push(vm.stack.splice(-3, 1)[0]);
    }),
    depth: primitive('Stack', '( -- n )', 'Push the stack depth before this word executes.', (vm) => {
      vm.stack.push(vm.stack.length);
    }),
    '.s': primitive('Output', '( -- )', 'Display the entire stack, bottom to top, without changing it.', (vm) => {
      vm.write('<' + vm.stack.length + '>' + (vm.stack.length ? ' ' + vm.stack.join(' ') : ''));
    }),
    '.': primitive('Output', '( a -- )', 'Pop and print the top item.', (vm) => {
      vm.require(1); vm.write(String(vm.stack.pop()));
    }),
    constant: primitive('Memory', '( n -- )', 'constant name defines a named, immutable value. Executing the name pushes its value.'),
    variable: primitive('Memory', '( -- )', 'variable name allocates a zero-initialized cell. Executing the name pushes its address.'),
    '@': primitive('Memory', '( addr -- n )', 'Fetch the value at an allocated memory address.', (vm) => {
      vm.require(1);
      const address = vm.stack.at(-1);
      vm.requireAddress(address);
      vm.stack[vm.stack.length - 1] = vm.memory[address];
    }),
    '!': primitive('Memory', '( n addr -- )', 'Store a value at an allocated memory address.', (vm) => {
      vm.require(2);
      const address = vm.stack.at(-1);
      vm.requireAddress(address);
      vm.memory[address] = vm.stack.at(-2);
      vm.stack.length -= 2;
    }),
    ms: { ...primitive('Timing', '( u -- )', 'Wait for u milliseconds without blocking the browser. Stop cancels the wait.', (vm, signal) => {
      vm.require(1);
      const duration = vm.stack.at(-1);
      if (!Number.isInteger(duration) || duration < 0 || duration > 2147483647) {
        throw new Error('Invalid delay: expected an integer from 0 to 2147483647 ms');
      }
      vm.stack.pop();
      return vm.delay(duration, signal);
    }), async: true },
    if: primitive('Control', '( flag -- )', 'Run the first branch when the flag is non-zero.'),
    else: primitive('Control', '( -- )', 'Run the alternative branch when the flag is zero.'),
    then: primitive('Control', '( -- )', 'Close the conditional block.'),
    begin: primitive('Control', '( -- )', 'Mark the beginning of a loop.'),
    until: primitive('Control', '( flag -- )', 'Repeat the loop when the flag is zero; exit otherwise.')
  });
  if (typeof module === 'object' && module.exports) module.exports = words;
  else root.FORTH_WORDS = words;
})(globalThis);
