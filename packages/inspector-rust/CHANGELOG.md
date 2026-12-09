# @pikku/inspector-rs

## 0.12.2

### Patch Changes

- ea76001: Audited functions now get their wire services:

  - On a channel, an audited route or lifecycle function builds its own wire services for the call, instead of reusing the ones built once for the connection, so its database writes are recorded. Other routes keep the connection's.
  - A service the factory was handed, such as a singleton, is no longer closed after the call.
  - `audit` set through a spread is now detected.

  Run `pikku all` again to update the generated metadata.

- Updated dependencies [ea76001]
  - @pikku/inspector@0.12.128

## 0.12.1

### Patch Changes

- c85dd4f: Functions with `audit: true` now always run `createWireServices`. A function that read only singleton services was marked `singletonServicesOnly`, so a factory that wraps `kysely` for auditing was skipped and its database writes were not recorded. Run `pikku all` again to update the generated metadata.
- 8dc3d59: New package: the Rust inspector engine (`pikku-inspect-rs`, built on tsrs) with prebuilt binaries for darwin-arm64, linux-x64 and linux-arm64 and a loader, `binaryPath()`. It used to ship inside `@pikku/inspector-go`'s `prebuilt/`.
- 29ebd71: `wireMCPResource` and `wireMCPPrompt` no longer fail the build with PKU463 for a function that is not exported. Its output defaulted to `MCPResourceResponse` or `MCPPromptResponse` without a schema being generated for it.
- Updated dependencies [c85dd4f]
- Updated dependencies [8dc3d59]
- Updated dependencies [55134eb]
- Updated dependencies [29ebd71]
  - @pikku/inspector@0.12.127
