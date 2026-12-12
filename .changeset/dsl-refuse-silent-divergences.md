---
'@pikku/core': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
'@pikku/skills': patch
---

Four DSL workflow shapes compiled to a graph that ran differently from the body; each is now exact or refused with PKU641.

- Reassigning the input parameter (`data = await workflow.do(...)`) is allowed only as a statement of its own at the top of the body. Inside an `if`, a loop, a `try` or a callback it is refused: copy the input into a `let` and reassign that.
- A sleep duration that is not a literal (a template, a `let`, a concatenation) compiles to an expression the run evaluates, instead of holding its source text. The function a step calls must be a string literal or a `const` of one.
- Step options must be inline `key: literal` values (`retries`, `retryDelay`, `description`, `compensate`); a non-literal value, an unknown key, a spread or an options variable is refused instead of dropped. An approval's shorthand option (`{ schema, approvers }`) is read, and the interpreter now passes `compensate: false` to the step.
- Reading a member a value inherits without calling it (`r.toUpperCase`, `data.toString`, `items.map`), or destructuring one, is refused; the graph reads only own fields. At run time, a read the compiler could not see that reaches an inherited member fails instead of returning `undefined`.
