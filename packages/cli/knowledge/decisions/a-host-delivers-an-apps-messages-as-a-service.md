---
type: decision
title: A host delivers an app's messages as an injected service
description: messageDeliveryService replaces the providers behind the messaging service and the router; a failed delivery never falls back to a provider, and a send around the service is PKU959
tags: cli, core, messaging, platform-services
---

# A host delivers an app's messages as an injected service

A host that wants what an app sends (a Studio, while the app is being built)
returns a `messageDeliveryService` from `createPlatformServices`. It is used in
two places: the generated `pikkuServices` wrapper puts it behind each sender of
the app's `messaging`, and the router delivers through it.

## What it rules out

- A hook inside the providers. They know nothing of a host, and stay what they
  are when one is made anew by a hot reload.
- Falling back to the provider when the service fails. A customer who is written
  to by mistake is worse than a failed send. A routed one is `failed` and never
  `ambiguous`, as the provider was not called.
- Covering a send that does not use `messaging`. `PKU959` reports one on the
  value `wireMessaging` returned.
- Using it under `pikku dev --test`, whose email spy has to record the calls.
