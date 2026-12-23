---
type: decision
title: Realtime rooms have one owner per resource
description: Keep the live roster local to a resource owner and the ordered edits in application storage.
tags: [realtime, event-hub]
---

# Realtime rooms have one owner per resource

Route each authorized resource, including its tenant, to one room owner.
A process-local map works when all requests for that resource go to one process.
A cluster needs sticky routing by resource or a shared room owner. Relaying the
event alone cannot turn several rosters into a single presence list.

A user can connect from several tabs. The session supplies their identity and
each tab supplies its own connection id. The server checks authorization on
every request. An application grants an agent its own scoped identity.
Everyone admitted to the same room must be entitled to read the same state.

Commit the new state and its bounded receipt window in one compare-and-swap.
Only then acknowledge the request. Lost acknowledgements replay the original
receipt with the latest snapshot. The receipt belongs to the submitted id
and author. Its version can precede the snapshot if a teammate edited during
a retry. The client must verify both before displaying either. A sync may
omit state only at the version the caller already holds. Older bases outside
the retained window fail closed. The application decides when a stale operation
can be merged. Show a refused operation to its author.

Publish only an invalidation on an authenticated Event Hub topic. An
authenticated sync reads current state and presence after a missed message or
reconnect. A writer can commit after the initial snapshot and before the Event
Hub receives the subscription. Refresh on each successful stream opening,
even if no event arrives. Continuous subscriptions report a clean shutdown as a
disconnect so a restarted server can send invalidations again. A proxy may keep
a dead stream open. The room returns an ephemeral membership id to its owner
on every sync and edit. A change tells that tab to resubscribe and sync,
even when the first reply went missing. This id grants no access. Selections
expire independently of revisions. A storage outage must fail the edit
without changing the state clients can read.
