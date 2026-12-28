---
type: decision
title: A delayed RPC keeps its input, session and trace
description: The timer uses a snapshot of the input and session, and inspection returns separate copies
tags: [schedule, rpc, sessions, tracing]
---

# A delayed RPC keeps its input, session and trace

`InMemorySchedulerService.scheduleRPC` takes a structured clone of the
input and session together before creating a timer. If either cannot be
cloned, scheduling fails and there is no pending task. Neither the
original objects nor the values returned by `getTask` or `getAllTasks`
can change what runs or when it is reported to run.

When the timer fires, it removes the pending task and calls `rpcWithWire`
with the captured session and `traceWire(traceparent)`. The function runner
checks the caller's permissions. A failed call is logged once. Cron jobs
continue to call `runScheduledTask` with just the task name.
