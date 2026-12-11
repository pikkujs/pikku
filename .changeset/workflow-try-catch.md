---
'@pikku/core': patch
'@pikku/inspector-go': patch
---

`try { ... } catch (e) { ... }` is now allowed in `pikkuWorkflowFunc` workflows: a step that fails after its retries (or a `throw`) runs the catch with `e` as `{ name, message, code }`. A workflow pausing, suspending or being cancelled is never caught. `finally` is not supported.
