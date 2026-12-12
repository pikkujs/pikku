---
'@pikku/core': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
'@pikku/skills': patch
---

More DSL workflow shapes that compiled to a graph that ran differently from the body are now refused with PKU641, or compile exactly.

- A step result assigned into a property (`data.x = await workflow.do(...)`, `cur.x = await ...`) is refused: bind it to a name, then assign the name.
- A default on the input parameter is refused.
- A computed key in step or approval options is refused with PKU641 instead of crashing the Rust inspector or the Go approval reader.
- A `const` element key (`data.s[k]`) is checked like the name it holds. Off a value typed `any`, only `Object.prototype` members are refused; any other inherited read fails the run.
- `{ 'retries': 2 }`, `{ retries }` with a const, `compensate: (false)`, a `satisfies` const as the function name and a parenthesised top-level `(data = await ...)` compile; a negative `retries` or `retryDelay` is refused.
- At run time a string read by a key that is not a canonical index (`'abc'['01']`) is undefined, as in JavaScript.
