---
'@pikku/kysely': patch
'@pikku/cli': patch
'@pikku/skills': patch
---

Persist scoped graph relationships with `KyselyGraphService` on SQLite and PostgreSQL. Local projects requesting `graph` use the open database unless the host supplies a provider. Run `pikku db generate` and `pikku db migrate` to install the edge table.
