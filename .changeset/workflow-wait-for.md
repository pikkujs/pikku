---
'@pikku/core': patch
'@pikku/inspector-go': patch
---

New `workflow.waitFor(name, { check, input, until, every, timeout })`: calls the `check` RPC every `every` until `until(result)` holds or `timeout` passes, as durable steps and sleeps (no worker is held). It resolves to `{ timedOut, result, attempts }` and does not throw on timeout. Usable in `pikkuWorkflowFunc` workflows.
