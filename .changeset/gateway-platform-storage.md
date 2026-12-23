---
'@pikku/kysely-postgres': patch
'@pikku/redis': patch
'@pikku/skills': patch
---

Hosts can import gateway platform services for Valkey and PostgreSQL. Each provider skips injected services and owns the connections it opens. `PikkuKysely.stop()` closes owned pools and keeps borrowed pools usable after queries.
