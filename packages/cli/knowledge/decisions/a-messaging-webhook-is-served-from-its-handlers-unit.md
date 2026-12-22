---
type: decision
title: A messaging webhook is served from its handler's unit, and WebSockets and listeners need a standalone deployment
description: The deploy analyzer folds a messaging webhook's POST/GET wrappers into the unit of the function the handler runs and lists it in manifest.messaging; unservedMessaging reports WebSocket and listener registrations that need a standalone process
tags: cli, deploy, messaging
---

# A messaging webhook is served from its handler's unit, and WebSockets and listeners need a standalone deployment

The inspector projects a messaging webhook's `messaging__<name>__post` and
`__verify` wrappers into `http.meta`, so before #1906 the analyzer made each
wrapper a unit of its own: no handler, none of its services, and no messaging in
the manifest. Step 4b of `analyzeDeployment` now puts the wrappers in
`unitFor(handler)`, with the handler's services and target, and records a
`MessagingDefinition` in `manifest.messaging`.

A messaging WebSocket rides a channel the provider would have to host and a
listener opens its connection from a long-lived process; neither has a route a
unit can serve. `unservedMessaging` names them and the build fails, the way
`unroutedHttpWirings` does for HTTP routes. Single-unit (standalone) builds skip
the check, since they run the whole app.

The inspector filter keeps a registration by its handler id or its name, so a unit's
`--names` (its function ids) is enough to keep the wiring it serves and drop
the others.

**What this rules out:** silently deploying a messaging route that 404s, and a
`messaging` unit role every provider would have to learn.
