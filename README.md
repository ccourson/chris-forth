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
- **Run** executes the whole program. Ctrl+Enter (or Command+Enter on a Mac) also runs.
- **Step** executes one instruction at a time. The editor highlights the next
  instruction and its line, following jumps and calls into definitions. For a
  saved word defined outside the current program, the marker stays at its call
  site. The stack, last word, and active frame show the latest instruction.
  **Continue** completes the paused program
  and **Stop** cancels its remaining instructions. Partial effects are retained.
- Enter a command in the REPL and press Enter. Up/down recall commands during
  the current page session.
- Search the dictionary and select a word to see its stack effect or its custom
  definition. Insert it at the editor cursor with the reference panel's button.
- The stack is ordered top-first; index 0 is the bottom.
- Use **Clear** in Data stack to reset the stack or **Clear custom words** in
  Dictionary to reset only user-defined words.

The editor draft and custom words are saved to local storage when available.
Previously stored `forthState` custom definitions are loaded using the original
JSON format. The data stack and REPL history are session-only.

## Vocabulary

| Word | Stack effect | Description |
| --- | --- | --- |
| `+` | `( a b -- sum )` | Add two numbers |
| `-` | `( a b -- diff )` | Subtract |
| `*` | `( a b -- product )` | Multiply |
| `/` | `( a b -- quotient )` | Divide (zero is an error) |
| `=` | `( a b -- flag )` | Equal: pushes 1 or 0 |
| `dup` | `( a -- a a )` | Duplicate top |
| `drop` | `( a -- )` | Discard top |
| `swap` | `( a b -- b a )` | Exchange top two |
| `over` | `( a b -- a b a )` | Copy second item |
| `.` | `( a -- )` | Print and pop |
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
small registry. Control structures are compiled into matching jump targets,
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
