# chris-forth

A small, educational Forth interpreter, written in JavaScript and running entirely
in the browser. The Workbench is designed to make the stack machine easy to
experiment with and inspect.

## Run locally

From the repository root:

```sh
python3 -m http.server 8000 --directory docs
```

Open http://localhost:8000. The UI also works as a static page with no external
dependencies. GitHub Pages can continue serving the `docs/` directory.

## Using the workbench

- Write a multi-line program in the syntax-colored editor. Choose an example and
  select **Load** to replace the scratchpad.
- **Run** executes the whole program cooperatively, yielding to the browser
  between instruction batches. Ctrl+Enter (or Command+Enter on a Mac) also runs.
- **Step** executes one instruction at a time. The editor highlights the next
  instruction and its line, following jumps and calls into definitions. For a
  saved word defined outside the current program, the marker stays at its call
  site. The stack, last word, and active frame show the latest instruction.
  **Continue** completes the paused program. An asynchronous word such as
  `ms` highlights the word in amber while waiting; in Step mode the machine
  pauses at the subsequent instruction only after the wait finishes.
- **Stop** cancels an active wait, running program or paused program. Already
  completed effects (including stack changes and output) are retained. Run,
  Step, editor changes, REPL submission and memory-clearing controls are locked
  while a run is in progress; the console and dictionary remain inspectable.
- Enter a command in the REPL and press Enter. Commands also execute
  asynchronously and can be stopped with the same Stop button. Up/down recall
  commands during the current page session.
- Search the dictionary and select a word to see its stack effect or its custom
  definition. Insert it at the editor cursor with the reference panel's button.
- The stack is ordered top-first; index 0 is the bottom.
- Use **Clear** in Data stack to reset the stack or **Clear custom words** in
  Dictionary to reset custom words, constants, variables and allocated memory.
  Existing stack values are retained, but old memory addresses are no longer valid.

The editor draft, custom words, constants, variables and memory cells are saved
locally when storage is available. Older `forthState` saves containing only
user-defined words remain supported. The data stack and REPL history are
session-only. Any previous custom names that now match built-in words are
reserved and cannot be restored.

## Vocabulary

| Word | Stack effect | Description |
| --- | --- | --- |
| `+` | `( a b -- sum )` | Add two numbers |
| `-` | `( a b -- diff )` | Subtract |
| `*` | `( a b -- product )` | Multiply |
| `/` | `( a b -- quotient )` | Divide (zero is an error) |
| `abs` | `( n -- magnitude )` | Absolute value |
| `min` | `( a b -- min )` | Smaller of two values |
| `max` | `( a b -- max )` | Larger of two values |
| `round` | `( n -- integer )` | Nearest integer; halves round toward positive infinity |
| `<` | `( a b -- flag )` | Less than |
| `>` | `( a b -- flag )` | Greater than |
| `0=` | `( n -- flag )` | Test for zero |
| `=` | `( a b -- flag )` | Equal: pushes 1 or 0 |
| `dup` | `( a -- a a )` | Duplicate top |
| `drop` | `( a -- )` | Discard top |
| `swap` | `( a b -- b a )` | Exchange top two |
| `over` | `( a b -- a b a )` | Copy second item |
| `rot` | `( a b c -- b c a )` | Rotate the third item to the top |
| `depth` | `( -- n )` | Push current depth |
| `.s` | `( -- )` | Print the stack bottom to top without changing it |
| `constant name` | `( n -- )` | Create a name that pushes a fixed number |
| `variable name` | `( -- )` | Create a name that pushes a cell address |
| `@` | `( addr -- n )` | Fetch value at address |
| `!` | `( n addr -- )` | Store value at address |
| `.` | `( a -- )` | Print and pop |
| `ms` | `( u -- )` | Wait for u milliseconds without blocking the browser |
| `if ... else ... then` | `( flag -- )` | Conditional; else is optional |
| `begin ... until` | `( flag -- )` at until | Repeat until flag is non-zero |
| `: name ... ;` | | Define or redefine a custom word |

For example:

```forth
\ Define and invoke a word
: square dup * ;
7 square
dup .
```

The console prints 49 and a copy remains on the stack. Use `\` for a line
comment or parentheses for a block comment.

### Constants and variables

```forth
500 constant center
variable target

center target !
target @ 20 + target !
target @ .s
```

The constant `center` pushes 500. The variable `target` pushes its cell address;
`!` stores into that cell and `@` fetches from it. The console displays
`<1> 520` if the stack was initially empty. The Custom dictionary filter shows the
constant and variable with their current values; clicking a variable explains
its address and value.

Cells are zero-initialized and have integer indices beginning at zero. Only
allocated addresses are valid; invalid fetches or stores stop execution without
removing their operands. At most 4096 cells are allocated. Defining a word,
constant or variable with an existing custom name replaces its binding; cells
already allocated remain addressable until the dictionary is cleared.
Defining words (`: ... ;`, `constant`, and `variable`) must appear at the top
level, not inside a colon definition or control block.

### Clamping values

```forth
: clamp 0 max 1000 min ;
-20 clamp .
1450 clamp .
500 clamp .
```

Prints 0, 1000 and 500. This example is ordinary arithmetic, not robot motion
or physical joint-limit validation.

### Timing and asynchronous execution

```forth
: timed-count
  begin
    dup .
    500 ms
    1 - dup 0=
  until drop ;

5 timed-count
```

Load the **Timed countdown** example to see 5 through 1 printed at half-second
intervals. Try Step at the `ms` word, Continue after a wait, and Stop while a
longer delay is pending. These operations work from inside user-defined words,
loops and conditionals as well as directly in the REPL.

`ms` expects a non-negative integer from 0 through 2,147,483,647 milliseconds
(the browser timer's supported range). A zero delay yields to the event loop
rather than spinning. Timer scheduling is approximate: background-tab throttling
and browser workload can make delays longer. This is not a real-time controller.
Stop cancels the timer and prevents subsequent instructions from executing;
it cannot undo completed effects. A consumed delay operand remains consumed.

This is a small Forth-inspired interpreter, not a complete ANS Forth
implementation. Numbers use JavaScript floating point; true is 1, false is 0;
words are case-insensitive. Built-in names cannot be redefined. Definitions
and control blocks must be complete within a program or command.

Execution stops at the first runtime error; earlier successful instructions
remain in effect. Malformed control structures are rejected before execution.
The VM caps execution at 10,000 instructions and nested calls at 128 frames
to protect the browser from accidental runaway loops and recursion.

## Code structure

```text
docs/
  index.html             Workbench layout
  styles.css             Responsive editor, console, and inspector
  js/
    app.js               UI, examples, storage, and event handling
    forth/
      words.js           Primitive vocabulary, help and stack effects
      engine.js          Tokenizer, compiler, stack machine, call frames
tests/
  engine.test.js         Dependency-free Node regression tests
```

The interpreter is independent of the DOM, and the primitive vocabulary is a
small registry. The browser uses the asynchronous VM API:

- `start(source)` compiles a new program, canceling the previous one.
- `stepAsync()` runs just one instruction, awaiting it if necessary.
- `runAsync({ onProgress, quantum })` continues an existing program in
  batches (128 instructions by default), yielding to the event loop between
  batches. The progress callback observes pending asynchronous words and batch
  boundaries. It returns a completion object with `stopped: true` when canceled.
- `executeAsync(source)` starts and runs a program, resolving to a copy of the
  stack on completion and rejecting on error or cancellation.
- `stop()` invalidates the execution session and aborts its signal.
- `step()` and `execute(source)` remain synchronous for existing callers;
  they report an error if execution reaches an asynchronous word.

A primitive marked `async: true` receives the VM and the current session's
`AbortSignal`. It returns a Promise and must honor cancellation, release
resources, and avoid writing results after the session is aborted. One VM runs
only one instruction at a time; a canceled session's completion cannot advance
a newer program. This provides the foundation for hardware I/O, but this
release adds no hardware communication or parallel Forth tasks.

Control structures are compiled into matching jump targets,
which allows conditionals and loops to work inside other words. For educational
experimentation, the current instance is available as `window.forth` in DevTools.

## Tests

Use Node.js 18 or newer:

```sh
node --test tests/engine.test.js
```

No npm installation is required.

## License

MIT. See [LICENSE](LICENSE).
