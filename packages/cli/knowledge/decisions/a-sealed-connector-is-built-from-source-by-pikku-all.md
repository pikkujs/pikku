---
type: decision
title: A sealed connector is built from source by pikku all
description: pikku all writes sealed/ beside package.json for every addon that is not embedded, one file with all its code and a manifest of what it does and which servers it needs, or says why it cannot
tags: [cli, addon, sealed, config]
---

# A sealed connector is built from source by pikku all

Decided 2026-12-28. A host may refuse to run published code it has not read. It
can still run it sealed: without a network, and without the key. That takes one
file with everything in it, and a description someone can agree to first.

```decision
chosen: 'For every addon that is not embedded, pikku all writes sealed/program.js
  and sealed/manifest.json, which the package publishes beside its normal build.
  When it cannot, it publishes why in pikku-addon-sealed.gen.json.'
rules-out:
  - Bundling at the registry, which must never run or build what it stores
  - Asking every maker to list servers the connector already declares
because: The maker's own machine is the only place their code may be built, and
  a connector already names its server, its key and its inputs.
```

- `planSealedConnector` in `src/utils/sealed-connector.ts` decides what goes in
  and says every reason a connector cannot be sealed. `serializeSealedEntry`
  writes what runs inside: an ordinary request handler around the addon's own
  bootstrap, `POST /rpc/<action>` with `{ data }`. So a sealed addon behaves as
  it does in an app, and core has nothing that is only for sealing.
- Everything goes out through `fetch`. Whoever runs the program gives it one
  that asks the host, which decides what may go where.
- Its settings are environment variables. `ADDON_KEY` holds what stands for its
  key: the host puts the real one in the header when it sends the request.
- Servers come from variables whose default is an address, from a secret's
  `allowedHosts`, and from `sealed.addresses`. A default nobody can own, such as
  `https://jira.example.com`, becomes a setting for whoever installs it.
- Webhook sources, their functions and their secrets are left out, because
  nothing comes in to a sealed addon. `leavesOut` names them.
- What it uses of an app comes from the inspector. `content` works through
  requests to `https://content.invalid`, which only its host can answer; any
  other service, such as `kysely`, stands in the way.
- An agent works through `rpc.agent.run` and the same runner as in an app, at
  the `OPENAI_BASE_URL` and with the `OPENAI_API_KEY` its host sets, as
  `pikku dev` does. The model it asks for is the name of its `defineModel`. The
  host picks the real one, keeps its key, pays and sets the limit, so `models`
  in the manifest lists the names and an agent that names a provider's model is
  refused. It gets whole answers. Tools, other agents, workflows, memory and
  middleware stand in the way for now.
- Servers its code names without declaring them are shown to its maker, and never
  allowed by themselves.
- It is bundled with the `worker` condition, because a library such as Stripe's
  then uses `fetch`, the only way out there is.
- Of an error only its status gets out, the one it has in an app, never its
  words.
- One key at most, in one header. OAuth is refused for now.
- An action is a read only when its function says `readonly`.
- It is bundled from source, not from `dist`, because the package's own build
  runs after `pikku all`.
