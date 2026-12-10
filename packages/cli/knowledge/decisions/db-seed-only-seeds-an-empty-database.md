---
type: decision
title: pikku db seed only seeds an empty database
description: pikku db seed applies the dev seed without wiping, and refuses when any table other than sql_migrations holds a row
tags: cli, db, dev, safety
---

# pikku db seed only seeds an empty database

The dev seed is plain `INSERT`s, so a second run duplicates or fails. `pikku db reset` stays safe because it wipes first; `pikku db seed` has no wipe, so `firstTableWithRows` in `packages/cli/src/functions/db/local-db.ts` checks every table except `sql_migrations` and the command refuses, naming the first table with a row. There is no `--force`: `pikku db reset` is the way back to empty.

**Gotcha:** a migration that carries rows (data a deployed stage needs) makes the database non-empty, so `pikku db seed` after `pikku db reset --no-seed` refuses there. `reset` itself is unaffected, since it calls `devSeed` directly.
