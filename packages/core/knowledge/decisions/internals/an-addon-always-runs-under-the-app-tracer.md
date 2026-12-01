---
type: decision
title: An addon always runs under the app's tracer
description: An addon's singleton services always carry the app's tracer, whatever its factory returned, so a call into an addon stays in the caller's trace.
tags: core, addon, observability
---

# An addon always runs under the app's tracer

`getOrCreatePackageSingletonServices` sets an addon's `tracer` to the app's,
whatever the addon's `createSingletonServices` returned, and removes it when the
app has none. The generated `pikkuAddonServices` wrapper also forwards `tracer`
after the factory's result, as it forwards `logger`.

## Why

An addon's factory returns the services it picked. The admin addon picked a
list that left `tracer` out, so every function it owns ran with no span: a
trace that called into it ended at the caller. In the live runs view every
`/rpc` call stopped at `rpcCaller`, because most traffic was admin calls.

## Rejected: letting an addon keep its own tracer

The first fix only filled `tracer` in when the addon returned none. There is no
case for an addon bringing its own: its spans belong to the trace that called
it, and a separate tracer exports them somewhere else, cut off from that trace —
the same broken view by another route. The tracer is the runtime's, like the
logger, not a choice an addon makes.
