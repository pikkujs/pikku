---
'@pikku/skills': patch
---

`pikku-review` now asks whether code outside a function (a config loader, a CLI command, a service factory) reads `process.env` where it could take the `variables` service, and whether a default is set once where the config is built rather than repeated as `config.x ?? fallback` at every read.
