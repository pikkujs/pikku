---
type: decision
title: An attention func is invoked by name, with a contract the inspector declares
description: pikkuAttentionFunc is an internal RPC, never exposed, whose input and output types the inspector writes itself
tags: [inspector-go, inspector-rust, attention, rpc]
---

# An attention func is invoked by name, with a contract the inspector declares

Decided 2026-12-07, replacing the same day's "an attention func is not an RPC".
The attention timer calls each func with `rpc.invoke`, so a func is deployed,
bound and given its services like any other, on one server or many. Core calling
the function object instead forced every func into the timer's worker.

The contract is fixed: `{ projectKey }` in, a score or nothing out. The core
types naming it get no generated schema (PKU463), so the inspector declares both.

```decision
chosen: Register it as an internal RPC with inspector-declared input and output types.
rules-out:
  - Calling the registered function object, which needs deploy bundling of its own
  - Exposing it, since only generated server code calls it
because: Pikku already places, binds and serves functions reached by rpc.invoke.
```
