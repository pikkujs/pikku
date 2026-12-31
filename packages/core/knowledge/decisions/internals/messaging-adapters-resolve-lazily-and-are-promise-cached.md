---
type: decision
title: Messaging adapters resolve lazily and are promise-cached
description: wireMessaging accepts an adapter factory because real adapters need boot-time secrets, which forces the webhook GET route to be registered unconditionally
tags: messaging
---

# Messaging adapters resolve lazily and are promise-cached

`wireMessaging` runs at module load, before secrets and services exist. Real
platform adapters (WhatsApp Cloud API, Slack, …) need both, so
`InboundMessagingWiring.adapter` accepts a `MessagingAdapterFactory` as well as an instance.
`resolveMessagingAdapter` in
`packages/core/src/wirings/messaging/messaging-runner.ts` invokes the factory on the
first inbound request (webhook/websocket) or on messaging start (listener). The
`resolvedAdapters` WeakMap caches the _promise_, not the resolved adapter, so
concurrent first requests share one construction instead of racing to build two
adapters — which for a stateful adapter would mean two platform connections.

The lazy resolution has one visible consequence in `wireWebhookMessaging`: a
factory cannot be probed for `verifyWebhook` at wiring time, because it has not
run yet. The GET verification route is therefore registered unconditionally
whenever the adapter is a function, and only conditionally
(`adapter.verifyWebhook`) when it is a concrete instance. The GET handler throws
`NotFoundError` at request time if the resolved adapter turns out not to support
verification.

**What this rules out:** calling the factory eagerly inside `wireMessaging` to
"simplify" route registration, caching the resolved adapter instead of the
promise, and narrowing the GET route registration to `adapter.verifyWebhook` for
all adapters — the last silently drops webhook verification for every
factory-based messaging.
