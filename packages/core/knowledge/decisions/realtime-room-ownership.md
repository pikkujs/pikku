---
type: decision
title: Realtime rooms have one owner per resource
description: Keep membership and leases scoped to a room instance and edits in application storage.
tags: [realtime, event-hub]
---

# Realtime rooms have one owner per resource

The [Rooms contract](../../../../docs/realtime-rooms.md) gives a room
authority over participation. Applications control the contents of the
resource. Closing the final tab can empty a room without deleting a document.

Scope a room by its definition, authorized tenant or project and instance key.
Route each instance to one owner or coordinate the roster through shared
infrastructure. A process-local map works when all requests for that resource
reach the same process. Relaying events alone cannot unify several rosters.
A cache can store a known member's transient values. Its expiry clock cannot
decide whether the member is connected.

Use the authenticated session for identity and access. A user can join
from several tabs. Each membership owns its own selection keys, one optional
cursor and any locks it acquired. Ending one membership must leave the
others intact. Applications grant server-side agents their own scoped
identities. Every member must be authorized to see the room's shared roster.

A network interruption and a deliberate departure have different effects.
Keeping the member briefly lets an authenticated reconnect recover selections
without flicker. A member ID is public and cannot authenticate a resume.
An old transport closing late must leave a resumed membership intact.
Lease expiry remains authoritative during recovery. Use the original lease
when releasing a lock so cleanup cannot release a successor's lease.

The application owns edit ordering, conflict policy and revision history.
For applications using versioned snapshots, commit the state and receipt
together before acknowledging the edit. Bind each receipt to the author and
operation ID. On a retry, an earlier receipt may accompany a newer snapshot.
Reconcile missed edits after opening the stream so an edit between the
initial read and subscription cannot be lost. Room cleanup never erases
application history.
