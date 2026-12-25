---
type: decision
title: Edge history is a change log, not interval rows
description: One append-only row per change, numbered per edge so concurrent writers collide on the primary key, chosen over closing and splitting bitemporal intervals
tags: [graph, kysely, temporal]
---

# Edge history is a change log, not interval rows

`pikku_graph_history` holds one row for each change to an edge. The other shape
considered was one row per interval, with `valid_from`, `valid_to`,
`recorded_from` and `recorded_to`.

|              | Change log                                                                                   | Interval rows                                                         |
| ------------ | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Storage      | One row per change, never touched again                                                      | A backdated change closes a row (`recorded_to`) and inserts up to two |
| State lookup | Latest row at or before the instant; a walk probes for a newer row behind each connected one | A range test on the row itself, no probe                              |
| Writing      | One insert, no transaction                                                                   | Read, close and insert in one transaction, locking the edge           |
| Out of order | Nothing to repair                                                                            | Neighbouring intervals are split or merged                            |

PostgreSQL 18 can forbid overlapping intervals with `WITHOUT OVERLAPS`, and
older versions with an exclusion constraint. SQLite has neither, and needs the
same rule in application code. Both would give the two engines different
guarantees. The log needs only a primary key.

## One writer per revision

Each row takes the edge's next `revision`, part of the primary key. A writer
reads the newest revision, then the time and the current state, then inserts
the next number and does nothing on conflict. A writer that decided on stale
history always collides, and reads again. So identical writes that race append
one row, without a transaction or an advisory lock. `recordedAt` rises with
`revision` because it is computed from the newest row.

The two reads are separate statements on purpose. A time taken before the
revision is read can be earlier than the default `validAt` of a record already
counted, for instance after waiting for a connection. The writer then judges
the edge as of before that record and appends it a second time.

On PostgreSQL the time is `statement_timestamp()`: the database's clock, so
hosts that disagree do not matter, and one value for every row and hop of a
statement, where `clock_timestamp()` would differ by row and defeat the index.

## Cost

A depth walk is one recursive statement. Each candidate row is checked for a
newer one with an index probe, and both directions have a covering order
`(..., valid_at, recorded_at, connected)`. EXPLAIN on SQLite and PostgreSQL 18
shows every access by index.

That probe is the price of the log. Measured on one machine with 2000 nodes,
20000 edges and five records per edge, outgoing from one node, median of five:

| Depth | Nodes reached | SQLite plain / temporal | PostgreSQL plain / temporal |
| ----- | ------------- | ----------------------- | --------------------------- |
| 1     | 10            | 0.6 / 1.2 ms            | 1.0 / 2.3 ms                |
| 3     | 587           | 4.1 / 11.4 ms           | 6.0 / 36 ms                 |
| 8     | 1999          | 73 / 742 ms             | 149 / 3097 ms               |

A walk across most of a large relation is therefore ten to twenty times slower
than a plain one. Interval rows were not built, so there is no measured figure
for them. A lookup also reads all the history of each edge it touches.
