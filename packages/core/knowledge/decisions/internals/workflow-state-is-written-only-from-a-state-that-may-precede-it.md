---
type: decision
title: Workflow state is written only from a state that may precede it
description: Run and step writes are compare-and-set in the store, so a writer acting on an old read is refused instead of undoing what happened since
tags: workflow, reliability
---

# Workflow state is written only from a state that may precede it

A pass reads a run, works, and writes. A cancel, another pass or a recovery sweep
can land between the two, and reading again just before the write only narrows
that window. So the store applies a write only when what it replaces may precede
it, and says whether it did.

## Runs

`transitionRunStatusImpl(id, from, status)` is the only run status write.
`updateRunStatus` takes its sources from `RUN_STATUS_SOURCES`. An unwind names its
own, because it is the one writer that may leave `cancelling` or
`compensating`. `cancelled` is final, and a failure may not start unwinding a
cancelled run: a step failing after a cancel would rewrite why it is unwinding.

A refused writer does not announce the outcome it did not write. It leaves the
parent to whoever did settle the run.

Each store makes the check and the write one operation: a `WHERE status IN` in
Kysely, a filtered update in MongoDB, a script in Redis. The in-memory service has
no await between the two. A Durable Object interleaves calls at every await, so it
runs its conditional writes one at a time.

## Steps

Every step write is checked against `STEP_SOURCES`, and against the attempt where
the writer has one. An outcome applies only to a `running` or `cancelling` step.
`setStepCancelling` moves a `running` step to `cancelling` for one attempt, and
is refused once there is an outcome. A `cancelling` step takes what a `running`
one does while its function has not ended (outcome, lease renewal, child link,
branch), and nothing that would start work: it is not set running or scheduled,
and not retried. So a late write
from the very attempt that was failed as lost is refused, which a check on the
attempt number alone would let through. A refused outcome throws
`WorkflowStepSupersededError`. A refused `setStepScheduled` is silent, because it
means a worker claimed the step before the dispatcher got round to marking it.

Writers that settle a step nobody has to be running name `unsettled`: a sleep, a
refused step, a compensation row with no function of its own.

A child run in the parent's process records its outcome on the parent step as it
ends, before the engine that ran it does. `childStepRetryStore` and the queued
step's `record` accept that refusal. A Durable Object's step worker claims
nothing, so `recordDispatchedOutcome` marks the step running first. It names no
attempt, so a report from an older attempt can still land on a retry.

## Claims

`CLAIMABLE_STEP_STATUSES` lists what a dispatch may take a step from. A status
it does not name is left alone, `cancelled` among them. A claim that meets a
`cancelling` step whose lease has lapsed fails it as lost and wakes the run, so
a redelivered job re-drives a cancel whose worker died.
`claimStepStatus` is each store's atomic take. It applies the lapsed-lease and
no-child checks to a step that is `running` or `cancelling`, whatever sources the
caller names: a store that keyed them on `running` alone would hand a live
`cancelling` step to whoever asked for it. A claim that runs a lost step again
names `STEP_SOURCES.lost`, which leaves `cancelling` out, so a step marked between
the claim's read and its take is not run again.
`settleUnclaimableStep` also fails a lost forward step of a stopped run instead of
running it again, after taking it, so a worker that renewed in the meantime keeps
it. A cancel can still land between that check and the reclaim. The claim then
marks the step with the attempt it took over (`lapsedAttempt`) and the queued
step records that attempt as lost. By then the store has moved the step to a new
attempt number, so the number sits in the error and not in `attemptCount`.

## A child is linked before it can start

`cancelRun` writes the parent `cancelling` and only then reads the parent's steps
to cancel their children. `startLinkedChildRun` writes the link in
`onRunCreated` and only then reads the parent. Whichever runs second sees what the
first wrote, so a cancel either finds the child or the child is cancelled before
it starts.

**What this rules out:** a run or step write that does not name its sources, and
starting a child run before its parent step names it.
