---
'@pikku/cli': patch
'@pikku/skills': patch
---

The db commands (`pikku db migrate`, `generate`, `check`, and the `dbMigrate` stage of `pikku ci`) no longer fail on a fresh copy of a project whose workspace addon has not been built yet. When a wired addon's package is a source directory inside the project and its `.pikku/db/pikku-db-meta.gen.json` does not exist, the CLI writes it from the addon's `db/tables.ts` exactly as the addon's own `pikku all` would (`{}` when it has no tables), then reads it through the same checks as a built addon. An addon installed from a registry or tarball that does not publish the file is still refused.
