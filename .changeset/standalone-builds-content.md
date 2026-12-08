---
'@pikku/cli': patch
'@pikku/core': patch
'@pikku/deploy': patch
'@pikku/deploy-standalone': patch
---

A `--provider standalone` build now wires the `content` service the way `pikku dev` and `pikku serve` do: a `LocalContent`, its upload and asset routes, and a signing key, whenever the project configures `content`. Before, the compiled app had no `content`, so its `!!content` permissions answered 403. Files are kept in a `content` directory under `PIKKU_DATA_DIR`, or beside the SQLite file when only `PIKKU_DATABASE_FILE` is set. With neither, the app still boots and logs that content is unavailable. A `--platformServices` module that supplies `content` is used instead of a local one. A build for a provider that does not build the content service, with no `--platformServices` module, now warns, when a function requires `content`, that nothing may supply it. `createEphemeralContentSigningJWT` moves to `@pikku/core/services/local-content`.
