---
name: pikku-services
description: >-
  Pikku service layer: pikkuServices/pikkuWireServices DI, pikkuServerLifecycle, defineSecret, defineVariable, defineCredential, env vars, audit sink, logging. Choosing a service backend is pikku-service-backends.
installGroups: [core]
---

# Pikku Services

For how to call it, run this once: `pikku doc setup secrets variables pikkuServices pikkuWireServices pikkuServerLifecycle defineSecret defineVariable defineCredential`.
This skill is the part the compiler cannot tell you: where a
value is allowed to be read, and what a service's lifetime commits you to.

## Two lifetimes, and that is the whole model

**Singleton services** (`pikkuServices`) are built once at startup and live for
the process. **Wire services** (`pikkuWireServices`) are built fresh per HTTP
request, queue job, channel message or CLI command, and receive the wire.

Everything else follows from that split: a database pool is a singleton, a
request-scoped logger or audit buffer is a wire service, and startup work that
needs the singletons goes in `pikkuServerLifecycle` rather than in a module's
top level.

## Where to construct services

**Required for tree shaking.** Define each service as a class under `src/services/`. Construct it in the owning `services.ts` inside the generated `requiredSingletonServices.<name>` or `requiredWireServices.<name>` branch. Check the package’s imports map. With `#pikku/*.js` mapped to `./.pikku/*.ts`, use `#pikku/pikku-services.gen.js` in apps and `#pikku/addon/pikku-services.gen.js` in addons. If the addon already maps that alias into `./.pikku/addon/*.ts`, use `#pikku/pikku-services.gen.js`. Put heavy imports and credential reads inside that branch. Platform factories use the supplied `requiredServices` list for the consuming unit. Check both the enabled and unused paths.

Trace consumers before choosing the guard. If `api` needs `database`, construct the database when `requiredSingletonServices.database || requiredSingletonServices.api`. A function that only asks for `api` can leave the database flag false. Lifecycle hooks alone do not mark a service as required. For a service every unit needs at startup, add its name to `forceRequiredServices` in `pikku.config.json`. This affects the generated manifest only. Dev and serve build the platform factory’s `requiredServices` list separately. Destructure platform dependencies from `existingServices` in the `pikkuServices` factory so inspection includes them in that list. For unit-specific hooks, use the same condition for the hook and its dependencies.

Follow the host's existing `services.ts`. Build the application's services in `pikkuServices` and the addon's private services in `pikkuAddonServices`. When several hosts need the same service at startup, share its factory in the owning services module and call it from each host's service composition. Reserve `lib/` for pure functions that compute a result from their arguments. Put shared interfaces in `types/`, schemas in `schemas/` or next to their declarations, and all Pikku functions including `pikkuAtomicFunc` in `functions/`. Use the host’s database service and conventions, including injected Kysely where available.

Trace each dependency to its owner. Reuse an injected cache, secrets service, logger or scheduler. A host-specific connection belongs in platform services. Only the owner closes it. Pikku runs the scheduler in dev, serve and the generated standalone binary. Declare jobs with `wireScheduler`.

Use `pikkuPlatformServices` for host infrastructure. If a linked addon needs the host's vault or storage, supply its platform module after the host's through repeated `--platform-services` flags in dev and serve, and `--platformServices` in standalone builds. Keep wire files declarative. Put stateful service implementations in named classes under `src/services/` and let the factory inject their dependencies.

## Services the runtime injects

`pikku dev` and `pikku serve` build a set of singletons before your
`createSingletonServices` runs and hand them in as `existingServices` — among
them `content`, a `LocalContent` storing files under `.pikku-runtime/content`
and serving them from `/upload` and `/assets`. **You never construct these in
`services.ts`, and their absence from that file is not evidence they are off.**
The optional `content` block in `pikku.config.json` only overrides that
service's paths and size limit; omitting it does not disable it.

## Cache

`defineCache({ prefix, schema, ttl })` (from `#pikku/caches`) declares a
typed cache; it is a no-op the build reads. `ttl` is a duration or whole
seconds, at least 60. `pikku` generates `TypedCacheService`
(`.pikku/caches/pikku-caches.gen.ts`); construct it in `createSingletonServices`
over the host's backend, `new TypedCacheService(existingServices.cache)`,
and declare `cache: TypedCacheService` in `SingletonServices`. Functions
destructure `{ cache }` and call `cache.get('prefix', key)`,
`cache.set('prefix', key, value)` and `cache.del('prefix', key)`. The backend
(`InMemoryCacheService`, `RedisCacheService`, `CloudflareKVCacheService`,
`KyselyCacheService`) is the host's: `pikku dev` passes one, a deployed build
gets one from a platform services module. Building it in `pikkuServices`, a
`?? new InMemoryCacheService()` fallback included, is PKU726 (see
`pikku-service-backends`). Every entry expires. Tracing the injected service records
`cache.get`, `cache.set` and `cache.del` automatically. Check
`pikku.cache.hit` after validation to count hits and misses. Keys and values
stay private. See `docs/cache.md`.

## Graph relationships

Export a `defineGraph` declaration from `@pikku/core/graph` in a dedicated
module. Regenerate with `pikku`. A declaration named `catalog` is available
as `graph.catalog` in functions. Use `graph.catalog.scope(shopId)` with a
scope resolved from the caller's authorized context. A scope separates edges and does not check permissions. The host can
supply a provider. Otherwise a local project with an open SQLite or PostgreSQL
database uses `KyselyGraphService`. Run `pikku db generate` and `pikku db migrate`
to install `pikku_graph_edges` before boot. With no open database, edges live
in memory until the process exits. See `pikku doc defineGraph` and `docs/graph.md`.

Add `temporal: true` to keep history. Write with
`connect(from, to, { at })` / `disconnect(..., { at })` and read with
`at(validAt, { knownAt }).has/outgoing/incoming`, all in epoch milliseconds. The
plain reads mean in effect now. A provider without `graph.temporal` refuses to
bind it, and `pikku db generate` adds `pikku_graph_history`. History starts
empty, is not removed by `disconnect`, and never grants access: check present-day
permission first. See the History section of `docs/graph.md`. A temporal graph
also has `graph.<name>.anonymise(scope, node)` for people, which swaps the ID for
a random one and keeps the history, and `graph.<name>.erase(scope, node)` for
test data, bad imports and mistakes, which deletes every record of the node.
`disconnect` is for a link that was real and ended. Neither can be undone. Stop
writes for the node first, or a simultaneous one can leave a record under the old
ID. Each call covers one graph, scope and node type. The pattern of links stays
after `anonymise` and can still point to someone. Links from before the graph
became temporal stay in `pikku_graph_edges`: `disconnect` them through the
definition without `temporal`. The app deletes its own record of the person.

## Time series

Export a `defineTimeSeries` declaration from `@pikku/core/time-series` in a
dedicated module and regenerate with `pikku`. A definition named `health` is
`timeSeries.health` in functions. Bind a scope from the caller's authorised
context with `timeSeries.health.scope(userId)`, or `.reader(userId)` for code
that must not write. Give `record` a stable `id` when a call can be retried.
The host can supply a provider. Otherwise a local project uses
`KyselyTimeSeriesService` when a database is open (`pikku db generate`, then
`pikku db migrate`) and memory when none is. Addons use it the same way. See
`pikku doc defineTimeSeries` and `docs/time-series.md`.

## Named service selection

Use literal provider reads such as `graph.catalog`, `timeSeries.health` and
`messaging.alerts`.
Keep exported outbound `wireMessaging` registrations in separate modules
so the CLI can omit unused providers. Check `requiredNamedServices` in
`pikku-services.gen.ts` alongside `requiredSingletonServices`. On PKU958,
pass the selected provider to the helper. For intentional runtime dispatch
declare `dynamicServices: ['messaging']` on that function. Only that registry
is widened, and only in deployments containing the function.

## Atomic functions

For a conditional update shared across replicas, export a `pikkuAtomicFunc`
from `@pikku/core/services`. Use a flat destructured input, awaited store reads,
guard returns before writes, and a final return. The inspector compiles only
bounded operations. Keep external calls outside the body. Run `pikku all`,
then call `atomicStore.run(operation, input)` on the host's injected service.
See `docs/atomic-functions.md` for the supported subset and deployment limits.

## Pick the reference

| You are…                                                                     | Read                                                         |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Writing or wiring `services.ts` / `lifecycle.ts`, or adding a custom service | `references/services.md`                                     |
| Reading config — secrets, env vars, or a per-user API credential             | `references/config.md`                                       |
| Recording audit events, or choosing a sink                                   | `references/audit.md` and `references/audit-wire-service.md` |
| Setting up structured logging                                                | `references/pino.md`                                         |
| Choosing what sits behind a core service                                     | `pikku-service-backends`                                     |
| Sending outgoing webhooks to a customer's endpoint                           | `pikku-webhook`                                              |

## Where a value may be read

- **Never use `process.env` inside a Pikku function.** Use `services.variables.get()` for non-sensitive values. Read secrets in a service factory and inject the configured client into the function. A URL that can carry credentials belongs in `defineSecret` even if a local example has no password. Non-sensitive settings such as a cache prefix belong in `defineVariable`. A schema alone declares neither.
- **Never `fs`, `child_process` or `process.argv` in app code either.**
  `pikku validate` reports each of them through the app's lint rules, so a
  function that needs one has the wrong shape:

  | Instead of                                                                                                 | Use                                                                    | `lint` key                |
  | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------- |
  | `fs`, `node:fs`, `fs/promises`, `fs-extra`                                                                 | the `content` service (keyed, project-scoped, signed reads and writes) | `enforceContentService`   |
  | `process.env` (also `{ ...process.env }`, `const { env } = process`, `globalThis`/`global`/`self`.process) | `variables` for values, `secrets` for secrets                          | `enforceVariablesService` |
  | `child_process`, `execa`, `cross-spawn`, `shelljs`, `Bun.spawn`, `Bun.$`                                   | the Supervisor, which owns the process and its output                  | `enforceSupervisor`       |
  | `process.argv`, `Bun.argv`, `Deno.args`, `commander`, `yargs`, `minimist`, `parseArgs`                     | a `pikku` CLI command, which receives typed input                      | `enforceCliCommands`      |

  Existing `**/start.ts`, `**/server.ts`, `**/bin/**`, `**/scripts/**`, `**/artifacts/**` and tests are already
  exempt by the `overrides` entry `pikku enable lint` writes. One line
  elsewhere takes a plain comment, `// eslint-disable-next-line
no-restricted-properties -- why`. These rules apply to apps and addons, not library packages. A whole
  project that is a library or tool (a CLI, a harness that edits a checkout) sets the key to `"off"` in `pikku.config.json`.
  Do not exempt a services directory: the factory is where a service gets its
  value, and it reads `variables` like everything else.

- **No `any`, `@ts-ignore`, `@ts-nocheck` or rule-less disable comment.**
  `pikku validate` requires `typescript/no-explicit-any`,
  `typescript/ban-ts-comment` and `unicorn/no-abusive-eslint-disable` at
  `error` in every project, tests included. Use the real type, a generic or
  `unknown` narrowed where it is read (`catch (e)`, not `catch (e: any)`), never
  `as never` or `as unknown as T`. A line that genuinely cannot type-check takes
  `// @ts-expect-error -- reason`; a lint exemption names its rule.

- **No `await` in a loop in app code (strict mode).** With `lint.strict` on
  (`pikku enable lint --strict`) `no-await-in-loop` warns. Use
  `mapConcurrent(items, fn, { concurrency })` from `@pikku/core/utils`
  (results in input order, `concurrency: 1` is sequential, first rejection
  stops new work, optional `signal`), or keep the loop with
  `// eslint-disable-next-line no-await-in-loop -- reason`. Inside a
  `pikkuWorkflowFunc` do the opposite: `for...of` with `workflow.do` is the
  durable sequential fanout (`*.workflow.ts` is exempt), and `mapConcurrent`
  must not be used there. See `references/config.md` for the whole preset.

- **`secrets` never reaches a function.** `WiredServices` is wrapped in
  `SecretlessServices<…>`, so it is stripped at the type level rather than merely
  omitted by convention. Read a secret in a service factory or middleware and
  hand the resulting service the value.

## What NOT to do

- **Do not guard a service's existence in a function body.** `if (!db) throw …`
  is dead code. Optionality lives only in the `SingletonServices` declaration and
  means "may not be created" — a service is optional precisely because nothing
  destructures it. The inspector records every service destructured by a wired
  `func`, `permissions` or `middleware` and marks it required, so inside the
  function it is a non-optional value. A genuinely conditional integration is a
  configuration concern: branch in `services.ts` or fail fast at startup.
- **Do not take `services` as a named parameter and cast in the body.** The
  inspector reads the destructuring pattern to build the manifest; a cast makes
  the service invisible to it, so tree-shaking drops what the function needs.
- **Do not cast a service factory.** `pikkuServices(...) as X` (or `as unknown
as`, `!`, `<X>`) hides the call from the inspector,
  so the factory would not be registered; the build fails with `PKU564`
  instead. Export the direct `pikkuServices(...)` / `pikkuWireServices(...)` /
  `pikkuConfig(...)` call and fix the type mismatch the cast was hiding.
  `satisfies` and parentheses are fine: the inspector reads through them.
- **Do not hand-roll an audit table.** `auditLog.write()` on an `audit: true`
  function enriches the event with the function id, wire type, trace id and user
  identity; an `insertInto('audit_log')` of your own gets none of that, and a
  write inside a transaction that later rolls back records nothing.
- **Do not reach for `node:os` (`tmpdir()`, `homedir()`) or hand-roll `mkdtemp`
  to get a scratch file.** `node:os` is missing from some runtimes, so one import fails the whole worker at upload, even if the code path
  never runs there. `TemporaryFileService` (`@pikku/core/services/temporary-file-service`)
  is a **wire service**, not a singleton: build it in `pikkuWireServices` with
  `new TemporaryFileService(singletonServices.logger, tempDir).createInstance()`
  and return the `TemporaryFileInstance`, so each invocation owns its own files.
  Use `writeFile(key, stream)`, `getTempFileAbsolutePath(key)` when a subprocess
  needs a path, and `cleanup()` in a `finally`. Do not construct it in
  `pikkuServices` and close over it in a singleton — pass the instance in per call.
- **Do not log an unrevealed secret.** Every logger argument is `Safe<>`-guarded,
  so a `SecretValue` nested anywhere in the call collapses it to `never` and it
  stops compiling. That is deliberate — it would have printed `[secret]` anyway.
