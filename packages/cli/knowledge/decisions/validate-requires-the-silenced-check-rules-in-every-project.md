---
type: decision
title: pikku validate requires ban-ts-comment, no-explicit-any and no-abusive-eslint-disable in every project, tests included
description: The three ways to switch the type checker or linter off from inside the code are required oxlint rules at error for every project, not strict-only; overrides that lower them are refused for tests too, and options that let the case through are refused
tags: cli, validate, lint, types
---

# pikku validate requires the silenced-check rules in every project

`OXLINT_REQUIRED_RULES` in `packages/cli/src/functions/validate/oxlint-checks.ts` includes `typescript/ban-ts-comment`, `typescript/no-explicit-any` and `unicorn/no-abusive-eslint-disable`. Each is a way to turn a check off from inside the code: `@ts-ignore` / `@ts-nocheck` hide a type error, `any` stops checking a value, and a disable comment naming no rule turns every rule off, the other required rules included. A required rule that a blanket disable can silence is not required, so the three go together.

They were `lint.strict` rules (`no-explicit-any` only at `warn`). They moved to required because the starter template already ships them at error and an agent writing app code reaches for `any` and `@ts-ignore` first.

**Overrides:** treated like the other required rules. An `overrides` entry that lowers one of them, for any files, is `oxlint-rule-missing`. Tests were considered and not exempted: the starter template does not exempt them, a test written against `any` stops failing when the shape it checks changes, and the existing exemption for tests (`no-floating-promises` under `lint.strict`) exists because `describe`/`test` return promises nobody awaits, which has no counterpart here.

**Defeating options:** `DEFEATING_OPTIONS` holds a list per rule, each with a predicate. `ban-ts-comment` is refused with `ts-ignore` or `ts-nocheck` other than `true` (including `"allow-with-description"`) and with `ts-expect-error: false`; the default `ts-expect-error: "allow-with-description"` passes, because an expect-error with a reason fails once the error is gone. `no-explicit-any` is refused with `ignoreRestArgs: true`. Deleting the option always restores a covering default, which is what `pikku enable oxlint` does. The same options inside an `overrides` entry are refused too.

**Plugins:** a config that sets `plugins` replaces oxlint's defaults, and a rule whose plugin is missing is dropped from `--print-config` without a word. So the check reads the plugin from each required rule's prefix and reports the missing plugin by name (`OXLINT_REQUIRED_PLUGINS`), rather than "not enabled".

**Not covered:** a disable comment that names one of these rules (`// oxlint-disable-next-line typescript/no-explicit-any`) is accepted; that is the deliberate, reviewable exemption. Generated output is excluded from the run as before.
