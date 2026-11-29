---
type: overview
title: Decisions
description: How the NATS factory handles connection loss and reconnects
---

# Decisions

<!-- pikku:knowledge-index -->

- [A dead NATS connection is reported, never reopened](a-dead-nats-connection-is-reported-never-reopened.md) — The factory reconnects forever, but once the client gives up (an authorization violation, for example) it only calls the caller's onConnectionLost hook and never rebuilds the connection
- [An app or a host creates NATS](an-app-creates-nats-in-pikku-services.md) — connectNats puts a stage on its own JetStream stream as a restricted user, called by the app in pikkuServices or by the host through @pikku/queue-nats/platform-services; it fails closed without its credentials, and for the host module an absent NATS_URL means no broker

<!-- /pikku:knowledge-index -->
