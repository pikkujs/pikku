---
'@pikku/addon-admin': patch
'@pikku/better-auth': patch
'@pikku/cli': patch
'@pikku/core': patch
'@pikku/kysely': patch
'@pikku/test': patch
---

An administrator can see which relationships an app stores. `admin:graphListRelations` and `admin:graphEdges` are new, read-only and gated by the new `admin:graph:read` scope. For a graph that keeps history they read the links in effect at a moment, each with the time it took effect. Wiring the admin addon still creates no graph tables in an app that uses no graph.

A `GraphService` and its `temporal` store may now offer `catalog`, which lists the relations and edges they hold. The memory and Kysely providers do. `catalog` can no longer be the name of a graph declared for generated functions.
