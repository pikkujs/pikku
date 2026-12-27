---
type: decision
title: Functions get only the publisher
description: The runtime holds the distributor, the host configures the optional cluster relay and addons receive only the event hub publisher.
tags: core, event-hub, security
---

# Functions get only the publisher

`services.eventHub` is a frozen `{ publish }`. The optional host singleton
`clusterRelay` connects the application and room hubs to their peers.
The runtime removes the relay and direct aliases before constructing addon
services and filters invocation services again after merging wire services.
The distributor (`attach`, `detach`, `addSubscription`, `dropSession`)
is held only in package state by the runtime and never appears in services.

The internal method is `addSubscription` so that `subscribe` only ever means the
public function. The internal path (`@pikku/core/internal/event-hub`) is off the
public surface, and the inspector refuses a function that touches the full hub.

**What this rules out:** a function reaching a socket directly, a function
subscribing a channel it did not authorise, and a test that passes only because
the type hides a method that still exists.
