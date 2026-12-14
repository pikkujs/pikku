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

**What this rules out:** measuring sizes on read, and an automatic backfill on
first read.
