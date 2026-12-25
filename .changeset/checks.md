---
'@pikku/core': patch
'@pikku/cli': patch
---

Add `pikkuCheck`, for what has to make sense about a whole project. Export one from a `*.check.ts` file, and `pikku validate` runs it with its own checks. A check is given the generated meta, loaded once and frozen, with `meta.usersOf(id)` to find what uses a function. See `docs/checks.md`.

`pikku validate` now runs as a workflow with one step per check, and `--codegen` runs `pikku all` before it decides which checks apply. Seven of its own checks are written with `pikkuCheck`: collection grants, mocks, placeholder brand, app styling, translations, block packages and add-on packages. For those, `validate.rules` now applies, translation findings have absolute paths, and they are reported after the other checks. The summary counts checks and folders instead of naming each kind.
