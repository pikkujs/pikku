---
'@pikku/cli': patch
---

`PIKKU_RUNTIME_DIR` sets the runtime directory for one run, over `runtimeDir` in `pikku.config.json`, resolved against `rootDir` the same way. A host that keeps a project's data outside its checkout (the content store, `dev-credentials.key`, `virtual-user/signing.key`) can now point every command there without writing a per-user path into a committed config.
