---
type: decision
title: Leases are judged by the database's clock
description: A lease and a step lease are written and compared in SQL against the server's own clock, stored as epoch milliseconds, so no worker's clock decides who holds anything
tags: [leases, workflows, kysely, clocks]
---

# Leases are judged by the database's clock

A lease is only as good as the clock that decides it has lapsed. When each
worker computed `new Date(Date.now() + ttl)` and compared against its own
`Date.now()`, a worker whose clock ran an hour fast saw every live lease as
expired and took it — a lease and a step claim both — and wrote leases that
outlived their ttl by the same hour for everyone else.

So both leases are computed in SQL: `expires_at` is set to _now + ttl_ and
compared against _now_, where _now_ is the database's —
`clock_timestamp()` on Postgres. There is one clock,
and every worker reads it. The columns are `bigint` epoch milliseconds rather
than `timestamp`, because the arithmetic then means the same thing in every
dialect and no driver gets to reinterpret a time zone.

`PgKyselyLeaseService` and `PgKyselyWorkflowService` override `nowMs()`; `KyselyLeaseService` and `KyselyWorkflowService`
keep the process clock, which is only correct when every process shares a host,
as they do on SQLite.

**What this rules out:** comparing a lease in JavaScript after reading it — the
claim used to pre-check `isStepLeaseLive` in the app, and that check is exactly
where a skewed worker decided wrongly.

**Testing it:** PGlite runs in-process and takes its clock from the JS
`Date.now`, so skewing `Date.now` skews the database too and a skew test on
PGlite proves nothing. The skew assertions live in
`verifiers/workflows/src/tests/lease-db.assert.ts`, against a real Postgres
server.
