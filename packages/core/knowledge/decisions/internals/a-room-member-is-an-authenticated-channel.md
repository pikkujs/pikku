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

The host creates separate EventHubs for rooms and application subscriptions.
They share socket connections, delivery backends and one subscription sweeper.
Each hub owns its topic index. Room permissions authorize membership.
Subscribe function declarations apply to the application hub. The host
can connect both hubs to one optional cluster relay. The `rooms` and
`subscriptions` namespaces keep identical topic names independent.

The application cache holds a public member entry per room and channel.
A join reads the entries for that topic's subscribers. The subscriber list
is authoritative if a cache entry expires or a channel leaves mid-read.
Separate keys avoid rewriting a whole roster when two people join together.

Membership snapshots are local to one WebSocket process. The cluster
relay carries subsequent updates. Neither the relay nor a shared cache
can enumerate all members on another server.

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
