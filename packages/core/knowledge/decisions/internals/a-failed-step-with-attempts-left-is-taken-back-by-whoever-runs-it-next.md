---
type: decision
title: A failed step with attempts left is taken back by whoever runs it next
description: A step retry is two writes, so replay finishes the retry a dead pass began instead of making the write atomic across every store
tags: workflow
---

# A failed step with attempts left is taken back by whoever runs it next

A retry is `setStepError` on the failed attempt and then `createRetryAttempt`
for the next one. A pass that dies between them leaves a `failed` step with
attempts left, and replay used to read that as a step that had run out and fail
the run.

`takeBackFailedStep` (`workflow-step-claim.ts`) finishes the retry: a `failed`
step that is not `leaseAttemptsExhausted` gets its next attempt. It is called
where a pass runs the step itself: the start of `runInlineRetryLoop`, and the
orchestrator-retry branch of `inlineStep`. `rpcStep` leaves a failed step to
that loop only when its dispatch target is `inline`.

A step that goes to the queue is not taken back by replay. A `failed` queued step
with attempts left is the ordinary state between a worker's error and the queue's
redelivery, and the redelivery's claim (`claimStepByReadThenWrite`) creates the
retry; a replay creating one as well would run the step twice.

**What this rules out:** making the two writes one. That is a new operation on
the store, implemented again in every backend (kysely, redis, mongodb,
cloudflare, in-memory), to close a gap that replay can close without them.

A sibling finishing during queue backoff wakes the whole run. The replay
must pause at the failed step while the queue owes it another attempt.
The same applies to a queued compensation. A parent parked on a child
workflow has already handed off its job, so a failed child has no queue
retry pending for that parent step.

A missing pinned RPC suspends a run before the target executes. Resuming
creates a fresh attempt to fence delayed workers and increases the stored
retry limit by one to preserve the remaining business retries. A missing
dependency inside an already executing function does not qualify. Repeating
that function could repeat an effect it committed before the nested call.

A run-level suspension can belong to a parallel sibling. Only a lookup
failure for the dispatched target gets the step-level `RPC_NOT_FOUND`
marker. A stored error without that evidence remains subject to its retry
limit, even on a suspended run.
