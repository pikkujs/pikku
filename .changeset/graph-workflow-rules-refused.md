---
'@pikku/inspector': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
---

A `pikkuWorkflowGraph` the compiler cannot convert now fails the build with PKU646 instead of being compiled with the unreadable part left out. It refuses a node entry or key that cannot be read, a non-literal function name, a `config` entry for a node that is not in `nodes`, a config that is not an object literal, an unknown option (including the removed `onError`, which names `recover`), and an option value it cannot represent (`compensate` other than `false`, a non-literal `retries`, `retryDelay`, `mode` or `notes`, or a `next`, `recover`, `forEach` or `input` it cannot read). Go and Rust emit the same message.

It also refuses a `next` or `recover` target that is not a node of the graph, a `template(...)` placeholder with no matching argument, an unknown top-level key, and a graph `name` that is not a string literal.
