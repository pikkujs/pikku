---
'@pikku/cli': patch
'@pikku/core': patch
'@pikku/deploy': patch
'@pikku/deploy-standalone': patch
---

A `--provider standalone` build now wires the `content` service the way `pikku dev` and `pikku serve` do: a `LocalContent`, its upload and asset routes, and a signing key, whenever the project configures `content`. Before, the compiled app had no `content`, so its `!!content` permissions answered 403. Files are kept in a `content` directory under `PIKKU_DATA_DIR`, beside the SQLite file. A build for a provider that does not build the content service, with no `--platformServices` module, now warns that nothing supplies it. `createEphemeralContentSigningJWT` moves to `@pikku/core/services/local-content`.
