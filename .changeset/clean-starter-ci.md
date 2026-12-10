---
'@pikku/cli': patch
---

A project made from the starter passes `pikku ci -p standalone` again:

- `pikku all` in a root project no longer hangs: the main package's pass waited on its parent's codegen lock.
- A root project's per-backend trees are written to the main package's `.pikku/backends`, where `pikku dev` and `pikku deploy` read them; `deploy plan` stopped with "`.pikku/backends/api` does not exist".
- A frontend that sets no `serve`, deploying through a provider that can only embed frontends (standalone), is embedded in the backend's bundle instead of failing the plan, so the starter's SSR frontend builds into the standalone binary.
