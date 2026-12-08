---
'@pikku/cli': patch
---

The CLI imports only the inspector engine it picked (`--inspector`, then `PIKKU_INSPECTOR`, then the `inspector` config key, then `rs`) and hands that engine's binary to `@pikku/inspector`. `@pikku/inspector-rs`, the default, is a dependency of the CLI; `@pikku/inspector-go` is now an optional peer, so add it to use `--inspector go`. When the chosen package is missing the CLI stops and names the package to install. `PIKKU_INSPECTOR_GO_BIN` and `PIKKU_INSPECTOR_RS_BIN` still override the binary.
