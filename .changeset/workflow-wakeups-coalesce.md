---
'@pikku/core': patch
'@pikku/kysely': patch
'@pikku/redis': patch
---

A workflow wake-up that loses the run lease no longer requeues itself once per duplicate. Duplicates arriving before the one pending retry is due fold into it (`LeaseRetryCoalescer`, which also prunes entries whose retry never came back), so a run's retry loop stays at one job. A run that reaches a final status, by a leased pass or by cancel or recovery, has its released lease row deleted (new optional `LeaseService.forget`, `forgetReleased` and `listReleased`, implemented for in-memory and Kysely; Redis also deletes the token counter), and the workflow recovery pass sweeps released `workflow-run:` rows of finished or missing runs a batch at a time. `holdLease` takes an options object with an `afterRelease` hook (a number is still the ttl), and its closing renewal is retried when it throws, so a transient store error no longer reads as a lost lease.
