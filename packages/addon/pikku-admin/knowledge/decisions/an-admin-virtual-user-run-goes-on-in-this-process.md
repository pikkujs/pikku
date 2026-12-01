---
type: decision
title: An admin virtual-user run goes on in this process
description: runVirtualUser records the run, answers with its id, and runs it unawaited in the same process; anything that fails before the run can record it is recorded here. No queue, so a serverless unit can cut a run short.
tags: admin, virtual-users, runs
---

# An admin virtual-user run goes on in this process

`runVirtualUser` writes the run record, answers with the run id, and runs the
virtual user in the same process without awaiting it. A run takes minutes; a
request held open that long survives neither a rollout nor a proxy timeout.

`executeVirtualUserRun` records its own outcome, failure included. Signing in
happens before it, so `runVirtualUser` catches that and records it as the run's
failure too. If recording itself fails, the error is logged rather than
swallowed: the run is then left `running`, and the log is the only trace.

## Known gap: no queue

The scaffold's `runVirtualUser` puts the run on the `pikku-virtual-user-runs`
queue when the app has a queue service, because a queue is the only dispatch
that survives a deployment that puts each function in its own unit. The admin
addon does not: that queue's worker exists only when the app turns on
`scaffold.virtualUser`, and no addon wires a queue worker of its own yet.

So on a serverless unit an admin-started run can be cut off when the
invocation ends, and the record stays `running`. Only the scheduler tick marks
stale runs as stopped, so an app with only the admin addon keeps that row.
Giving the addon its own queue worker is the fix, and a design question of its
own (addon queue names, per-unit deploy).
