---
'@pikku/core': patch
'@pikku/kysely': patch
---

A workflow wake-up that loses the run lease no longer requeues itself once per duplicate. Duplicates arriving before the one pending retry is due fold into it, so a run's retry loop stays at one job. A run that reaches a final status now has its `pikku_lease` row deleted (new optional `LeaseService.forget`, implemented for in-memory and Kysely) instead of leaving a released row behind forever.
