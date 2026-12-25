---
'@pikku/core': patch
'@pikku/kysely': patch
'@pikku/cli': patch
'@pikku/test': patch
'@pikku/skills': patch
---

Declare a graph `temporal: true` to keep the history of its edges: write with `{ at }`, and read what was in effect at a moment, as known at a moment, with `at(validAt, { knownAt })`. Providers add it as `GraphService.temporal`; `InMemoryGraphService` and `KyselyGraphService` do. Run `pikku db generate` and `pikku db migrate` to install `pikku_graph_history`. History is stored apart from plain edges and is never erased. Graph walks on SQLite databases without `ANALYZE` no longer read every edge at each step.
