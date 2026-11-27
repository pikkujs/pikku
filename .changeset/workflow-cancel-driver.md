---
'@pikku/core': patch
'@pikku/kysely': patch
'@pikku/mongodb': patch
'@pikku/redis': patch
'@pikku/cloudflare': patch
'@pikku/cli': patch
---

`cancelRun` now writes the run `cancelling`, waits for every step in flight, and only then compensates or ends the run `cancelled`, which is final. Steps not started, sleeps and approval gates are cancelled at once; a step that throws after the cancel is `cancelled` and is not retried; and the worker running a step saves it `cancelling` once it has fired the step's signal. Run history records `cancelledAt`, for which the Kysely workflow schema adds a column.

Custom workflow stores and run mirrors have a changed contract, and workers on an older version must be drained first: see `docs/MIGRATION.md`.
