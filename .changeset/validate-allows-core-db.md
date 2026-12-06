---
'@pikku/cli': patch
---

`pikku validate` no longer reports `core-import` for `import { defineTables } from '@pikku/core/db'` in `db/tables.ts`, the documented way to declare tables. `@pikku/core/db` joins `@pikku/core/services` and `@pikku/core/collections` as a subpath an app may name: the CLI loads `db/tables.ts` to generate from it, and the column annotation types have no `#pikku` leaf. The fix hint now lists the allowed subpaths.
