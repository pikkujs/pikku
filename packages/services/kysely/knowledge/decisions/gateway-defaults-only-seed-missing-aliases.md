---
type: decision
title: Gateway defaults only seed missing aliases
description: Replicas can start with different catalog versions while operators change assignments.
---

# Gateway defaults only seed missing aliases

During a rolling deployment an older replica can start after an operator has
changed a target. Reapplying that replica's defaults would silently undo the
edit. Defaults therefore create missing aliases only. Each operator edit must
match the revision that operator saw, including when two replicas handle edits
at the same time.

A namespace identifies the gateway across its replicas. Independent gateways
can share a database and reuse the same alias without sharing an assignment.
