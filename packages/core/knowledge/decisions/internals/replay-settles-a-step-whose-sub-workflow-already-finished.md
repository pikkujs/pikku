---
type: decision
title: Replay settles a step whose sub-workflow already finished
description: A sub-workflow settles in one write and its step hears of it in a second, so replay reads the sub-workflow's own run rather than a sweep guessing
tags: workflow
---

# Replay settles a step whose sub-workflow already finished

A sub-workflow settles in one write, and the step waiting on it hears of it in a
second (`onChildWorkflowCompleted` / `onChildWorkflowFailed`). A process that
dies between them leaves the step `running` with a `childRunId` pointing at a
run that is over.

Recovery's own rule is that replay is the recovery, so `rpcStep` settles it:
`settleStepFromChild` (`workflow-child-step-settle.ts`) reads the sub-workflow's
run when it meets a `running` step with a `childRunId`, and if the run has
settled gives the step its output (`setStepResult`) or its failure
(`childRunFailure`, `setStepError`). A step with a child has no worker to wait
for, so the sub-workflow's run is the only record there is.

Without this, replay meets a `running` step with no lease, which
`runningStepLease` reads as `undefined` and not as held, dispatches it again,
and the claim starts a second sub-workflow.

**What this rules out:**

- A recovery sweep that finds such steps and tells their parents. It needs a new
  store method, its query must filter on the sub-workflow's status or a page of
  legitimately running ones starves the stuck ones, and it works on no store
  until each one implements it. Replay works on every store, whenever the parent
  is resumed for any reason.
- One transaction over the sub-workflow's settle and the step's update. It
  cannot span Redis, MongoDB or Cloudflare Durable Objects.

**Cost:** one `getRun` per still-waiting sub-workflow step on each replay. A
fan-out of N replays on each sibling that settles, so about N² reads over the
whole fan-out. If that shows up, read only steps that have waited longer than a
sibling normally takes to tell its parent.
