---
type: decision
title: A host module is refused for the @pikku/core it bundles, not the one it could resolve
description: --platform-services refuses a module only when a bundle of it takes code from a second @pikku/core; a module importing core for types alone is accepted wherever it sits
tags: cli, deploy, dev, platform-services
---

# A host module is refused for the core it bundles, not the core it could resolve

`assertOneUsableCore` (`packages/cli/src/functions/commands/platform-services-option.ts`) refuses a
`--platform-services` module that would put a second `@pikku/core` beside the project's: its registries survive on
`globalThis`, but class identity and `instanceof` do not.

It used to refuse whenever another copy of core merely resolved from the module's folder. Studio's inbox module lives in
Studio's own tree, where Studio's core resolves, and imports core for its types alone. So every project Studio started
with a CLI that takes `--platform-services` (0.12.221 on) stopped at `pikku dev` with "would bundle a second copy of
@pikku/core", and no project could be opened.

The check now bundles the module with esbuild (no output, a metafile only) and refuses only when an input of that bundle
lies in the other copy's folder. A module that does not bundle is still refused, as before.
