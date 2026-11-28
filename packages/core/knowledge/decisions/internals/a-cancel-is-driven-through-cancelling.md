---
type: decision
title: A cancel is driven through cancelling, and cancelled is final
description: cancelRun writes the run cancelling and the same driver that unwinds failures waits for its steps before it compensates or ends it cancelled
tags: workflow, reliability
---

# A cancel is driven through cancelling, and cancelled is final

A cancel cannot stop a function that is running. So `cancelRun` does not write an
ending: it writes `cancelling`, with the cause `WORKFLOW_CANCELLED`, and returns
that while anything is still being worked. A second cancel changes nothing. Once
the first write is made the cancel has taken effect, so `cancelRun` does not
reject because of what follows: it logs and resolves `cancelling`, and whoever
drives the run next carries on.

The canceller ends at once, by compare-and-set and with no run lease, what
nothing is working: a step not started, a sleep, a retry waiting out its delay,
and an approval or suspend gate. A gate waits with no function running, which is
why a `running` one can be ended here. It cancels child runs too.

Everything else is the driver's (`driveUnwind`, under the run lease), by the same
rules as [a failure unwind](an-unwind-waits-for-every-forward-step.md). Nothing
is compensated while a forward step is `running` or `cancelling`. With nothing
in flight the run is `compensating` if there is something to undo, and otherwise
`cancelled`. Both `cancelling` and `compensating` are `DRIVEN_RUN_STATUSES`, so
recovery picks up a cancel whose canceller died.

How a step ends records what it did. One that returns is `succeeded` and keeps
its result. One that throws after the cancel is `cancelled`, is not retried, and
keeps its error. One that lost its worker is `failed` as lease expired. A
`cancelled` step that had started is compensated with `ok: false`; one that never
started is not. Replay treats a `cancelled` step as settled.

A parent waits while a child is `cancelling` or `compensating`, and takes the
child's outcome once the child has ended. A cancelled run did not fail:
`runOutput` throws `WorkflowRunCancelledError` for it, compensated or not.

## A run that ends itself takes the same road

A body that throws `WorkflowCancelledException` is cancelling its own run. The
pass writes `cancelling` with the thrown reason and drives the run under the
lease it already holds, which it must not take again. The signal a pass uses to
stop because the run was already stopped is a separate class,
`WorkflowRunStopSignal`, so a stop is never mistaken for a request to cancel.

One case writes `cancelled` where the run stands, with nothing undone: the
exception thrown by a step's own function, closure steps included. What it should
mean there is undecided, so it keeps that behaviour. Graph `cancel` nodes are
undecided too.

A failure from outside the body goes through `failOrUnwind` as one from inside
does: an error that ends a pass, a definition that changed under the run, and a
scenario `after` hook, which overrules a run already `completed`. The only run
failed by a direct write is one that never started, because its creator refused
it.

**What this rules out:** writing `cancelled` while anything of the run is still
being worked, leaving `cancelled` again, and compensating beside a step that has
not ended.
