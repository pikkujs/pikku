---
type: decision
title: A room member is an authenticated channel
description: The local EventHub indexes private room subscriptions by channel. The channel owns disconnect expiry and the SDK rejoins under the current session.
tags: core, channel, realtime, event-hub
---

# A room member is an authenticated channel

A user opening two tabs creates two members. One socket can join several
instances. Channels that share a definition see the same roster for a given
organization and instance. The server takes the organization and user from
the authenticated session. Only the channel ID, user ID and status are public.

Rooms use an internal EventHub with its own declared patterns and
subscription index. Both distributors share attached channels, delivery
backends, relays and one subscription sweeper. Application wildcards only
address the application index. The relay boundary prefixes patterns and
events with `app/` or `internal/`. Only trusted relays explicitly configured
with `internalTopics` carry membership changes.

The application cache holds a public member entry per room and channel.
A join reads the entries for that topic's subscribers. The subscriber list
is authoritative if a cache entry expires or a channel leaves mid-read.
Separate keys avoid rewriting a whole roster when two people join together.

A matching relay forwards changes. It cannot enumerate existing subscribers
on a different process. Complete initial snapshots assume a single process.

A suspended channel owns its memberships until its existing heartbeat
deadline. The SDK asks to join again when the socket reopens. Each join
checks permissions and scopes again and sends a fresh snapshot. Old expiry
callbacks match the original handler, so they cannot remove a new owner of
the same channel ID. The channel store holds no roster or profile data.

See [channel resumption](a-channel-resumes-with-a-single-use-key.md) and
[subscription authorization](subscribing-is-a-function.md).

Named locations use the existing member cache entry. The subscription retains its latest acknowledged state so a join that overlaps a write sees the current snapshot. The handler serializes the owner's requests. Look up its lifecycle directly on the distributor to avoid scanning every member for each update.

A cursor shares the member cache entry and the existing room event topic. Coalescing happens before transport and limits each SDK member to one movement in flight and one pending position. Presence changes hide the pointer during suspension. Selection keys survive independently.

Room locks reuse LeaseService tokens and keepLeaseAlive. The subscription retains only the lease handles it renews. Suspension stops renewal, and a resume refreshes the old token instead of reacquiring. A late release is conditional on the original token even when the channel has already acquired the same key again. A lock grants no write permission.
