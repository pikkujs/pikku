---
type: decision
title: A step becomes scheduled only from pending
description: The step is queued before it is marked scheduled, so a worker can finish it first; every store moves only a pending step, or the run waits forever for work already done
tags: [workflows, steps, queues, stores]
---

# A step becomes scheduled only from pending

A pass puts a step on the queue and then marks it `scheduled`. A worker in
another process can claim the step, or finish it, between the two. A store that
wrote `scheduled` regardless turned `succeeded` back into `scheduled`: replay
waits on a scheduled step, its job is gone, and the stalled-run sweep leaves a
run with a scheduled step alone, so the run stayed `running` forever (#2854).

`setStepScheduledImpl` is therefore conditional on `pending` in one atomic
write: a `WHERE` in SQL, a filter in MongoDB, a script in Redis.

Marking the step before queueing it is not the fix. A crash between the two
would leave a `scheduled` step with no job, where a `pending` one is found by
the relay and dispatched again.

**What this rules out:** a store whose `setStepScheduledImpl` writes the status
without checking it.
