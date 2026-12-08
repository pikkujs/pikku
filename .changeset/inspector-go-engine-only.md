---
'@pikku/inspector-go': minor
---

`@pikku/inspector-go` is now the Go engine only: the `pikku-inspect` binaries and a loader. `binaryPath()` says where this platform's binary is (`PIKKU_INSPECTOR_GO_BIN`, `prebuilt/`, `bin/`, beside the executable). The wrapper (`inspect`, `InspectorSession`, the helpers, the protocol) moved to `@pikku/inspector/native`, and the Rust engine ships in `@pikku/inspector-rs` instead of under this package's `prebuilt/`. `setInspectorEngine`, `findInspectorBinary` and the other engine-selection exports are gone: choosing an engine is the CLI's job.
