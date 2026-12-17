---
'@pikku/core': patch
'@pikku/kysely': patch
'@pikku/mongodb': patch
'@pikku/test': patch
---

A step left `running` by a process that died is run again as a counted attempt (or failed once its retries are spent) instead of staying `running` for ever, and an inline step now holds a lease while it works so a live one is told apart from a dead one
