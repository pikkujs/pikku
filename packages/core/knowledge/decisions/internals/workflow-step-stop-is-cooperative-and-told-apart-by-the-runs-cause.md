---
type: decision
title: A running workflow step is stopped only by a cancel, its deadline or a lost lease
description: The stop is a per-attempt signal; a cancel is recognised by the run's recorded cause, because a run also compensates when another step fails
tags: workflow
---

# A running workflow step is stopped only by a cancel, its deadline or a lost lease

Each attempt gets its own `AbortSignal` (`workflow-step-signal.ts`). A
`compensating` run is not enough to abort a forward step: a run also compensates
when another step fails. `isRunCancelled` therefore reads the cause the unwind
recorded (`WORKFLOW_CANCELLED`). A step that has not started is different: it is
refused by any cancelled or unwinding run (`isRunClosedToSteps`).

- The in-process abort hangs off `updateRunStatus`, not `cancelRun`, because
  child runs are cancelled through the former. Another process is seen by a
  timer that reads the run with `getRun`; `getRunStatus` has no cause code.
- A step's failure path reads the run instead of `signal.aborted`, which may not
  have been told yet. On a cancelled run the failure is recorded and the step
  relabelled `cancelled`, keeping its error, and nothing is rethrown, or the
  queue would deliver the job again.
- `cancelling` is saved by the worker running the function, once its signal has
  fired for a cancel (`runSavingCancelling`). Nobody else knows the function was
  told, so a canceller never writes it, and a step whose function was given no
  signal (a closure, a child workflow, an agent, a virtual user) stays
  `running`. The write is best effort, and is awaited before the outcome is
  recorded so the two reach the store and its history in order.
- A refused step needs a final outcome, or the unwind waits on it forever. A
  first attempt is also marked `noCompensate`, because it never ran.
- A cancel keeps the step lease renewed until the function settles. A deadline
  stops renewing and does not wait, because the function may never settle. A
  deadline that passes on a cancelled run aborts the signal and does wait:
  abandoning the call would let compensation run beside it. The run is read when
  the timer fires, not trusted from the signal.
- `timeout` is stored on the step because a recovery pass rebuilds a lost job
  without the workflow body's options.

**What this rules out:** aborting forward steps from the run status alone, and
anything that aborts, refuses or skips a compensation step because of a cancel.
