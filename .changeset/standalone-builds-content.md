---
'@pikku/cli': patch
'@pikku/core': patch
'@pikku/deploy': patch
'@pikku/deploy-standalone': patch
---

A `--provider standalone` build now gives the app a `content` service when the project configures `content`: a `LocalContent` with the upload and asset routes and the size limit the build resolved. Before, the compiled app had no `content`, so its `!!content` permissions answered 403. Files are kept in a `content` directory under `PIKKU_DATA_DIR`, which the artifact now requires at boot, naming it when it is missing. URLs are signed with the app's own `jwt` service: `LocalContent` takes its signer from the constructor, else from `singletonServices.jwt`, and refuses to sign when neither exists. A `--platformServices` module's own `content` replaces the local one. A build for a provider that does not build the content service, with no `--platformServices` module, warns when a function requires `content` that nothing may supply it. `pikku dev` and `pikku serve` share one `createLocalContent` and keep their per-process signing key in the CLI.
