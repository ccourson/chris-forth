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
  const words = Object.freeze({
    '+': primitive('Arithmetic', '( a b -- sum )', 'Add the top two numbers.', binary((a, b) => a + b)),
    '-': primitive('Arithmetic', '( a b -- diff )', 'Subtract the top number from the next.', binary((a, b) => a - b)),
    '*': primitive('Arithmetic', '( a b -- product )', 'Multiply the top two numbers.', binary((a, b) => a * b)),
    '/': primitive('Arithmetic', '( a b -- quotient )', 'Divide the next number by the top. Zero is not allowed.', binary((a, b) => {
      if (b === 0) throw new Error('Division by zero');
      return a / b;
    })),
    '=': primitive('Comparison', '( a b -- flag )', 'Push 1 if two numbers are equal, otherwise 0.', binary((a, b) => Number(a === b))),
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
    '.': primitive('Output', '( a -- )', 'Pop and print the top item.', (vm) => {
      vm.require(1); vm.write(String(vm.stack.pop()));
    }),
    if: primitive('Control', '( flag -- )', 'Run the first branch when the flag is non-zero.'),
    else: primitive('Control', '( -- )', 'Run the alternative branch when the flag is zero.'),
    then: primitive('Control', '( -- )', 'Close the conditional block.'),
    begin: primitive('Control', '( -- )', 'Mark the beginning of a loop.'),
    until: primitive('Control', '( flag -- )', 'Repeat the loop when the flag is zero; exit otherwise.')
  });
  if (typeof module === 'object' && module.exports) module.exports = words;
  else root.FORTH_WORDS = words;
})(globalThis);
