---
type: decision
title: The AI scaffold selects one accounting host
description: Embedded AI binds the host database. A remote consumer imports the server contract and delegates accounting.
tags: cli, ai, scaffold, addons
---

# The AI scaffold selects one accounting host

`pikku all` writes the AI binding before remote SDK sync and database
discovery. A project can switch bindings in one generation. An old local
binding left in the source tree would keep attaching the ledger to the
consumer's migrations. A generated ownership marker protects edited files.
Remove stale side-effect imports and metadata when the last endpoint leaves.

Embedded mode registers the AI addon. It borrows the host database through
`createAIServices`. Scopes come from the addon. The generated system roles
name narrow groups of those scopes and grant nothing automatically.
The host supplies authenticated sessions. The default opens no transports.

A remote consumer uses a single scoped server credential. Forwarding it
through an automatically generated public route would delegate its full
authority to callers. Generated remote consumers offer server-side RPC only.
The serving host opts into individual read transports.

The agent's existing alias resolver picks the concrete model before the
runner requests authorization. Prices, grants and subject policies can
change between attempts and belong in the durable host. Embedding them
in generated files would require a rebuild to enforce a policy change.

See [Backend contracts](a-backend-generates-an-exposed-and-a-remote-sdk.md).
