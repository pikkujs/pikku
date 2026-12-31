---
type: decision
title: A message is caught at the provider in dev
description: pikku dev hands sends to the host's createMessageCatcher by an interceptor each provider asks for and by changing other senders in place; a failed catch never falls back to sending
tags: cli, dev, messaging, platform-services
---

# A message is caught at the provider in dev

A host module's `createMessageCatcher(env)` takes what an app sends while it is
being built. `pikku dev` puts it in front of the providers, in two ways:

- `defineMessagingProvider` asks `pikkuState(null, 'messaging', 'intercept')` on
  each call. A hot reload evaluates a provider's file again and `wireMessaging`
  refuses the duplicate name, so the new provider is never registered, and an app
  may hold `send` alone. Neither can be reached by changing the provider.
- Any other registered adapter, and each service on the app's `messaging`, has
  its `send` and `deliver` replaced in place, so references the app holds follow.

## What it rules out

- Falling back to the provider when catching fails. A customer who is written to
  by mistake is worse than a failed send, so the send fails, and a routed one is
  `failed` and never `ambiguous`: nothing left the process.
- Starting with a sender that cannot be changed (a frozen object).
- Catching under `--test`, whose email spy has to record the calls.
- Catching replies in an inbound conversation. They answer whoever just wrote to
  this server and go through the inbound adapter.
- Catching in `pikku serve` or a build. A published app sends.
