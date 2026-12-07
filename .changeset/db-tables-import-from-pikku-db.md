---
'@pikku/cli': patch
'@pikku/skills': patch
---

`db/tables.ts` imports `defineTables`, `ColumnAnnotation`, `TableAnnotations` and the declaration types from the generated `#pikku/db` leaf (`#pikku/addon/db` in an addon) instead of `@pikku/core/db`. The CLI writes `.pikku/db/index.ts`, a forwarder of `@pikku/core/db`, in `pikku all` and before every command that loads `db/tables.ts` (`db generate`, `db codegen`, `db migrate`, `db export`, `meta db`), so it exists on a fresh clone with no `.pikku`. `pikku validate`'s `core-import` check now says `Import the same names from '#pikku/db'` (`'#pikku/addon/db'` in an addon) for the old import. See docs/MIGRATION.md.
