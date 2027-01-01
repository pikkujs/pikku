---
type: decision
title: A host module runs on the project's @pikku/core
description: --platform-services bundles a module that reaches another @pikku/core into the project's node_modules/.cache with core left out, so a host can bring add-ons the project does not list; one importing core for types alone runs where it is
tags: cli, deploy, dev, platform-services
---

# A host module runs on the project's core

A host (a Studio) names modules that live in its own tree, where its own `@pikku/core` resolves. Run from there they
would put a second core beside the project's: registries survive on `globalThis`, class identity and `instanceof` do
not. Such a module used to be refused, so a host could only inject a package the project listed or the CLI carried.

`onProjectCore` (`packages/cli/src/functions/commands/platform-services-option.ts`) bundles it with everything it needs
except `@pikku/core`, into `node_modules/.cache/pikku/host-modules/<package>/<hash of the source file>/<file>.mjs` of the project. From there the
core it imports is the project's, in `pikku dev`, `pikku serve` and a build alike.

- A module that already resolves the project's core, or whose bundle imports no core (types alone, as Studio's inbox
  module), is used where it is.
- The module's `peerDependencies` say which core it needs; a project outside that range, older or newer, is refused
  by name.
- A bundled module is one file, moved: it cannot read files beside itself, and two entry files of one package share no
  state.
- A module that does not bundle is refused with the bundler's reason.
- The path keeps the package's name, which a host reads in the build's `platform-services.gen.ts` to know what it runs.

## What it rules out

The CLI depending on a package only so that a host can inject it.
