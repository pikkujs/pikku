---
'@pikku/cli': patch
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
'create-pikku': patch
---

A new project works on its first run, against the database it is given.

- `pikku all` no longer stops with `PKU465` over files a generator has yet to write: Paraglide's `paraglide/` output, and a type passed on from a generated file.
- With `scaffold.admin` on, the first `pikku all` of a project includes the admin addon's scopes. They used to arrive with the second.
- `pikku db`, `pikku scopes`, `pikku roles` and `scenarios.reset` work on the database `DATABASE_URL` names, as `pikku dev` and `pikku serve` do. `pikku db reset`, `pikku db seed`, `pikku scopes` and `pikku roles` refuse one on another machine unless `createConfig` names it too. `pikku db migrate --localOnly` keeps to `createConfig`.
- An addon wired to MCP without its `pikku-functions-meta-verbose.gen.json` gets a warning. Its tools have no descriptions.
- New projects pin bun 1.5.0.
