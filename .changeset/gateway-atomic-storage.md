---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/redis': patch
'@pikku/kysely': patch
'@pikku/skills': patch
---

Expose shared AI gateway storage contracts, a Redis cache adapter with a required per-gateway prefix and a Kysely usage writer that accepts deliveries directly. Compile bounded counter and lease reads, nullable field updates and multi-field audit entries in Pikku atomic functions.
