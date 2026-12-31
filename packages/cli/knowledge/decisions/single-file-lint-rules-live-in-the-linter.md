---
type: decision
title: Single-file lint rules live in the linter, the inspector keeps the rules that need pikku's analysis
description: the lint.enforce* code-policy keys are enforced by lint rules pikku validate requires, not by inspector diagnostics, because a syntax-only rule in the inspector is written once per engine and never reaches the editor
tags: cli, validate, lint, inspector
---

# Single-file lint rules live in the linter, the inspector keeps the rules that need pikku's analysis

A rule that needs only one file's syntax (an import, a `process.env` read, an empty block) is a lint rule. `pikku validate` requires it in the app's lint config and runs `bun lint` over the project's source directories. A rule that needs pikku's analysis (which call is a pikku function, wirings, types, other files) stays an inspector diagnostic with a `PKU` code.

`lint.enforceContentService` and `lint.enforceVariablesService` were `PKU412` and `PKU413`; `enforceSupervisor` and `enforceCliCommands` joined them later (see [the four code-policy keys](code-policy-lint-keys-share-two-lint-rules.md)). Each inspector engine needed its own walk for them, the Rust engine never got one, and the findings only appeared in `pikku all`. They are now `LINT_POLICY_RULES` in `lint-checks.ts`: the key sets the level validate requires (`no-restricted-imports` on the `fs` modules plus `typescript/no-require-imports`, and a `no-restricted-properties` entry for `process.env`; it first used `node/no-process-env`), and `'off'` stops requiring them. The codes are retired, not free.

Unlike `LINT_REQUIRED_RULES`, a policy rule may be switched off per file in an `overrides` entry: tests, bootstrap code and scripts legitimately read the disk and the environment. `pikku enable lint` writes the rules with tests and bootstrap files (`start.ts`, `server.ts`, `bin/`, `scripts/`) exempted.

**What this costs:** `bun lint` cannot see an aliased object, which the inspector walk caught (`const { env } = process` and `globalThis.process.env` (and the `global` and `self` forms) are caught by `no-restricted-properties`; see the code-policy decision). A rule that needs them, or anything else built-ins cannot express, is a JS plugin, not a new inspector walk.

**What this rules out:** adding a syntax-only `PKU` diagnostic. If it can be said in an lint config, it goes there.
