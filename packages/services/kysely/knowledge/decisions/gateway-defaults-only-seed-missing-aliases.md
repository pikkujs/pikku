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

The host can supply an assignment store and a receipt writer independently.
Only the PostgreSQL platform provider opens a dedicated pool for missing
services. External databases require migrations. A host that owns a dedicated
database can opt into provisioning both tables, including the receipt ID
upgrade. The host returns the pool owner for singleton shutdown. Kysely calls
the driver's end method after the first query, so that path also has to
respect pool ownership.
