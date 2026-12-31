---
type: decision
title: A delayed RPC runs under the session it was scheduled with
description: A scheduler must pass the captured session and parent trace to the normal RPC runner when the delay expires
tags: core, scheduler, rpc, sessions
---

# A delayed RPC runs under the session it was scheduled with

`SchedulerService.scheduleRPC` accepts an optional session and W3C trace
parent. When the task fires, invoke the named RPC with the data, session
and trace parent supplied at scheduling time. The RPC runner still checks
authentication, live scopes and permissions as it does for other calls.
With no session, only calls that allow an anonymous caller can run.

This keeps the identity shown by `getTask` consistent with the invocation.
A scheduler must never invent a privileged system user or borrow an unrelated
request's session when the timer fires. A recurring cron task has a
[separate entry point](a-scheduled-task-writes-its-caller-session-before-it-runs.md).

Check the complete path by scheduling a function that requires a scope.
The in-memory provider tests cover an authorized caller, a caller missing
that scope and a call without a session. Inspecting the stored job alone
cannot establish that a queue consumer uses its session.
