---
'@pikku/cli': patch
'@pikku/skills': patch
---

On Bun 1.5 or newer, `pikku validate` lints with `bun lint`, so an app no longer has to install `oxlint` and `oxlint-tsgolint`. It reads the same `.oxlintrc.json` and reports the same finding ids. `pikku enable oxlint` writes `bun lint --type-aware` as the lint script there and installs nothing. On Node both packages are still required.
