---
'@pikku/cli': patch
---

`pikku deploy plan`, `pikku deploy apply` and `pikku ci` take `--providerModules <provider>=<package or path>`, which lays a deploy provider over `deploy.providers` for the run. A host with its own provider no longer has to edit the project's `package.json` and `pikku.config.json` to use it, which `pikku ci -p` could not allow on its clean worktree. Repeat the flag for several providers; `pikku ci` needs `-p` with it.
