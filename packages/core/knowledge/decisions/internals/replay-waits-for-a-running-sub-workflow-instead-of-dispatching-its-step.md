---
type: decision
title: Replay waits for a running sub-workflow instead of dispatching its step
tags: workflow
---

# Replay waits for a running sub-workflow instead of dispatching its step

A step that started a sub-workflow stays `running` with no lease: the
sub-workflow, not a worker, completes it. Replay used to read "running, no
lease" as a lost worker and dispatch the step again, which starts a second
sub-workflow.

`rpcStep` now waits (throws `WorkflowAsyncException`) when the step is
`running`, has a `childRunId`, and the run is not inline. When the
sub-workflow settles, the existing completion path updates the step and resumes
the parent; if that was lost, the replay settle (see
replay-settles-a-step-whose-sub-workflow-already-finished) reads it.

Inline runs are left alone: their sub-workflow is awaited in-process, so a
replay that meets a `running` step means the process died, and waiting would
stall the run. That case is still unhandled.

Only a step whose link was recorded is covered. A kill between starting the
sub-workflow and recording the link still starts a second one.
