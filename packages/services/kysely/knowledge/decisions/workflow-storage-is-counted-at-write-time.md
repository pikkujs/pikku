---
type: decision
title: Workflow storage is counted at write time
description: A workflow summary's storage figure is a per-workflow, per-day counter the store adds to as payloads are written and subtracts from as runs are deleted, because the summary is polled and measuring the runs on each poll scans everything
tags: [workflows, storage, summary]
---

# Workflow storage is counted at write time

`getWorkflowSummary` is polled by a console. Its storage figure could be measured
on read — `sum(pg_column_size(...))` over the runs, steps and history — but that
reads every stored payload on every poll, and a busy workflow has thousands of
runs a day.

So the store counts instead. Whenever it writes a serialized payload (run input,
output and error, step input, result and error — a result or error twice, since
the step's history attempt keeps its own copy) it already holds the string, and
adds its UTF-8 length to a counter for the run's workflow. The counter is one
row per workflow per UTC day (`workflow_storage`): net `bytes` and `runs`, and
`bytes_written`, which deletes never touch, for growth. A summary reads the
rows; a delete measures only the rows it deletes and subtracts them.

The table is its own schema, `workflow-storage`, rather than a fifth table in
`workflow`. The workflow services refuse to start without `workflow`, so adding
to it would stop a database migrated before it from booting. The services look
for `workflow-storage` instead and keep no counters until it is there; a failed
counter write is dropped rather than failing the run.

Runs written before counting began are not in the counters. The summary says so
with `countedSince`, and `recountStorage` is the explicit, one-off backfill: it
measures every run once and writes the total as a baseline row (`0000-00-00`).

The figure is approximate: an overwritten value still counts until its run is
deleted, row overhead and indexes are not counted, and deleting a run written
before counting began can take the total below zero, which the summary floors.

**Clearing and recounting.** `clearRuns` is safe against a run that starts
compensating after it was selected on every store: Kysely takes a no-op row lock
on the eligible runs first, MongoDB claims each run with a delete that repeats the
status filter and Redis deletes in one script that checks the status. Only the
call that removed a run subtracts it from the counters. `recountStorage` is not
coordinated with writers: it measures, then replaces the baseline, so a run
written in between is under-counted until the next recount. Run it when the
workflow is quiet. A counter lookup that fails is retried on the next write
rather than cached as "absent".

**Known limits.** The counter write in a delete runs under a savepoint (raw
`SAVEPOINT`, since a driver need not implement Kysely's own): a database that
refuses it loses the counter update, with a warning to recount, not the delete.
The runs a delete removes are the ones it locked (`FOR UPDATE`; on sqlite a
no-op write that takes the database's write lock), read once and used for
measuring and for every delete. A counter lookup that found no table is
rechecked every 30 seconds and on an explicit recount. Not done, on purpose:
sqlite runs created before timestamps were written as ISO 8601 keep zone-less
`CURRENT_TIMESTAMP` text, which orders wrongly against ISO text on the same day;
normalising in `ORDER BY`, the cursor and `MAX` would defeat the indexes, so
only the day-level range filters are normalised. A listing sorted by duration
sorts on the stored `updated_at - created_at`, so an in-flight run (shown with
`now` as its end) sorts by its last update. A write racing a delete of its own
run can leave the counters off by that write's bytes until a recount.

**What this rules out:** measuring sizes on read, and an automatic backfill on
first read.
