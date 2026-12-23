---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/kysely-postgres': patch
'@pikku/deploy-standalone': patch
'@pikku/skills': patch
---

Supply an optional clusterRelay singleton to share room and application updates across nodes. PgClusterRelay uses one PostgreSQL listener. Addons retain the application publisher. Move any addon relay registration to the host because addon services no longer receive eventHubRegistry or clusterRelay.
