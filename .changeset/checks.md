---
'@pikku/core': patch
'@pikku/cli': patch
---

Add `pikkuCheck`, for what has to make sense about a whole project. Export one from a `*.check.ts` file, and `pikku validate` runs it with its own checks. A check is given the generated meta, loaded once and frozen, with `meta.usersOf(id)` to find what uses a function. `pikku validate` now runs as a workflow with one step per check.
