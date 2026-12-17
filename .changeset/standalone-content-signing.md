---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/deploy-standalone': patch
'@pikku/bun-server': patch
'@pikku/express': patch
'@pikku/node-http-server': patch
'@pikku/skills': patch
---

Standalone servers using the built-in content store now require a dedicated `PIKKU_CONTENT_SIGNING_KEY` at startup. Generate 32 random bytes once per deployment, encode them as base64 and supply the value through platform secrets or the runtime environment. Upgrade core, CLI and the adapter together and rebuild the artifact. Request fresh upload and private download links after upgrading. Public reads and host-provided content services keep their existing behavior.

`pikku dev`, `pikku serve` and `pikku db seed` no longer make up a signing key. A project that uses built-in content must supply `PIKKU_CONTENT_SIGNING_KEY` as a secret, or the command stops.

Breaking: `LocalContent` now signs and verifies its own URLs. Its third constructor argument is a signing key of at least 32 characters instead of a `JWTService`. Servers take `localContent` instead of `contentSigningJWT`, `createLocalContentRequestHandler` takes `getVerifier` instead of `getJWT`, and `verifySignedContentRequest` is replaced by `LocalContent.verifySignedURL`. Previously issued links stop verifying.
