---
type: decision
title: Pikku lints with bun lint and bunfig.toml only
description: there is one linter, one config and one command; a config or dependency that would override bunfig.toml is an error rather than a second path
tags: cli, validate, lint, bun
---

# Pikku lints with bun lint and bunfig.toml only

The linter is `bun lint`, run by the Bun running the CLI, or the `bun` on PATH. The config is the `[lint]` section of `bunfig.toml`. There is no fallback to another linter and no second config format: tooling assumes Bun, and Node is supported for the runtime only.

**A second config is refused, not merged.** While an `.oxlintrc.json`, an `oxlint.config.ts`, an ESLint config or an `oxlint` dependency exists, `bun lint` follows it and ignores the rules in `bunfig.toml`. That would drop rules silently, so setup reports `lint-config-overridden`.

**`--no-script` is required.** Without it `bun lint` runs the app's own `lint` script when there is one. An app could then pass with `"lint": "true"`.

**The resolved levels come from `--print-config`.** Bun prints them in ESLint's shape, under `@typescript-eslint/` and `n/` names, keeping the rule a TypeScript one extends beside it. `canonicalRules` maps them back and takes the stricter. `overrides` and `typeAware` are not in that output and are read from `bunfig.toml`.

**Bun turns on more rules than oxlint did.** The written config switches off `typescript/require-await`, because a Pikku function is `async` by contract.

See [Single-file lint rules live in the linter](single-file-lint-rules-live-in-the-linter.md).
