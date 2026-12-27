---
type: decision
title: A graph edge occupies one row
description: Both directions share a primary key and a reverse index, and a bounded recursive query walks the scoped relation
tags: [graph, kysely]
---

# A graph edge occupies one row

SQLite and PostgreSQL can both enforce uniqueness and traverse an indexed
edge table. Keeping graph extensions out of the database avoids an extra
installation step and keeps extension failures out of shared clusters.

The graph, scope, relation and endpoint types form the prefix of both indexes.
Reversing the endpoint IDs in the second index makes incoming lookups cheap.
A single insert or delete updates both directions. The affected row count
tells concurrent callers which one changed the relationship.

Endpoint IDs are JSON string literals in text columns. This lets a value like
`true` survive the automatic deserialization of booleans, dates and JSON in
`SerializePlugin`. The table contains no copy of an application's node data.

One hop is an indexed lookup. For deeper walks, SQL unions pairs of endpoint
and hop count. Two paths reaching the same endpoint at the same depth produce
one row. A cycle can still reach it at later depths, so the query limits hops
to the smaller of the requested depth and the scoped edge count. Counting
stops at the requested depth. Only the initial query can return the origin,
through an explicit self-edge.

The recursive arm is a `CROSS JOIN` from the walk to the edges, to hold SQLite
to that order. Without `ANALYZE` it otherwise reads every edge for each step.

Build both arms of the union with the query creator supplied by
`withRecursive`. Using the outer connection for the union applies
`withSchema` before Kysely knows the recursive name is local to the query.
