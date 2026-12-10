---
type: decision
title: Recovery tells a parent step whose child already settled
description: A step running on a settled child counts as in flight everywhere, so a dedicated sweep settles it, fenced by the step's child run
tags: workflow
---

# Recovery tells a parent step whose child already settled

A child run settles in one write, and its parent step hears of it in a second
(`onChildWorkflowCompleted` / `onChildWorkflowFailed`). A process that dies
between them leaves the parent step `running` on a child that is over. Nothing
picks it up: the stalled-run query counts a `running` step with a `childRunId`
as in flight, and replay reads that step as still waiting.

`sweepSettledChildren` (`workflow-recovery.ts`) finds those steps through
`findChildWaitingSteps`, and `tellParentOfSettledChild`
(`workflow-child-recovery.ts`) does the second write from the child's run:
`setStepResult` with its output, or `setStepError` with `childRunFailure`. The
caller then resumes the parent run. It runs under the run's lease like every
other recovery write, so a pass working the run is left to see its own child end.

The write is fenced by the step's `childRunId`, read again at write time and
required to equal the child the sweep saw. `childRunId` belongs to an attempt:
`createRetryAttempt` and the claim clear it, so a step that has moved on to a
newer attempt is not given an earlier attempt's result. A kysely step keeps the
same `stepId` across attempts, so the step id alone cannot be the fence.

**What this rules out:**

- Changing `findStalledRunIds` to stop counting a step with a child. Resuming
  the parent alone would replay a step still `running` with no lease and start a
  second child.
- One transaction over the child's settle and the parent's update. It cannot
  span Redis, MongoDB or Cloudflare Durable Objects.
