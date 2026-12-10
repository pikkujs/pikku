---
type: decision
title: pikku db seed only seeds an empty database
description: pikku db seed applies the dev seed without wiping, and refuses when any table other than sql_migrations holds a row
tags: cli, db, dev, safety
---

# pikku db seed only seeds an empty database

The dev seed is plain `INSERT`s, so a second run duplicates or fails. `pikku db reset` stays safe because it wipes first; `pikku db seed` has no wipe, so `firstTableWithRows` in `packages/cli/src/functions/db/local-db.ts` checks every table except `sql_migrations` and the command refuses, naming the first table with a row. There is no `--force`: `pikku db reset` is the way back to empty.

**Gotcha:** a migration that carries rows (data a deployed stage needs) makes the database non-empty, so `pikku db seed` after `pikku db reset --no-seed` refuses there. `reset` itself is unaffected, since it calls `devSeed` directly.

## `--from <folder>` is the exception

`pikku db seed --from <folder>` writes records from `<table>.json` files (arrays of records) and does not need an empty database: it skips any record whose `slug` already exists and never updates. `planSeed` in `packages/cli/src/functions/db/seed-records.ts` checks the folder against the introspected schema first (unknown table or column, generated column, missing or repeated slug, table without a `slug` column, a `{ ref, slug }` that names nothing, a cycle) and nothing is written when it finds a problem. A table a record refers to is written first (order comes from the refs actually used, not from foreign keys). Everything runs in one transaction. The folder is data only; nothing in it is executed.

Not covered yet: pictures (a field naming a file in the folder, uploaded through the storage service) and a marker that a folder was already seeded, so records the owner deleted are not recreated on a later run.
