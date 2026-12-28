---
type: decision
title: A sealed connector is built from source by pikku all
description: With addon.sealed, pikku all also writes sealed/ beside package.json, one file with all of a connector's code and a manifest of what it does and which servers it needs
tags: [cli, addon, sealed, config]
---

# A sealed connector is built from source by pikku all

Decided 2026-12-28. A host may refuse to run published code it has not read. It
can still run it sealed: without a network, and without the key. That takes one
file with everything in it, and a description someone can agree to first.

```decision
chosen: '"addon": { "sealed": true } makes pikku all write sealed/program.js and
  sealed/manifest.json, which the package publishes beside its normal build.'
rules-out:
  - Bundling at the registry, which must never run or build what it stores
  - Asking every maker to list servers the connector already declares
because: The maker's own machine is the only place their code may be built, and
  a connector already names its server, its key and its inputs.
```

- `planSealedConnector` in `src/utils/sealed-connector.ts` decides what goes in
  and says every reason a connector cannot be sealed. `@pikku/core/sealed` is
  what runs inside: its `fetch` hands each request to the host.
- Servers come from variables whose default is an address, from a secret's
  `allowedHosts`, and from `sealed.addresses`. A default nobody can own, such as
  `https://jira.example.com`, becomes a setting for whoever installs it.
- Connections only. Webhook sources, their functions and their secrets are left
  out, because nothing comes in to a sealed connector.
- One key at most, in one header. OAuth is refused for now.
- An action is a read only when its function says `readonly`.
- It is bundled from source, not from `dist`, because the package's own build
  runs after `pikku all`.
