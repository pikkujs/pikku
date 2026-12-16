---
type: decision
title: Inline workflows cannot recover a restart mid-child
description: Without a queue service a parent that fans out child runs cannot survive a restart while a child is running; a durable queue plus startRecovery can
tags: workflow
---

# Inline workflows cannot recover a restart mid-child

A parent that starts several child runs at once (`Promise.all` over
`workflow.do` steps that name a workflow) is covered by
`workflow-parallel-children.test.ts` (inline) and
`workflow-parallel-children-queued.test.ts` (`QueuedWorkflowHarness`).

Inline mode, with no queue service, runs a child in the process that started
it. When that process restarts while a child is running, nothing is left to
finish the child, and resuming the parent does one of two things:

- it fails and compensates the parent, which marks the siblings that had
  already finished as failed too, or
- it waits forever on the orphaned child, whose step stays `running`.

On a durable queue the child's job survives the restart. `startRecovery`
redelivers it, the step is gathered on that delivery, and siblings that already
settled are not run again (replay reads their results).

**What this rules out:** treating inline mode as a production runtime for
fan-outs of child runs. An app that needs restart safety for them runs a queue
service; inline stays a development and test mode.
