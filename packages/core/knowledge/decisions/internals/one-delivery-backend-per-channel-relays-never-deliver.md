---
type: decision
title: One delivery backend per channel, and relays never deliver
description: A channel is owned by exactly one delivery backend; a relay only forwards between instances and hands inbound events back to the distributor, which delivers locally and never forwards them again.
tags: core, event-hub, relay
---

# One delivery backend per channel, and relays never deliver

A delivery backend sends to the channels of one transport. Registration
fails when two delivery backends claim one transport because each connected
client must receive a single copy.

The host binds one optional `clusterRelay` to the `rooms` and `subscriptions`
namespaces. A broker subscription per node carries both. Each namespace
has one local listener, which keeps the same topic in different hubs
independent. PostgreSQL, Redis and NATS all broadcast to every node.
The sending node ignores its own messages because it already delivered them.

The receiving hub delivers locally without forwarding the message again.
The application hub checks inbound topics against declared subscriptions.
When a publish fails, the hub reports the error through `onError` and
local delivery continues.
