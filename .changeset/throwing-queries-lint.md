---
'@pikku/cli': patch
'create-pikku': patch
'@pikku/skills': patch
---

`pikku validate` requires a new oxlint rule, `pikku/prefer-execute-take-first-or-throw`, from the `@pikku/cli/oxlint` JS plugin: `executeTakeFirst()` followed by `if (!row) throw ...` becomes `executeTakeFirstOrThrow(() => ...)`, and `bun lint --fix` rewrites it. Run `pikku enable oxlint` to add it to an existing app, or set `lint.enforceThrowingQueries` to `"off"`.
