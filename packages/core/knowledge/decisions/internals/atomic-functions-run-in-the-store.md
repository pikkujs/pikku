---
type: decision
title: Atomic functions run in the store
description: A local fallback would let concurrent replicas both admit the same remaining capacity.
tags: core, services, atomic
---

# Atomic functions run in the store

A reservation can touch more than one limit. If two replicas see the last unit
before either updates it, separate reads and writes can admit them both.

```decision
chosen: Compile a bounded operation and run its checks and writes together on the storage server.
rules-out: Replaying the JavaScript callback locally when the store is unavailable.
because: A local fallback loses the shared decision across replicas. Expiring cache entries also cannot preserve an outstanding reservation.
```

Keep refusal paths before mutation. Valkey prevents another client from
interleaving commands, but an error does not undo earlier writes. Validate
the inputs and stage the commands first. A reply can be lost after a commit,
so retryable operations still need an application-level identity.
