---
'create-pikku': patch
---

The default scaffold always downloads the latest `main` of `pikkujs/starter-template`, not a pinned commit. The pin had fallen four commits behind and still wrote `clientFiles.fetchFile`, `websocketFile` and the other keys the CLI now refuses, with `@pikku/cli` 0.12.206, so a new project failed every `pikku` command from the current CLI.
