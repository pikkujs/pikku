# @pikku/inspector-rs

## 0.12.1

### Patch Changes

- 8dc3d59: New package: the Rust inspector engine (`pikku-inspect-rs`, built on tsrs) with prebuilt binaries for darwin-arm64, linux-x64 and linux-arm64 and a loader, `binaryPath()`. It used to ship inside `@pikku/inspector-go`'s `prebuilt/`.
- 29ebd71: `wireMCPResource` and `wireMCPPrompt` no longer fail the build with PKU463 for a function that is not exported. Its output defaulted to `MCPResourceResponse` or `MCPPromptResponse` without a schema being generated for it.
- Updated dependencies [8dc3d59]
- Updated dependencies [55134eb]
- Updated dependencies [29ebd71]
  - @pikku/inspector@0.12.127
