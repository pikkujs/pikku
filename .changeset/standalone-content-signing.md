---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/deploy-standalone': patch
'@pikku/skills': patch
---

Standalone servers using the built-in content store now require a dedicated `PIKKU_CONTENT_SIGNING_KEY` at startup. Generate 32 random bytes once per deployment, encode them as base64 and supply the value through platform secrets or the runtime environment. Upgrade core, CLI and the adapter together and rebuild the artifact. Request fresh upload and private download links after upgrading. Public reads, host-provided content services and the per-process keys in `pikku dev` and `pikku serve` keep their existing behavior.
