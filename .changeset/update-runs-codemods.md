---
'@pikku/cli': patch
---

`pikku update` now rewrites your source for breaking changes, with codemods. They run on every `pikku update`, report what they would change, and write it with `--update` (`--no-codemods` skips them). A codemod rewrites only what still has the old shape, so running it again does nothing, and `pikku update` keeps no record of which ones have run. The first moves the scenario runtime imports from `@pikku/core/scenario`, `@pikku/core/scenario/coverage` and `@pikku/core/services/file-scenario-run-store` to `@pikku/test/scenario`, `@pikku/test/scenario/coverage` and `@pikku/test/scenario/run-store`; add `@pikku/test` as a dev dependency yourself. Codemods read your source with `@ast-grep/napi`, which the standalone `pikku` binaries embed per platform.
