---
type: decision
title: Webhook messaging wrappers are registered sessionless, and messaging auth is enforced inside the handler call
description: The inspector and runtime register sessionless POST and verification routes for messaging webhooks. Only the handler requires the session configured by the app.
tags: inspector, messaging, webhook, auth, sessionless
---

# Webhook messaging wrappers are registered sessionless, and messaging auth is enforced inside the handler call

**Build time.** The Go and Rust visitors in `visit/group_messaging` record
`messaging__<name>__post` and `messaging__<name>__verify` as sessionless HTTP
handlers. The app’s `auth` flag lives on `state.messaging.meta[name]`.

**Runtime.** In `packages/core/src/wirings/messaging/messaging-runner.ts`,
`wireWebhookMessaging` registers both HTTP routes with `auth: false`. Platforms
can verify a webhook before a user signs in. The adapter verifies signatures
and parses each event. A verification challenge gets its own response.
An ignored event gets an acknowledgement without invoking the handler.

For a parsed message, messaging middleware can establish the sender's session
before `runPikkuFunc` applies `config.auth` and the handler's own permissions.
Requiring a session on the outer HTTP route would reject legitimate platform
requests before the adapter or middleware could run.

The synthetic handler registration that this call goes through, and how it inherits the wired function's metadata, is described in [Messaging handlers run through the function runner gate](../../../core/knowledge/decisions/security/messaging-handlers-run-through-the-function-runner-gate.md).
