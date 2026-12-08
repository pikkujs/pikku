---
'@pikku/cli': patch
'@pikku/deploy': patch
'@pikku/deploy-standalone': patch
---

A `--provider standalone` build now gives the app a `content` service when the project configures `content`: a `LocalContent` with the upload and asset routes and the size limit the build resolved. Before, the compiled app had no `content`, so its `!!content` permissions answered 403. Files are kept in a `content` directory under `PIKKU_DATA_DIR`, which the artifact now requires at boot, naming it when it is missing. URLs are not signed yet in this build: a stand-in only encodes the claims, so the handler's expiry and path checks run but anyone can mint a signature, and the artifact warns at boot (TODO: a declared signing key). A `--platformServices` module's own `content` replaces the local one. A build for a provider that does not build the content service, with no `--platformServices` module, warns when a function requires `content` that nothing may supply it. `pikku dev` and `pikku serve` share one `createLocalContent` and keep their per-process signing key in the CLI.
