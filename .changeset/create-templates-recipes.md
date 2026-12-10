---
'create-pikku': patch
---

`create-pikku` offers templates (full apps: `starter`, `online-shop`, `nextjs-full`) and recipes (the parts needed to run Pikku in one place) as separate choices, with a new `--recipe` flag; `--template` still accepts a recipe name, and `starter-template` and `cloud` still mean the starter. `--template online-shop` downloads `pikkujs/template-online-shop` and removes what exists only for the website — `@snippet` marker lines, `*.example.*` files, `client-examples.ts`, `pikku.example.config.json` and website-only `package.json` scripts — refusing to create the project if kept code imports a removed file. A template can declare these rules in a `template.json`.
