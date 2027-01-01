---
type: decision
title: A call from one addon into another is made with the app's services
description: Made with the calling addon's, the addon called was built without the database or its own secrets and kept that, and the app's credentials and remote tokens for it were refused
tags: [addons, packages, rpc, security]
---

# A call from one addon into another is made with the app's services

When a function of an addon calls another addon, the call carries the
application's singleton services, read from the application's package state. A
call from the application's own code carries the services it was made with.

An addon's services are made at its first call and kept. A call from inside an
addon used to carry that addon's services, so an addon that happened to be
called first by another one was built from what that one returns from its own
factory. It could lack the database, and secrets it declared were refused
because the caller had not declared them. The same call worked when the
application had called it before.

The credentials, the remote address and the token the application configured
for the called addon are the application's too, and were looked up in the
caller's services in the same way.

What the called addon may read is still limited to what it declares and is
granted.

The published services are not used for every call: under `pikku dev` and
`pikku serve` the CLI's own are published until the application's factory has
returned, and a call from that factory must not be given those.

**What this rules out:** passing an addon something through the services of the
addon that calls it. It would hold only for whoever came first.
