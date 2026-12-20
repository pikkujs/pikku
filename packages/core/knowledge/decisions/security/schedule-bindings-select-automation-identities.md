---
type: decision
title: Schedule bindings select automation identities
description: The same business operation can have a human caller and an independent scheduled caller.
tags: [scheduler, permissions]
---

# Schedule bindings select automation identities

A schedule may outlive its author. Binding the identity to the trigger keeps interactive calls attributable to the person making them. Only a scheduled invocation can use the schedule's account. A conflicting caller or stale binding must stop the run.

Provisioning is a separate administrative action. Repeating it on a timer would silently undo an operator's revocation. Each invocation resolves a stage-local identity and limits current grants to the declared roles still assigned to it. An unrelated broad grant on the same row must never widen a timer's access.

The service account session is transient. Persisting it to a human session store would let background work change a person's login state. A subsequent run resolves permissions again.
