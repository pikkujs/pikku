---
type: decision
title: Edge history is a change log, not interval rows
description: One row per change that writes never touch again, numbered per edge so concurrent writers collide on the primary key, chosen over closing and splitting bitemporal intervals
tags: [graph, kysely, temporal]
---

# Edge history is a change log, not interval rows

`pikku_graph_history` holds one row for each change to an edge. The other shape
considered was one row per interval, with `valid_from`, `valid_to`,
`recorded_from` and `recorded_to`.

|              | Change log                                                                                   | Interval rows                                                         |
| ------------ | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Storage      | One row per change, never touched by a later write                                           | A backdated change closes a row (`recorded_to`) and inserts up to two |
| State lookup | Latest row at or before the instant; a walk probes for a newer row behind each connected one | A range test on the row itself, no probe                              |
| Writing      | One insert, no transaction                                                                   | Read, close and insert in one transaction, locking the edge           |
| Out of order | Nothing to repair                                                                            | Neighbouring intervals are split or merged                            |

PostgreSQL 18 can forbid overlapping intervals with `WITHOUT OVERLAPS`, and
older versions with an exclusion constraint. SQLite has neither, and needs the
same rule in application code. Both would give the two engines different
guarantees. The log needs only a primary key.

`anonymise` and `erase` are the only statements that update or delete rows. Each
is a single statement that matches a node by type and ID across relations, so it
reads the whole scope through the `(graph, scope)` prefix of an index. That is
acceptable for a rare operation.

## One writer per revision

Each row takes the edge's next `revision`, part of the primary key. A writer
reads the newest revision, the time and the current state in one statement, then
inserts the next number and does nothing on conflict. A writer that decided on
stale history always collides, and reads again. So identical writes that race
append one row, without a transaction or an advisory lock. `recordedAt` rises
with `revision` because it is computed from the newest row.

A writer that collides waits a random time, up to a ceiling that doubles to
200 ms. Without the wait, two hundred writers of one edge collided round after
round and some ran out of attempts.

Under `REPEATABLE READ` or `SERIALIZABLE` the collision is a `40001` error,
which the caller's transaction has to retry.

On PostgreSQL the time is `statement_timestamp()`: the database's clock, so
hosts that disagree do not matter, and one value for every row and hop of a
statement, where `clock_timestamp()` would differ by row and defeat the index.

## Cost

A depth walk is one recursive statement, with a probe for a newer row behind
each candidate. Both directions have a covering order
`(..., valid_at, recorded_at, connected, due)`. The default "now" condition is an
`OR`, which is a filter: the index is still sought by the whole edge or node.

An index used is not enough. Without `ANALYZE`, the normal state of a SQLite
database, the planner reordered the recursive step and read the whole relation
through the namespace prefix for every step: 16 s at depth 2. The step is now a
`CROSS JOIN`, which SQLite does not reorder, for plain and temporal walks, and a
test reads the plan of an unanalyzed database. The subquery that bounds the hops
still reads the namespace prefix, stopping after `depth` edges.

Measured on one machine with 2000 nodes, 20000 edges and five records per edge,
default walk, outgoing from one node, median of three, plain / temporal:

| Depth | Nodes reached | SQLite, no ANALYZE | SQLite, analyzed | PostgreSQL 18, vacuum analyzed |
| ----- | ------------- | ------------------ | ---------------- | ------------------------------ |
| 1     | 15            | 0.5 / 1.3 ms       | 0.5 / 1.3 ms     | 1.0 / 2.3 ms                   |
| 3     | 1037          | 6 / 19 ms          | 5 / 15 ms        | 7 / 57 ms                      |
| 8     | 1999          | 74 / 700 ms        | 85 / 686 ms      | 103 / 2865 ms                  |

PostgreSQL after a bulk load, before autoanalyze, took 232 ms for one temporal
step, and a three-step walk was still running after more than 30 s, when it was
stopped.

## No materialised snapshot for deep walks

Computing the edges in effect once per query, and walking that, was tried in
review and not adopted. On a walk across most of the relation it went from 3.1 s
to about 0.12 s on PostgreSQL. On a narrow walk, which is the usual one, it went
from 6 ms to 77 ms, because it reads the whole relation whatever the walk needs.

Interval rows were not built, so there is no measured figure for them. A lookup
also reads all the history of each edge it touches.
