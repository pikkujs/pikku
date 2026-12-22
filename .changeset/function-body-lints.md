---
'@pikku/cli': patch
'create-pikku': patch
'@pikku/skills': patch
---

`pikku validate` requires three more rules from the `@pikku/cli/oxlint` plugin: no bare `Error` thrown from a function (`lint.enforceTypedErrors`), no `ForbiddenError` in a function body instead of `permissions` (`lint.enforcePermissionGate`), and no `if (!session) throw` in a `pikkuFunc`, which always has a session (`lint.enforceNoSessionGuard`). Run `pikku enable oxlint` to add them to an existing app, or set a key to `"off"`.
