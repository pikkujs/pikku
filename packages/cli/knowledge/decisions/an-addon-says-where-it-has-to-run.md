---
type: decision
title: An addon says where it has to run, or leaves it open
description: addon.extension is embedded (inside an app, sharing its database), sealed (on its own, never inside an app) or left out, and an addon with parts of an app has to say (PKU923)
tags: [cli, addon, extension, sealed, config]
---

# An addon says where it has to run, or leaves it open

Decided 2026-12-29. It was `extension: true` or nothing, which said what an
addon holds, while a host needs to know where it may run. A harness showed the
difference: it is more than a connection, and still runs on its own.

```decision
chosen: '"extension": "embedded" shares the database of the app it is in.
  "sealed" never runs inside an app. Left out, whoever installs it decides. An
  addon that ships tables, agents, workflows, harnesses or Studio screens and
  does not say is a critical PKU923 that names what it found.'
rules-out:
  - A third word for an addon with a server of its own. That is an app which
    embeds the addon, and others reach it with wireRemoteAddon
  - Making sealed the default, which would stop every app that embeds one
  - Asking makers whether their addon can run sealed
because: Most addons work either way, and whether one can run sealed is
  something the build finds out.
```

- `extensionProblem` in `src/functions/wirings/package/addon-extension.ts` is
  the rule. `pikkuAllAddonDeclarations` runs it, because that step runs for every
  addon and has read `db/tables.ts`.
- `embeddedSealedAddons` stops an app that wires a sealed addon, and
  `pikku addons add` refuses it. An older CLI does neither, so a sealed addon may
  also open nothing in its `exports` an app could import.
- Functions, secrets, variables, `define*` contracts, triggers and webhook
  sources need no word. Nor do the addon's own scenarios, nor the `messaging`
  and `triggerSources` setups of `definePlugin`.
- `package.extension` is in the published `pikku-addon-meta.gen.json` when said.
