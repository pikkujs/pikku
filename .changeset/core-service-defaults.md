---
'@pikku/core': patch
'@pikku/cli': patch
---

Every runtime now hands an app's `pikkuServices` factory a `logger`, `variables`, `secrets` and, when the project has `@pikku/schema-cfworker` or `@pikku/schema-ajv`, a `schema`. The generated wrapper builds any the host did not pass (a console logger, the variables of `process.env`, secrets read from those variables, the schema package's service), so `pikku dev`, `pikku serve`, the Cloudflare, Lambda and Azure entries, Next, the CLI runner and hand-written `start.ts` files all supply them. `existingServices.logger`, `.variables` and `.secrets` are typed non-optional in the factory.

- `pikku dev` and `pikku serve` pass the variables they built the config from.
- The shadowing warning no longer fires for a service that wraps the host's own (`new TypedVariablesService(existingServices.variables)`).
