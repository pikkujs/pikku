---
'@pikku/cli': patch
'create-pikku': patch
---

Lint is `bun lint`, configured in the `[lint]` section of `bunfig.toml`; oxlint and its Node fallback are gone. Run `pikku enable lint` and delete `.oxlintrc.json`, ESLint configs and the `oxlint` dependencies, which would otherwise override `bunfig.toml`. Renamed with no alias: `enable oxlint` → `enable lint`, `@pikku/cli/oxlint` → `@pikku/cli/lint`, `oxlint-*` finding ids → `lint-*`.
