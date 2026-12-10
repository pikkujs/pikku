---
'@pikku/cli': patch
'create-pikku': patch
---

`pikku enable oxlint` and `create-pikku` now exempt `**/artifacts/**` from the code-policy rules, like `**/scripts/**`. The reference importers a website clone keeps under `artifacts/references/<site>/import.ts` are standalone programs that read the app's address from the environment and their content from disk, so they need `process.env` and file access. Projects already created add the entry to the exemption in their `.oxlintrc.json`.
