---
type: decision
title: On Bun, pikku validate lints with bun lint and requires no packages
description: validate runs the linter built into Bun 1.5 against the app's oxlint config, always with --no-script and --flavor=oxlint, and falls back to the app's own oxlint on Node
tags: cli, validate, lint, bun
---

# On Bun, pikku validate lints with bun lint and requires no packages

`bunLinter()` in `packages/cli/src/functions/validate/oxlint-checks.ts` returns `bun lint` when the CLI runs on Bun 1.5 or newer. Bun reads `.oxlintrc.json`, has the type-aware rules built in, and prints the same JSON and `--print-config` as oxlint, so the rules, the finding ids and `pikku enable oxlint` keep their names.

**`--no-script` is required.** Without it `bun lint` runs the app's own `lint` script when there is one. An app could then pass validate with `"lint": "true"`.

**`--flavor=oxlint` is required.** An ESLint config beside the oxlint one must not decide what validate checks.

**`bunfig.toml` can lower a rule.** Its `[lint]` section is applied over the oxlint config. Validate reads the resolved config, so a required rule switched off there is `oxlint-rule-missing`.

**`BUN_BE_BUN` is set for the run.** A compiled program that embeds the CLI is Bun only when that variable says so.

**On Node** the app's own `oxlint` and `oxlint-tsgolint` are still required and run. A global install is never used.

See [Single-file lint rules live in oxlint](single-file-lint-rules-live-in-oxlint.md).
