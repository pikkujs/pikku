---
'@pikku/cli': patch
---

`pikku ci` runs `pikku db migrate` after `pikku all` instead of before it. On a clean checkout, migrate inspects the project before anything generated what that needs, so it failed for a workspace addon that ships tables (no `.pikku/db/pikku-db-meta.gen.json`) and for a function whose schema is built from the generated table zod (`#pikku/db/zod.gen.js`). `all` makes the DB types from the migration files on its own; migrate then regenerates them from the migrated database for the build, validate and test stages.
