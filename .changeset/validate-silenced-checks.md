---
'@pikku/cli': patch
'create-pikku': patch
'@pikku/skills': patch
---

`pikku validate` now requires three more oxlint rules at `error` in every project, not only with `lint.strict`: `typescript/ban-ts-comment` (no `@ts-ignore` / `@ts-nocheck`, and `@ts-expect-error` only with a reason), `typescript/no-explicit-any`, and `unicorn/no-abusive-eslint-disable` (no `eslint-disable` / `oxlint-disable` comment that names no rule). A config without them reports `oxlint-rule-missing`, as does one that keeps a rule on with an option that lets the case through (`ts-ignore`/`ts-nocheck` other than `true`, `ts-expect-error: false`, `ignoreRestArgs: true`), an `overrides` entry that lowers one for any files (tests included), or a `plugins` list without `unicorn` (setting `plugins` replaces oxlint's defaults, and the rule silently drops out). Each use in the source is reported as `oxlint-typescript-ban-ts-comment`, `oxlint-typescript-no-explicit-any` or `oxlint-unicorn-no-abusive-eslint-disable`; generated output stays excluded. `pikku enable oxlint` and `create-pikku` write the rules and the plugin and remove the defeating options. The strict preset's `typescript/no-explicit-any` moves from `warn` to `error`. Existing apps: run `pikku enable oxlint`, then fix what `pikku validate` lists.
