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

The local EventHub uses the same subscription index and delivery backend as
ordinary topics. It keeps memberships in a separate instance of the index
so a broad topic pattern cannot expose membership to an application publish
or a relay. A relay forwards events. It cannot answer who already joined on
a different process. This API assumes one process.

A suspended channel owns its memberships until its existing heartbeat
deadline. The SDK asks to join again when the socket reopens. Each join
checks permissions and scopes again and sends a fresh snapshot. Old expiry
callbacks match the original handler, so they cannot remove a new owner of
the same channel ID. The channel store holds no roster or profile data.

See [channel resumption](a-channel-resumes-with-a-single-use-key.md) and
[subscription authorization](subscribing-is-a-function.md).
