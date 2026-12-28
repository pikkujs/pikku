# @pikku/inspector-go

The Go inspector engine for Pikku: the `pikku-inspect` binary (built on
typescript-go), prebuilt for darwin-arm64, linux-x64, linux-arm64 and win32-x64
under `prebuilt/<platform>-<arch>/`, and a loader.

```ts
import { binaryPath } from '@pikku/inspector-go'
import { setInspectorBinary } from '@pikku/inspector/native'

setInspectorBinary(binaryPath())
```

This package knows nothing about the Rust engine (`@pikku/inspector-rs`) and
never chooses between them. The protocol, the wrapper around the binary
(`inspect`, `InspectorSession`, the helpers) and the state types live in
`@pikku/inspector` (`@pikku/inspector/native`); the CLI picks the engine (the
default is `rs`; `PIKKU_INSPECTOR=go|rs`, `--inspector`, or `"inspector"` in
`pikku.config.json`) and loads only that package. Point `PIKKU_INSPECTOR_GO_BIN`
at a binary you built to override the packaged one. Lookup: that variable,
`prebuilt/<platform>-<arch>/`, `bin/`, then beside the running executable.

## License

AGPL-3.0-only, see [LICENSE](LICENSE).

**Your project stays yours.** _[Draft wording, not yet reviewed by a lawyer]_ The code, types and files that Pikku's CLI and inspectors generate into your project are not covered by the AGPL. You can license them however you like.
