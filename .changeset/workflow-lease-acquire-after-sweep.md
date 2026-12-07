---
'@pikku/core': patch
'@pikku/kysely': patch
---

A run's lease can be taken again after the recovery sweep or a run's end has deleted its released row. The Kysely lease service no longer reports such a key as taken when a sweep deletes the row it has just created, which stalled a parent unwinding a finished child until the next recovery pass. `LeaseService.forget` and `forgetReleased` now say that `acquire` must treat a deleted row as a free key.
