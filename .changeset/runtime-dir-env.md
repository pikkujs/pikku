---
'@pikku/cli': patch
---

`PIKKU_RUNTIME_DIR` sets the runtime directory for one run, over `runtimeDir` in `pikku.config.json`, resolved against `rootDir` the same way. A host that keeps a project's data outside its checkout (the content store, `dev-credentials.key`, `virtual-user/signing.key`, the PGlite data and the conventional sqlite `dev.db`) can now point every command there without writing a per-user path into a committed config. The conventional sqlite file is `<runtimeDir>/dev.db`, in the `db` commands and in the generated `pikku-local-services.gen.ts`; with the default runtime directory that is the same `.pikku-runtime/dev.db` as before.
