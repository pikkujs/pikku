---
type: decision
title: An attention func is analysed but is not an RPC and has no contract
description: pikkuAttentionFunc keeps function meta, so its body is checked, but gets no RPC entry and no input or output schema
tags: [inspector-go, inspector-rust, attention, rpc]
---

# An attention func is analysed but is not an RPC and has no contract

Decided 2026-12-07. `pikkuAttentionFunc` matches the `pikku.*func` name pattern,
so it was registered as an ordinary function: callable by name, with an input
schema named after `AttentionFuncInput`. That type lives in `@pikku/core`, no
schema was generated for it (PKU463), and the call would have failed with
`MissingSchemaError`. Nothing calls it by name: the attention runtime runs the
object `addAttentionFunc` is handed.

```decision
chosen: Keep the function meta; skip the RPC entry and the input and output types.
rules-out:
  - Not registering it at all, which drops the checks that walk function meta
    (rpc.invoke targets, SecretService aliases)
  - Generating the AttentionFuncInput schema, which would publish a call nobody makes
because: The body is app code and needs the same checks; only the call by name
  is meaningless.
```
