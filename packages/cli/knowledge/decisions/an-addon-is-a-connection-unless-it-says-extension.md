---
type: decision
title: An addon is a connection unless it says it is an extension
description: An addon that ships tables, agents, workflows, harnesses or Studio screens fails the build (PKU923) unless its config has addon.extension true
tags: [cli, addon, extension, config]
---

# An addon is a connection unless it says it is an extension

Decided 2026-12-25. Nearly every addon only passes calls to an outside service.
Someone adding one should be able to tell those apart from an addon that puts
its own tables, agents or screens in their app.

```decision
chosen: '"addon": { "extension": true } in pikku.config.json, off by default. An
  addon that ships tables, agents, workflows, harnesses or Studio screens
  without it is a critical PKU923 that names what it found.'
rules-out:
  - Working the type out from the contents and never asking the author
  - A type field that every addon has to fill in
because: Most addons are connections, so silence means connection, and the
  build proves the claim instead of trusting it.
```

- `undeclaredExtension` in `src/functions/wirings/package/addon-extension.ts` is
  the rule. `pikkuAllAddonDeclarations` runs it, because that step runs for every
  addon and has read `db/tables.ts`.
- Functions, secrets, variables, `define*` contracts, triggers and webhook
  sources need no flag. Nor do the addon's own scenarios, which the inspector
  lists among its workflows with `scenario: true`. Nor do the `messaging` and `triggerSources` setups of
  `definePlugin`: they say how to connect a service.
- The flag may be set on an addon with functions only. The build cannot tell that
  a function works inside the app and calls nobody, so its author says so.
- The flag allows nothing else: an extension still may not wire (PKU920).
- `package.extension` is in the published `pikku-addon-meta.gen.json` when true.
  A reader takes its absence as a connection.
