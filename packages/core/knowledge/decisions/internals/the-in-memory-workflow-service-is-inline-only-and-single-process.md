---
type: decision
title: The in-memory workflow service is inline-only and single-process
description: InMemoryWorkflowService wires no queues and implements withRunLease/withStepLock as pass-throughs, because inline execution has no second holder to exclude
tags: services
---

# The in-memory workflow service is inline-only and single-process

`InMemoryWorkflowService` (`packages/core/src/wirings/workflow/in-memory-workflow-service.ts`)
calls `super({ ...options, wireQueues: false })` and implements `withRunLease` and
`withStepLock` as bare `return fn()`. Both look like unfinished work and neither
is.

Every step runs inline in the process that started the run: there are no queue
workers, so no other worker can be mid-step on the same run, and all state lives
in this instance's `Map`s, so no other process can see it to contend for it. A
lock would be excluding a competitor that cannot exist. It is offered for CLI
tools that want step orchestration, for tests, and for single-process apps that
do not need persistence — and the run state is unbounded and lost on restart,
which is the price of that.

**What this rules out:** treating the no-op locks as a bug and adding real
locking here, and running this service anywhere a second process or a queue
worker could touch the same run. A deployment that needs either wants a
persistent `WorkflowService` implementation instead; there is nothing to fix in
this one.

## A wake-up continues the run in-process

A sleep's timer and an approval's answer both end in `resumeWorkflow`, which
the base service turns into an orchestrator job on the queue. With no queue
that threw "QueueService not configured" inside the timer callback, the error
was only logged, and the run stayed `running` forever. Every sleeping inline
run stalled.

The service now remembers the RPC each run was started with (`startWorkflow`)
and, when no queue service is registered, `resumeWorkflow` calls
`orchestrateWorkflow` with it directly. With a queue service registered, the
base behaviour is unchanged. The remembered RPCs are never released, the same
unbounded-memory price as the rest of this service's state.

Run ids and step names can both contain colons. Each run owns a map of current steps by name. A retry resolves the previous step id through its stored run and name and verifies the attempt is still current. Graph reads and branch choices follow the same ownership rule. Deleting a run or closing the service clears its inline registration, retained RPC and pending sleep timers. Reusing an id starts with a fresh owner.
