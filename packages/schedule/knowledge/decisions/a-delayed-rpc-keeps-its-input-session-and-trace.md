---
type: decision
title: A delayed RPC keeps its input, session and trace
description: The timer uses a snapshot of the input and session, and inspection returns separate copies
tags: [schedule, rpc, sessions, tracing]
---

# A delayed RPC keeps its input, session and trace

`InMemorySchedulerService.scheduleRPC` serializes the input and session together
before creating a timer. If the runtime cannot serialize either value,
scheduling fails and there is no pending task. Send binary data as a `Buffer`
or typed array. The serialized payload keeps a copy of the bytes, even when
the source view uses shared memory.

`structuredClone` would change a Node `Buffer` to a `Uint8Array` and keep shared
memory live. With `node:v8` serialization, Node can return a `Buffer` backed by
the serialized bytes themselves. `getTask` therefore decodes a separate copy
for inspection. Only the timer that consumes the task may decode the original.
The serialized form lives in one process for the lifetime of the timer.

When the timer fires, it removes the pending task and calls `rpcWithWire`
with the captured session and `traceWire(traceparent)`. The function runner
checks the caller's permissions. A failed call is logged once. Cron jobs
continue to call `runScheduledTask` with just the task name.
