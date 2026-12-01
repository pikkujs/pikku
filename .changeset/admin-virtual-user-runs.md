---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/addon-admin': patch
'@pikku/skills': patch
'@pikku/inspector-go': patch
---

Virtual users can be run from the admin addon, and a run now does what the person came to do.

- `admin:runVirtualUser` and `admin:setVirtualUserSchedule` (scopes `admin:virtualUsers:run` and `admin:virtualUsers:schedule`) start and schedule runs with nothing generated: the declarations and environments are read from meta (`resolveDeclaredVirtualUsers`, `MetaService.getVirtualUserEnvironmentsMeta`). Production stays refused.
- A run's goals are the virtual user's declared `goals` plus any given for that run. Goals are no longer derived from scenarios: `deriveIntents` and `intentsForVirtualUser` are removed.
- Approval-gated functions are offered to a virtual user like any other. `--allow-approval` is removed from `pikku virtual-user run`.
- The model is shown a whole response, up to 20,000 characters, instead of the record's 600-character excerpt.
- Only `expose: true` agents are offered to a virtual user.
- An addon always runs under the app's tracer, so a call into an addon stays in the caller's trace. The generated `pikkuAddonServices` forwards `tracer`.
- A singleton-only function with no audit config still gets an `auditLog`.
- `pikku dev` creates the virtual-user run and schedule stores whenever a database is configured.
- A scenario step's `{ virtualUser: dana }` is read when `dana` was destructured from `virtualUsers` (`const { dana } = virtualUsers`), in both inspectors. It was read as naming nobody, so the scenario recorded no cast.
