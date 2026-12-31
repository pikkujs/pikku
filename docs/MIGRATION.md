# Upgrading to Pikku 0.13

This guide is for apps on an early 0.12.x release (from `@pikku/core` 0.12.0, February 2026, up to around 0.12.60) that are moving to 0.13.

Until 0.13, breaking changes shipped as patch releases. Each package CHANGELOG records them one at a time. This page collects them in one place and groups them by package. Each entry says what changed, why, what to write instead, and how to find the code it affects.

Version numbers in brackets are the release of the named package that shipped the change, for example "(core 0.12.142)". The full reasoning for each change is in that package's `CHANGELOG.md` under the commit hash given.

## Contents

- [Licence change: CLI and inspectors are AGPL-3.0-only](#licence-change-cli-and-inspectors-are-agpl-30-only)
- [0.13.0 changes](#0130-changes)
- [How to upgrade](#how-to-upgrade)
- [`@pikku/core`](#pikkucore)
- [`@pikku/cli` and `pikku.config.json`](#pikkucli-and-pikkuconfigjson)
- [Runtimes](#runtimes)
- [Services](#services)
- [`@pikku/better-auth`](#pikkubetter-auth)
- [Frontend and removed packages](#frontend-and-removed-packages)
- [Database changes](#database-changes)

## Licence change: CLI and inspectors are AGPL-3.0-only

`@pikku/cli`, `@pikku/inspector` and `@pikku/inspector-go` (and the unpublished Rust inspector) move from the Business Source License 1.1 to **AGPL-3.0-only**. The packages that depend on or import them move from MIT to **AGPL-3.0-only** as well: `@pikku/code-edit`, and the unpublished `@pikku/addon-changes-cli` and `@pikku/addon-cloud-cli`. Every other package (`@pikku/core`, the runtimes, services, clients, the other addons and skills) stays **MIT**.

- **What changes for you:** usually nothing. You run the CLI to build your app; your app depends on the MIT packages. The AGPL matters if you modify the CLI or the inspectors and distribute them, or let others use a modified version over a network: then you must share your changes under the AGPL. The old BUSL ban on commercial visual Pikku tools is gone.
- **Generated code:** _[LAWYER: draft, not yet reviewed]_ the code, types and files the CLI generates into your project are not meant to be covered by the AGPL. See [LICENSE](../LICENSE).
- **Older versions:** releases published before this change keep the BUSL-1.1 terms they were published under, including `@pikku/console`.
- **If the AGPL does not work for you:** other licensing is available. See [LICENSE-COMMERCIAL.md](../LICENSE-COMMERCIAL.md).
- **How to find affected code:** if you vendor or fork `packages/cli`, `packages/inspector`, `packages/inspector-go`, `packages/inspector-rust` or one of the AGPL packages above, those copies are now AGPL-3.0-only. Run `bun run check:licenses` in a fork: it fails when an MIT package depends on or imports an AGPL one.

## 0.13.0 changes

### Declarative workflows use `pikkuFlow`

1. In `pikku.config.json`, change `scaffold.graph` to `scaffold.flow` if enabled.
2. Run `pikku update` to review the migration and `pikku update --update` to apply it.
   The migration updates named workflow imports, direct wire access, literal
   node and tool references, and the `@pikku/addon-graph` dependency.
3. Review any custom imports, aliases and dynamically built RPC names. Replace
   `pikkuWorkflowGraph` with `pikkuFlow`, `wire.graph.graphName` with
   `wire.flow.flowName`, and the default `graph:` addon prefix with `flow:`.
   A destructured `{ flow: graph }` keeps its local name. Use
   `@pikku/addon-flow` for built-in nodes.
4. Regenerate with `pikku all`. Existing source filenames may stay as they are.
   New n8n imports write `*.flow.ts`.

The compiled graph format and run state are unchanged. Drain active runs
that call `graph:*` before removing that namespace. Stored RPC names are literal.

> **TODO (release workstream):** fill in this section when 0.13.0 is cut. Known items so far:
>
> - `@pikku/core/services` no longer re-exports the in-memory workflow, queue, trigger and gateway services (pending `refactor/core-services-surface`).

### A scenario body compiles to a graph and follows the DSL rules (`PKU679`)

`pikkuScenario` bodies used to run as written, so a scenario could log, read the clock or call a virtual user directly. They now compile to a graph, like a `pikkuWorkflowFunc`, and the runtime runs only the graph. A body the compiler cannot convert fails `pikku all` with `PKU679`, naming the construct. The signature of `pikkuScenario`, `before`/`after` hooks and every `scenario.*` call are unchanged; what changes is what may sit between the calls.

| In a scenario body                                                                           | Write instead                                                                                                     |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `async ({ logger }, …)` and `logger.debug(…)` (any service, `config` too)                    | `async (_services, …)`; log from a `pikkuScenarioStep`, or assert on a step's result                              |
| `scenario.do('name', async () => …)`                                                         | a `pikkuScenarioStep`, called with `scenario.when('name', 'stepName', data, { virtualUser })`                     |
| `await virtualUsers.x.invoke(…)`, `.converse(…)`, or `try { invoke } catch` to read a status | a step with `virtualUser: true` that calls `virtualUser.invoke`, `invokeRaw` (returns `{ status }`) or `converse` |
| `virtualUsers.a ?? virtualUsers.b`, `Object.values(virtualUsers)[0]`                         | name one virtual user; pick dynamically inside a step                                                             |
| `Date.now()`, `crypto.randomUUID()`, `JSON.parse(x)`                                         | a step that returns the value                                                                                     |
| a module const that is not a literal (`import { USER } from …`), `{ [HEADER]: x }`           | a literal const, a written-out key                                                                                |
| `({ name }) => …` in an array helper                                                         | `(item) => item.name`                                                                                             |

Two additions apply to every DSL workflow too: a `catch (e)` binding now carries `e.status` next to `name`, `message` and `code`, and `Boolean(x)` and `JSON.stringify(x)` (one argument) are allowed in a body. `scenario.expectEventually`, `expectError`, `expectService`, `expectScore`, `runScheduledTask` and `scenario.context.x = …` compile as calls, so their options must be an object literal with the documented keys, and `expectEventually`'s predicate an inline single-expression arrow. To find affected scenarios, run `pikku all`: each refused scenario is reported once, with its construct.

### MySQL is an addon, not a database Pikku runs on

Pikku no longer runs on MySQL or MariaDB. A MySQL database is reached the way every other outside system is: through an addon, `@pikku/addon-mysql`, whose functions run queries against it. Pikku's own tables (workflows, agents, secrets, leases, sessions) and the `pikku db` commands need Postgres or SQLite.

**Why:** a third engine cost every schema, lease and migration change its own branch and its own server in CI, for a database Pikku's own services were rarely run on.

| Removed                                                                             | Use instead                                                                    |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `@pikku/kysely-mysql` (`MySQLKysely*Service`)                                       | `@pikku/kysely-postgres` or `@pikku/kysely-sqlite`                             |
| `mysqlUrl` in `createConfig`, `db/mysql/`, `db.engine: 'mysql'`                     | `postgresUrl` or `sqliteDb`, with migrations in `db/postgres/` or `db/sqlite/` |
| `@pikku/migrator-sql/mysql`, `mysqlProbeExecutor`                                   | your own MySQL migration tool                                                  |
| The `mysql` key in `default: { sql }`, `onUpdate: { sql }` and an index `where`     | delete it; it is now an unknown engine and refused                             |
| `MysqlDialect`, `mysqlCheckSupport`, `MYSQL_MIN_CHECK_VERSION` from `@pikku/kysely` | import `MysqlDialect` from `kysely`                                            |

- **To query a MySQL database:** `bun add @pikku/addon-mysql` and wire it with `wireAddon`.
- **If Pikku's tables live in MySQL today:** stay on your current version until you have moved them to Postgres. There is no automatic data migration.
- A `DATABASE_URL` whose scheme Pikku does not know (`mysql://` included) is now an error. It is never opened as a SQLite file of that name.
- `mysqlUrl` as the only database in `createConfig` is now an error, so the app does not start with its state in memory. Beside `postgresUrl` or `sqliteDb` it is ignored.
- In `@pikku/migrator-sql`, `runCheckProbe`, `rowEstimateSql` and `boundedCountSql` lost their dialect argument.

**Find:** `rg -n "kysely-mysql|mysqlUrl|MySQLKysely|migrator-sql/mysql|MysqlDialect|mysql:" --glob '!node_modules'`

### S3 is an add-on, and `@pikku/aws-services` and `@pikku/backblaze` are removed

**What:** both packages are gone, with no aliases.

| Before                                         | Now                                                                     |
| ---------------------------------------------- | ----------------------------------------------------------------------- |
| `S3Content` from `@pikku/aws-services`         | `S3Content` from `@pikku/addon-aws-s3/content`                          |
| `B2Content` from `@pikku/backblaze`            | the same `S3Content`, with Backblaze's S3 `endpoint`                    |
| `AWSSecrets` from `@pikku/aws-services`        | `AWSSecrets` from `@pikku/lambda/secrets`                               |
| `SQSQueueService` from `@pikku/aws-services`   | `SQSQueueService` from `@pikku/lambda`, which takes a map of queue URLs |
| the `db-*.sh` scripts in `@pikku/aws-services` | removed                                                                 |

**Why:** Pikku keeps the `ContentService` interface. A store that belongs to one company is an add-on.

**Do:**

1. `S3Content` takes the CloudFront keys as `cloudFront` in its config, not as a third argument, with the distribution's address as `baseUrl`. Public links default to the bucket's own address, not `https://<bucket>`: set `publicBaseUrl` if you serve them from your own domain. Without them it now hands out presigned S3 links.
2. A link that cannot be signed is an error. It used to come back unsigned.
3. On Backblaze, make an application key that works with the S3 API, and set `publicBucketName` if you store public files. Existing files stay where they are: both classes use `<bucket>/<key>`.
4. `SQSQueueService` from `@pikku/lambda` shortens a delay over 15 minutes, where the removed one threw. `region` and `endpoint` come from `AWS_REGION` and `AWS_ENDPOINT_URL_SQS`.

**Find:** `rg -n "@pikku/(aws-services|backblaze)|B2Content"`

### MongoDB storage and DeepInfra are add-ons

**What:** `@pikku/mongodb` and `@pikku/ai-deepinfra` are gone from Pikku, with no aliases. The empty `@pikku/kysely-mysql` is gone too.

| Before                                       | Now                                                    |
| -------------------------------------------- | ------------------------------------------------------ |
| `MongoDB*` classes from `@pikku/mongodb`     | the same classes from `@pikku/addon-mongodb/services`  |
| `createDeepInfra` from `@pikku/ai-deepinfra` | the same function from `@pikku/addon-deepinfra/models` |

**Why:** what connects Pikku to one product is an add-on.

**Do:** change the imports. The MongoDB collections are the same, so the data stays where it is.

**Find:** `rg -n "@pikku/(mongodb|ai-deepinfra|kysely-mysql)"`

### Compiled workflow cancellation

Upgrade core alongside the inspectors before deploying new graphs. Compiled cancellation now evaluates the arguments to `new WorkflowCancelledException(workflow.runId, reason)` in order. A single argument supplies the run ID and leaves the message at its default. Stored graphs with a literal `reason` retain their previous behaviour.

### Pinned workflow functions

Keep the versions referenced by in-flight runs deployed. If a workflow needs
`charge@v1` and only `charge@v2` remains, the run suspends with `RPC_NOT_FOUND`.
Restore `charge@v1` and resume the same run. The missing lookup preserves its
retry budget, including steps with `retries: 0`.

Custom workflow stores must persist the optional third argument to
`createRetryAttemptImpl(stepId, status, retries?)` when supplied and return it
as `StepState.retries`. Otherwise the lookup can consume a business retry.
Keep the existing limit when the argument is omitted. Preserve the step's
`rpcName`, `error.name` and `error.code` on reads so recovery can distinguish
a missing target from a failure inside a sibling step. Runs suspended before
this step-level marker was recorded keep their existing retry limits. Check
those runs before upgrading, especially steps with no retries left.

### Workflow replay and approval deadlines

A queued step keeps its saved result if the orchestrator wake fails. A parallel step finishing during retry backoff no longer ends the run early. Cancelling a run skips queued forward work that has yet to start. Work already in progress can still finish, so keep side effects idempotent.

Compiled DSL steps honor `compensate: false`. Repeated labels use the first available suffix. If a running workflow used both `Send` twice and a literal `Send#1`, replay can now execute the previously skipped call. Check those runs before upgrading.

An approval submitted at or after expiry receives HTTP 409, even if the scheduled wake is late. Valid decisions recorded before expiry still count. Upgrade the workflow store alongside core to preserve error fields on new failures. Older records cannot supply a missing `code` or `status`.

### `pikkuWorkflowComplexFunc` is removed; every workflow runs from its compiled graph (`PKU643`)

A "complex" workflow was a `pikkuWorkflowComplexFunc` whose TypeScript body ran as arbitrary code, with `workflow.do('name', async () => …)` closures as steps. Its steps were not all in the workflow graph, so it could not be replayed against a changed definition, migrated, or shown in the console. It is gone. A workflow is now one of:

- `pikkuWorkflowFunc`, a body of the step DSL that compiles to a graph;
- `pikkuFlow`, a graph written as data;
- `pikkuScenario`, which compiles to a graph too.

The runtime runs only the compiled graph. A workflow whose generated meta has no graph fails when it starts, naming the workflow and telling you to rerun `pikku`. A call to `pikkuWorkflowComplexFunc` fails `pikku all` with `PKU643` (the code that used to say complex workflows were not allowed), and the generated types no longer export it. `allow.complexWorkflows` is gone from `pikku.config.json`: the loader refuses it, naming this entry, so delete the key.

Also removed: the inline form of `workflow.do` (`workflow.do(name, fn)`, typed as `WorkflowWireDoInline`), the `InlineStepMeta` step type, the `'inline'` graph flow, the `'complex'` workflow source, and the `dsl` field of workflow meta. A run that was started on a complex version and is resumed after the definition changed fails with `VERSION_CONFLICT`. A run whose workflow no longer exists at all is marked `failed` with code `WORKFLOW_NOT_FOUND` the next time it is picked up, instead of staying `running`. **Drain or cancel every in-flight complex run before upgrading**: a complex run that is still going when the new version starts cannot be finished.

A workflow's function can no longer be called by name (`rpc.invoke`, RPC, HTTP, a queue worker): it is started with `rpc.startWorkflow` or the generated workflow routes, and a call as a function fails with a `BadRequestError`. `PikkuWorkflowService.setRunExtension` is deprecated for `addRunExtension`: a service now holds several run extensions (scenarios and harness runs on one service), and `setRunExtension` adds rather than replaces.

| In a complex workflow                                                     | Write instead                                                                                                    |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `workflow.do('name', async () => { … })`                                  | a `pikkuSessionlessFunc` holding the body, called with `workflow.do('name', 'functionName', input)`              |
| `const x = await workflow.do('name', async () => data.items.length)`      | a step function that takes the items and returns the length, or read `data.items.length` where it is used        |
| `while`, `do`, `for (;;)`, a counting loop                                | `for (const x of data.items)` over a real array, or a step function that does the looping and returns its result |
| `if` on a value computed from several steps with `Date`, `Math`, `crypto` | compute it in a step function (a step records its result, so replay sees the same value)                         |
| `await someHelper(…)` or `rpc.invoke(…)` in the body                      | a step: `await workflow.do('name', 'functionName', …)`                                                           |
| `try { … } catch { … }` around untyped work                               | `compensate` on the function, or a `catch` around steps, which carries `e.status`, `name`, `message` and `code`  |
| reshaping results with helpers that are not in the DSL whitelist          | a step function that reshapes them                                                                               |
| a loop of agent turns or git calls driven from the body (a harness run)   | not expressible in the DSL: use `pikkuHarnessWorkflowFunc` and the harness run extension (see below)             |

Steps to migrate:

1. Change the import and the wrapper to `pikkuWorkflowFunc`; the config keys (`input`, `output`, `auth`, `expose`, `tags`) are the same.
2. Move each inline closure into a `pikkuSessionlessFunc` in the same package and call it by name.
3. Run `pikku all` and read `PKU641`: it names each construct the graph cannot hold and what to write instead.
4. Run `pikku meta workflows get <name>` to read the compiled steps.

`@pikku/harness`'s `runHarness` records each gate and agent turn as an inline step of a running workflow, so it relied on workflow bodies that run as code. A harness run is now a compiled workflow too. Declare it with `pikkuHarnessWorkflowFunc({ harness: buildHarness })` (it has no body; `harness` is the `pikkuHarness` constant or its name), which `pikku` compiles to a graph of one call to `runHarness`. The app that runs it installs the host once, `workflowService.addRunExtension(harnessRunExtension(setup))` from `@pikku/harness/engine`, where `setup` returns what the run needs (the worktree, the agent, the tools, `markDone`), and starts the workflow with the wire `{ type: HARNESS_RUN }`. `runHarness`'s `workflow` option is a `HarnessWorkflowWire`, which the extension provides; the old complex workflow that called `runHarness` itself is replaced by the two.

### The test kit moved from `@pikku/core` to `@pikku/test`

`@pikku/core/testing` and `@pikku/core/telemetry-store/testing` are gone, and core no longer carries the service conformance suites, `RecordingTracer`, the OTLP decoders, `MemoryTelemetryStore` or `clearPikkuRuntimeState`. They live in the MIT-licensed `@pikku/test` package, which takes `@pikku/core` as a peer dependency. Install it as a dev dependency and change the import:

```typescript
// before
import { defineServiceTests, RecordingTracer } from '@pikku/core/testing'
import { conformance } from '@pikku/core/telemetry-store/testing'

// after
import { defineServiceTests, RecordingTracer } from '@pikku/test'
import { conformance } from '@pikku/test/telemetry-store'
```

Find the code with `grep -rn "@pikku/core/testing\|@pikku/core/telemetry-store/testing"`.

### The scenario runtime moved from `@pikku/core` to `@pikku/test`

`pikkuScenario`'s runtime (`PikkuScenarioService`, `createScenarioRunner`, features, the run store and the coverage reader) is in the `@pikku/test` package, next to the test kit, and `@pikku/core` no longer exports `./scenario`, `./scenario/coverage` or `./services/file-scenario-run-store`. A project that declares a scenario, a feature or a step adds `@pikku/test` as a dev dependency and runs `pikku all` again; the generated `#pikku/scenarios` barrel then imports it. A project that declares none gets a barrel that imports nothing from `@pikku/test`, so it needs no `@pikku/test` entry of its own (`@pikku/cli` depends on `@pikku/test`, and `@pikku/playwright` takes it as a peer dependency).

**Upgrade `@pikku/cli` and `@pikku/core` together, then run `pikku all`.** The `#pikku/scenarios` barrel is generated, and an older CLI keeps writing one that imports `@pikku/core/scenario`, so a project that takes the new core with its old CLI fails `tsc` everywhere until the CLI is upgraded and `pikku all` has rewritten `.pikku`. Nothing in the packages can detect that pairing for you: core cannot see which CLI generated a project, and a dependency range on a release that does not exist yet would only guess.

```typescript
// before
import { FileScenarioRunStore } from '@pikku/core/services/file-scenario-run-store'
import { readScenarioCoverage } from '@pikku/core/scenario/coverage'
import { createScenarioRunner } from '@pikku/core/scenario'

// after
import { FileScenarioRunStore } from '@pikku/test/scenario/run-store'
import { readScenarioCoverage } from '@pikku/test/scenario/coverage'
import { createScenarioRunner } from '@pikku/test/scenario'
```

Application code keeps importing the scenario surface from `#pikku/scenarios`, so once the CLI is upgraded, `@pikku/test` is installed where it is needed and `pikku all` has regenerated `.pikku`, those imports do not change. What else changed with the move:

- `CorePikkuFunctionConfig` loses `before`, `after`, `skip`, `surfaces` and `requiresVirtualUser`, so a plain function that sets one fails type-checking. `pikkuScenario` and `pikkuScenarioStep` still take them, and `@pikku/test/scenario` exports `ScenarioFunctionConfigFields`.
- `FunctionMeta` loses `scenarioStepKind`, `scenarioStepSurfaces`, `scenarioStepRequiresVirtualUser`, `scenarioStepAddon` and `scenarioStepTemplate`. The meta JSON still carries them, and `ScenarioFunctionMeta` from `@pikku/test/scenario` types them. `scenarioStepKind` moved to `ScenarioFunctionMeta` too; only `scenario` and `scenarioStep` stay on `FunctionMeta`. Every step has `scenarioStep: true`, so the virtual-user catalogue still withholds platform and addon steps.
- `PikkuWire`'s `scenario` slot is unconstrained (default `any`), and `scenarioStep` and `browser` are contributed to `PikkuWireExtensions`, an interface `@pikku/test` augments. Code that augments `PikkuBrowserWire` through `@pikku/core/scenario` (a driver other than `@pikku/playwright`) must augment `@pikku/test/scenario` instead.
- `PikkuStateMap['workflows']` loses `features`; read the registry with `getFeatures(packageName)` from `@pikku/test/scenario`. `resetPikkuState()` no longer clears it: a test that relied on that calls `resetFeatures()` (from `@pikku/test/scenario`) or `clearPikkuRuntimeState()` from `@pikku/test`. Going the other way, `resetPikkuState()` now also empties the middleware, permission and channel-middleware caches built from the registry it discards, so a test that reset the state and then called `clearMiddlewareCache()`, `clearPermissionsCache()` or `clearChannelMiddlewareCache()` can drop those calls. `clearPikkuRuntimeState()` no longer empties them: it leaves the registrations alone, so the caches built from them stay valid.
- `createCookieJar`, `VirtualUserCookieJar` and `VirtualUserHttpResponse` were re-exported from `@pikku/core/scenario`; they are on `@pikku/core/virtual-user` (under the new names, see the next section).
- `PikkuScenarioWire`, `ScenarioContext` and `ScenarioStepInvocation` left `@pikku/core/workflow`'s DSL types and are exported from `@pikku/test/scenario`. `ScenarioStepMeta`, `ScenarioStepPhase`, `ScenarioSurface` and `FeaturesMeta` stay in core and are exported from `@pikku/core/workflow`.
- An addon that ships a generated scenario barrel in its `dist` was built against the old subpath: rebuild and republish it with the new CLI.

Find the code with `grep -rn "@pikku/core/scenario\|file-scenario-run-store"`, and the types with `grep -rn "scenarioStepSurfaces\|requiresVirtualUser\|'workflows', 'features'"`.

### The virtual user client lost its `Scenario` prefix

The handle a virtual user is driven through was named from before the persona to virtual user rename, and virtual users no longer depend on scenarios. The names are cut over with no alias left behind.

| Before                     | After                         |
| -------------------------- | ----------------------------- |
| `ScenarioVirtualUser`      | `VirtualUserClient`           |
| `ScenarioVirtualUsers`     | `VirtualUserClients`          |
| `ScenarioVirtualUserOf`    | `VirtualUserClientOf`         |
| `ScenarioHttpResponse`     | `VirtualUserHttpResponse`     |
| `ScenarioInvokeOptions`    | `VirtualUserInvokeOptions`    |
| `ScenarioRpcMap`           | `VirtualUserRpcMap`           |
| `readScenarioHttpResponse` | `readVirtualUserHttpResponse` |
| `ScenarioCookieJar`        | `VirtualUserCookieJar`        |

The client types stay on `@pikku/core/services` and the helpers on `@pikku/core/virtual-user`. `createCookieJar` keeps its name. The generated scenario barrel (`#pikku/scenarios`) re-exports the new names, so a step file that imports from it only changes the name. Find the code with `grep -rn "ScenarioVirtualUser\|ScenarioHttpResponse\|ScenarioCookieJar\|ScenarioInvokeOptions\|ScenarioRpcMap\|readScenarioHttpResponse"`.

### `postScenarioJson` and `ScenarioJsonRequest` moved to `@pikku/test/scenario`

They are scenario-authoring helpers, not part of a virtual user client, so `@pikku/core/virtual-user` no longer exports them. Import them from `@pikku/test/scenario`, or keep importing from the generated `#pikku/scenarios` barrel, which re-exports them in a project with scenarios. A project with no scenarios gets a stub barrel without them, because it does not install `@pikku/test`.

### A list function's input schema is generated from `ListInput`

The generated input schema of a `pikkuListFunc` no longer merges the fields of `F` at the top level. Filters belong under `filter`, a recursive `Filter<F>`, and `sort.column` is limited to the declared sort columns. A client that sent filter fields flat now fails validation; nest them under `filter`. Search for `pikkuListFunc` and the callers of those RPCs.

`pikku verify` also fails with `PKU492` when a generated input or output schema contains an `unknown` that the source did not write, or any `never`. Write `unknown` explicitly in the type or Zod schema where it is meant; a `never` always fails, even when declared.

### A list function needs a session

A `pikkuListFunc` ran without a session, although its types say `session` is present. An exposed one with no `auth`, `scopes` or `permissions` answered callers who were not signed in. It now needs a session, like a `pikkuFunc`.

For a list that is meant to be public, set `auth: false` on the function:

```ts
export const listProducts = pikkuListFunc<{}, Product>({
  expose: true,
  auth: false,
  func: async ({ kysely }, input) => { ... },
})
```

`session` is still typed as present on a public list, so check it before reading it. A route with `auth: false` on an exported list function that does not say so itself now fails the build. A list written inline in a route follows the route's `auth`, like an inline `pikkuFunc`.

Callers with no session are refused too: a scheduled job, a queue worker, a sessionless function that calls `rpc.invoke('someList')`, and a list on a message route of an `auth: false` channel. These build, and fail with `MissingSessionError` when they run. An installed addon keeps its old behaviour until it is rebuilt with this version.

A helper of your own around `pikkuListFunc` is still registered as sessionless, as one around `pikkuFunc` is. `pikku all` reports it as PKU574 when it is exposed. Search for `pikkuListFunc`.

### `WiringService` moved to `@pikku/core`; `agentCredentialCheck` moved to `@pikku/addon-admin`

`WiringService`, `readAllMeta` and the `AllMeta` types now live in `@pikku/core/services/wiring-service` (MIT). `@pikku/addon-console` no longer exports them and the `@pikku/addon-console/services` entry is removed; import from `@pikku/core/services/wiring-service` instead.

The console's `agentCredentialCheck` (scope `pikku:console:credentials:read`) was removed. `@pikku/addon-admin` has `agentCredentialCheck` under `admin:credentials:read`; call `admin:agentCredentialCheck` instead and grant `admin:credentials:read`. It reads the agent from the running app, not from `.pikku` files, so it works in a deployed stage.

### `@pikku/addon-console` is removed

**What:** the package is deleted and no longer published. The functions that a deployed stage needs moved to `@pikku/addon-admin` (see the two `admin:*` entries under [`@pikku/cli` and `pikku.config.json`](#pikkucli-and-pikkuconfigjson), and `admin:agentCredentialCheck` above); the rest (source editing, project meta, knowledge, scenarios, addon installation, design) moves to Pikku Studio, which is not part of this repository.

**Config and CLI:**

- `scaffold.console` is no longer a config key. Delete it from `pikku.config.json`; an unknown scaffold key is rejected. Delete the generated `console/console.gen.ts` and `console.schemas.gen.ts` from your scaffold directory, and the `@pikku/addon-console` dependency from your functions package.
- `pikku enable console` is gone.
- The generated auth wiring no longer adds the `authBearer` middleware for `PIKKU_CONSOLE_TOKEN`. If something still calls your app with that bearer token, add `authBearer({ token: { secretId, userSession } })` to your own global middleware, with the scopes it needs.
- `pikku dev` installs the studio header session (`PIKKU_STUDIO_TOKEN`) with the scope `['admin']` only; `pikku:console` is no longer granted.
- `pikku ci` no longer removes a console scaffold, and its `console` step is gone.
- `pikku knowledge plan show|progress|set` no longer return or print a `/console/knowledge` link.
- Roles and functions that grant or require `pikku:console` or `pikku:console:*` reference scopes nothing in this repository declares any more. Grant the matching `admin:*` scope instead, or drop the grant.

**Find:** `rg -n "addon-console|scaffold.*console|pikku:console|PIKKU_CONSOLE_TOKEN|console:[a-zA-Z]+"`

### The event hub is publish-only; a subscribe function decides the topic

`services.eventHub` is now an `EventHubPublisher`: `publish(topic, data, options?)` and nothing else. The runtime creates the hub (the distributor) before `createSingletonServices` in `pikku dev`, `pikku serve` and a standalone build. A client no longer names a topic: it calls a `pikkuSubscribeFunc`, whose body returns the topic after the normal session, scope and permission checks.

**Removed from `@pikku/core`:** the `EventHubService` interface, `eventHub.subscribe` and `eventHub.unsubscribe`, `LocalEventHubService`, `defineEventHubServiceTests` (now `defineEventHubDeliveryBackendTests`), and the `realtimeEventHubTopicsImport` config key with its `eventhub-topics.d.ts` file (topics are now the generated `EventHubTopic` union).
**Removed from the runtimes:** `BunEventHubService`, `UWSEventHubService`, `CloudflareEventHubService`, `LambdaEventHubService`, `PgEventHubService`, and the `eventHub` option of `PikkuBunServer`. Remove per-topic relay registrations. For live updates across nodes, return one optional `clusterRelay` from the host singleton factory. Choose `new PgClusterRelay(url)`, `new RedisClusterRelay(redis)` or `new NatsClusterRelay(connection)`. See [cluster relay setup](./channel-rooms.md#optional-cluster-relay). A Postgres NOTIFY payload of 8 kB or more is refused with the topic named. The serverless backends return in a later change; until then Lambda and Cloudflare have no `services.eventHub`.
**Added:** an open SSE stream gets a `:` comment frame every `sseHeartbeatMs` (default 5 s, `0` off; set on `createEventHubDistributor`). Open subscriptions are re-checked every `subscriptionRecheckMs` (default one minute, `0` off) by re-running the subscribe function on the session's refreshed scopes, and a subscription whose session cannot be re-read (`mapSession`, `mapKey`) ends after `maxSubscriptionLifetime` (default one hour), so a client must reconnect. A subscribe function must therefore compute a topic and not write. Express, Fastify and uWS responses now report `onClose`, and a custom `PikkuHTTPResponse` can add `heartbeat()`.
**Removed from the generated client and scaffold:** the open `/events` channel and `/events/:topic` SSE route, `PikkuRealtime.subscribe`, `unsubscribe` and `subscribeToTopic`. `subscribeToSSE` and `connectToChannel` remain.
**Changed:** `publish(topic, channelId, data)` is now `publish(topic, data, { except })`. A publish to a topic no subscribe function can return is refused.

**Find the code:** search for `eventHub.subscribe`, `eventHub.unsubscribe`, `LocalEventHubService`, `subscribeToTopic` and `eventhub-topics`.

### OpenTelemetry SDK and analytics

Import `createRuntimeTelemetry` from `@pikku/otel`. Replace `otlpSinks.add` with SDK processors and metric readers configured at startup. Live run consumers request the `otlpLive` service. See [runtime telemetry](./telemetry-sinks.md) for export settings and Worker delivery.

For analytics, replace `analyticsService` and `AnalyticsSink.accepts` with `analyticsSinks.add(sink, { event_name: true })`. The map selects the events each sink receives. `fanOutAnalytics` takes the registry and fallback.

### Declared analytics events ship in the bundle; the meta JSON holds names only

The bootstrap now imports `analytics/pikku-analytics-meta.gen.ts`, which registers the declared event names in runtime state. Read them with `getDeclaredAnalyticsEvents()` from `@pikku/core/analytics`, not from `metaService.getAnalyticsMeta()`: a deployed bundle (a Cloudflare Worker, a standalone binary) has no meta files on disk, so that returned `{}` there and every event was dropped.

**Changed:** `analytics/pikku-analytics-meta.gen.json` holds `{ name }` per event. The declaration's `file`, `variable` and `props` moved to `analytics/pikku-analytics-meta-verbose.gen.json`; `LocalMetaService.getAnalyticsMeta()` reads that file first, so its result is unchanged.
**Behaviour change:** a Cloudflare worker or standalone build with an analytics sink registered and no declared event refuses to start (`assertAnalyticsSinksDeclared`). A platform contributor that always registers a sink must skip it when `getDeclaredAnalyticsEvents()` is empty.

**Find the code:** search for `getAnalyticsMeta` and `pikku-analytics-meta.gen.json`.

### `pikku all` no longer edits `package.json`

**What changed:** `pikku all` used to add `@pikku/kysely-sqlite`, `@pikku/better-auth`, `@pikku/websocket` and the other packages a generated file imports to your `package.json`, and print "run your package manager's install". It now fails instead, naming each missing package and the range this CLI was built against.

**What to write instead:** add the listed packages to the `dependencies` of the package that owns the generated file, run your package manager's install, then run `pikku all` again.

**How to find it:** run `pikku all` and read the error; it names the `package.json`.

### `pikku db generate` writes drops and renames

A column or a table that left `db/tables.ts` used to be refused. It is now written as `DROP COLUMN` / `DROP TABLE` behind a `-- pikku:destructive` line, once a person approves: `generate` asks on a terminal, and elsewhere refuses until `pikku db generate --allowDestructive` is given. `pikku db migrate` stops on the marked file until it is given `--allowDestructive` too. Only a table a previous `generate` recorded is dropped. A drop the engine will not do (a column a `UNIQUE` key holds on sqlite, a table another table references) is still refused, with the engine's reason; there is no `CASCADE`.

To keep a column's rows through a rename, declare the column under the new name with `renamedFrom: 'old_name'`; `generate` writes `RENAME COLUMN` and needs no approval. Delete `renamedFrom` once the migration is applied. A table rename is not supported: it is a drop and a create. Changing an existing column's type or making it `NOT NULL` is still refused.

### An addon says where it has to run (`PKU923`)

`addon.extension` in an addon's `pikku.config.json` is now one of two words, or left out:

- `"embedded"`: it has to run inside an app, and shares that app's database.
- `"sealed"`: it has to run on its own, never inside an app. An app that wires it fails its build.
- Left out: whoever installs it decides. This is right for an addon that only passes calls to an outside service.

An addon that ships tables, agents, workflows, harnesses or Studio screens has to say, and `pikku all` fails with `PKU923`, naming what it found, until it does:

```json
{ "addon": { "extension": "embedded" } }
```

- **What to do:** replace `"extension": true` with `"extension": "embedded"`. In an addon that fails without having had it, add it to the `addon` block, or replace `"addon": true` with the block above.
- **Order:** upgrade `@pikku/cli` first. An older CLI does not know the words.
- **Runs sealed or not:** `pikku all` finds out by itself, and publishes the answer with its reasons in `pikku-addon-sealed.gen.json`. Add `"sealed"` to `files` in `package.json` so that hosts can run it that way.
- **Apps** that only wire addons change nothing.

### An addon declares its tables in `db/tables.ts`; the SQL per dialect is gone

An addon that ships tables now declares them with `defineTables` from `#pikku/addon/db` in its own `db/tables.ts`. `pikku all` and `pikku db export` publish the declaration as plain JSON in `.pikku/db/pikku-db-meta.gen.json`, with no database, and the app's `pikku db generate` adds it to its own declaration. The artifact that carried SQL per dialect (`{ sqlite, postgres, mysql }`), and the per-addon migration it produced, are gone.

- **Addon authors:** replace `db/sqlite|postgres|mysql` with one `db/tables.ts`, and give every table the wired addon name as prefix (`wireAddon({ name: 'labels' })` owns `labelsLabel`, physically `labels_label`). Export fails for an addon that still ships SQL and no `db/tables.ts`. `declareOnly` is refused in an addon. Rebuild and republish.
- **App authors:** an addon built the old way is refused by `pikku db generate` with "rebuild or upgrade the addon". Tables its old migration created are adopted by name. A table the old addon created without the prefix is not adopted: the prefixed table is created beside it, and the old one is left in place, orphaned and never offered as a drop, because nothing recorded that the addon owned it. Move its rows and drop it by hand.
- `pikku db migrate`, `check`, `codegen` and `reset` now run the inspector to read the wired addons; run them where `pikku all` works.

**Find:** `rg -n "db/(sqlite|postgres|mysql)" --glob '!node_modules' <addon>`

### Better Auth's tables and the runtime's secret columns come annotated

`pikku db migrate` now gives the tables `pikku db generate` created for Better Auth (`user`, `session`, `account`, `verification`) and for the runtime (`secrets`, `credentials`) built-in column annotations, with or without a `db/tables.ts`. A table of your own that merely shares a name is untouched.

| Column                                                                                                     | Now                        |
| ---------------------------------------------------------------------------------------------------------- | -------------------------- |
| `user.email`                                                                                               | `pii`, `format: 'email'`   |
| `session.token`, `account.access_token`, `account.refresh_token`, `account.id_token`, `verification.value` | `secret`, `form: 'plain'`  |
| `account.password`                                                                                         | `secret`, `form: 'hashed'` |
| `session.ip_address`                                                                                       | `pii`                      |
| `secrets` and `credentials`: `ciphertext`, `wrapped_dek`                                                   | `secret`, `form: 'plain'`  |

What an app sees:

- **No new PKU483.** Every built-in secret states its `form`.
- **PKU910 on `pikku all --security`** for a function (sessioned or not) that returns one of the secret columns, for example a `select * from account` result. Strip the column before returning. `user.email` was already `Private` (the default), so a sessionless function returning it was already flagged; it is now `Pii`.
- **PKU954 on `pikku all --security`** for code that logs or otherwise sinks one of the new pii/secret values, for example `logger.info({ to: user.email })`. Log an id instead; the online-shop template's `sendOrderConfirmation` did exactly this and now logs `userId`.
- **A compile error on a direct write to `account.password`** through the typed Kysely: the column's insert and update type is now `HashedValue`. Wrap the hash Better Auth produced with `unsafeAsHashed(hash)` from `@pikku/core/classification`. Better Auth's own writes are unaffected.
- **`user.email`'s zod validator is `z.email()`** in `.pikku/db/zod.gen.ts`.
- **Opting out of one**: declare the table `declareOnly: true` in `db/tables.ts` and annotate the column. Your column replaces the built-in one entirely (for example `access_token: { type: 'text', security: 'private' }`).
- A Better Auth `modelName` or `usePlural` that renames a table is not matched; annotate it yourself.

### Deprecated aliases and packages are deleted

- `@pikku/ai-voice` (an empty package) is gone: use `voiceInput` / `voiceOutput` from `@pikku/core/agent`.
- `@pikku/openapi-to-zod-schema` is gone: import `schemaToZod`, `createContext` and `OpenAPISchema` from `@pikku/openapi-parser`.
- `pikkuStudio` is gone: use `definePlugin`.
- `PikkuTaskScheduler` is gone: use `InMemorySchedulerService` from `@pikku/schedule`.
- `pikku semver` is gone: use `pikku release diff` (or `--emit` becomes `pikku release snapshot`).
- Local content no longer reads files stored outside `private/` and `public/` under `localFileUploadPath`: move any old `<bucket>/<key>` files into `private/<bucket>/<key>`. `resolveContentRequestTarget(basePath, key)` is synchronous and takes no `mode`.
- A column with `security: 'encrypted'` is no longer read: write `security: 'secret', form: 'wrapped'`.

### Contributors are removed

`@pikku/core/contributors` is gone: `defineContributors`, `wireContributors`, `Contributor`, `ContributorPlatform` and the resolver functions have no replacement. Services are ordinary code in three layers: platform services (the host's), `pikkuServices` and `pikkuWireServices`. See [`services.md`](./services.md).

- A service your app builds goes in `pikkuServices`. Order and dependencies are the order of your code; where a contributor read the platform, read `variables`, `secrets` or the key the host put in `existingServices`.
- A service that depends on where the app runs goes in the host's platform services module, a file exporting `createPlatformServices(env, services, { requiredServices })`. A deploy provider names it with `platformServicesModule(ctx)`; `pikku dev` and `pikku serve` take `--platform-services <module>`. Only this layer receives the raw environment.
- `wireAddon({ contributors })`, `wireRemoteAddon({ local: { contributors } })`, `dev.contributors` and `deploy.contributors` are removed, and the CLI refuses the config keys. An addon builds its services with `pikkuAddonServices` and `pikkuAddonWireServices`; a service it used to hand the app is now built by the app, from the class or function the addon's package exports.
- Startup work goes in `pikkuServerLifecycle`. Teardown is the service's own `stop()`, which `stopSingletonServices` calls in reverse of the order services were built.
- A deploy provider's `contributorSupport` is gone, as are `ctx.contributorPlatform`, `STANDALONE_BINDING_SOURCES`, `CLOUDFLARE_BINDING_SOURCES`, `coercionContributor`, `COERCION_CONTRIBUTOR_NAME` and the Cloudflare adapter's `coercion` option. When the platform module returns a `kysely`, the build attaches the app's column coercion map to it.
- `@pikku/queue-nats` is a plain library. In place of `wireContributors`, call `connectNats(logger, env)` in `pikkuServices` and return `queueService`, `schedulerService` and, last, `natsLifecycle`; list the first two under `allowShadowedServices`. Call `natsLifecycle.registerQueues(logger)` from `pikkuServerLifecycle`'s `beforeStart`, or queued jobs never run. `stopSingletonServices` calls `natsLifecycle.stop()`, which drains the workers and closes the connection.
- `#pikku/contributor`, the `contributorTypesFile`, `devContributorsFile` and `contributorsMetaJsonFile` config keys and the contributors command are removed. PKU360 to PKU364 are retired.

### `srcDirectories` is replaced by package markers

**What:** a project inspects its own directory, so `srcDirectories` is no longer read: the loader accepts the key and ignores it. Packages are found by a role marker in each package's own `pikku.config.json`, and the root config has no key that lists them. `base` and `addons` are refused by the loader, with a message that points here.

- The root `pikku.config.json` holds every setting: `db`, `scaffold`, `scenarios`, `environments`, `backends`, `frontends`, `clientFiles`, `packageMappings`, `deploy`, `release` and the rest. `db/` and `surface.pikku.json` stay in the root.
- A package's config is only a role. `"main": true` marks the one package that owns all wirings and services, with a `package.json` name. An addon has the `"addon"` section it already had and nothing else: the name it is called by is whatever each `wireAddon({ name, package })` in the main package chooses, and it may be wired more than once.
- Discovery reads the `workspaces` of the root `package.json` (the array or the `packages` object, with `!` negations) and takes the members that have a `pikku.config.json`. `node_modules`, `dist`, `build`, `.pikku`, dot-directories and any directory the workspace does not list are never members, so a nested fixture stays out. A member that resolves outside the project root, through a symlink or otherwise, is an error.
- Zero or one `main` is allowed. A project with no marker is its own main, as before. Two or more is an error naming both. A workspace package config with neither marker is an error, because a package that expected to be built and was silently skipped is worse than a refusal; one with both is an error too. A config that is itself marked (`main` or `addon`) is a package, not a root, and finds nothing.
- The project skips `node_modules`, `dist`, `build`, `.pikku`, dot-directories and any directory with its own `pikku.config.json`, except its main package. Source that sat outside the project directory, or that the old list excluded by omission, is now inspected unless `ignoreFiles` names it.
- `pikku all` at the root runs `pikku all` in each addon, dependencies first (the four dependency fields and `pikku.uses` order them; a cycle is an error), then in the main package, then builds the backends from the root. The SDKs land in the root `.pikku/sdk/<backend>/exposed`: the main package's exposed functions un-namespaced, an addon's as `<namespace>:<function>`.
- The main package keeps its own `wireAddon` calls in its source: that is where an `expose` allowlist is declared, and the SDK carries a function only when the addon marks it `expose` and the `wireAddon` exposes it. A `wireAddon` is matched to an addon by its `package`, and only a call in the main package's source counts. `package` is resolved the way the addon loader resolves it, so an npm alias counts as the package it installs. Exactly one call may point at each addon: a call whose `name` differs from the addon's `namespace` is an error naming both, a second call for the same package is an error naming both calls, and a call that takes an addon's `namespace` for another package is an error; an addon that no call points at is a warning naming the addon and the `wireAddon` it expects.
- An addon needs `exports` for `./.pikku/*`, as any addon does. The main package needs no `backends` or `frontends`.
- The main package's config holds only `"main": true` (and `$schema`). Any other key is an error naming the key and pointing at the root config: move it there. The main package is the same project as the root, so its pass reads the root's config: `environments`, `scenarios`, `scaffold`, `db`, `backends` and every other setting come from the root, and a virtual user in the main package may name a root environment. The pass inspects only the main package's own directory, writes its own `.pikku`, and type-checks with the main package's `tsconfig.json` (the root's when it has none). An addon's pass still reads only the addon's own config.
- Each service an addon's functions need from its project (`requiredParentServices`) must be one the main package's `SingletonServices` provides (PKU368). A service declared only as a wire service does not satisfy it.
- Generated scaffold files (`scaffold.pikkuDir`, default `src/scaffold`) are written in the main package, and `pikku new function`, `pikku addons add` and the other generators write under its `src`, so the generated files sit where its dependencies resolve.
- `pikku new addon` writes a `namespace` (the addon's name) into the addon's `pikku.config.json`.
- `pikku validate` checks the root as the project and the main package through it: the main package is not validated as a second project, and its own config is not a second config.
- The root's tsconfig must include the main package's source, and the root has no `types/application-types.d.ts` of its own: the main package declares `Config`, `UserSession`, `SingletonServices` and `Services`.
- Release order: `packages/cli/build.sh` bootstraps with the published `@pikku/cli`, which still requires `srcDirectories` and rejects `main`. `packages/cli/pikku.config.json` therefore keeps `srcDirectories`, which the new loader ignores, until a published `@pikku/cli` reads the markers; the key is then deleted from it. `packages/services/queue-nats` and `e2e` build with the workspace CLI and are not affected.
- A backend filter selects an addon's functions with `names: ["<namespace>:*"]`.

```json
// before
{ "srcDirectories": ["src", "packages/billing"] }

// after, at the root: every setting, and no list of packages
{ "backends": { "api": { "filter": {} } } }

// packages/functions/pikku.config.json: the main package
{ "main": true }

// packages/billing/pikku.config.json: an addon
{ "addon": { "displayName": "Billing" } }

// packages/functions/src/wirings.ts
wireAddon({ name: 'billing', package: '@acme/billing', expose: true })
```

**Find:** `rg -n '"srcDirectories"|"base"|"addons"' --glob pikku.config.json`

### `pikku.config.json` declares `backends` and/or `frontends`; `extends`, `namedFilters` and the filter flags are gone

A config declares the servers it builds as `backends` (`"backends": { "api": { "filter": {} } }`, even for one), the apps it ships as `frontends`, or both. One declaring neither is refused; an addon declares neither and is exempt. A frontend-only project builds no backend: `pikku all` runs only the shared pass and writes no `.pikku/backends/` or `.pikku/sdk/`, `pikku dev` runs only its frontends, `pikku serve` errors "no backend to serve", and `environments.<name>.backends` may be omitted. A backend is a named, filtered build of your functions package; its `filter` takes every field `namedFilters` did (`tags`, `names`, `wires`, `target`, `excludeTarget`, ...). `pikku all` writes the full tree to `.pikku/`, then one filtered tree per backend to `.pikku/backends/<name>/`; `pikku all --backend <name>` builds only that one. Two or more backends each need `dev.port`.

- `namedFilters` and a config-file `filters`: declare each as a backend. The loader names the new home.
- `extends`: removed. Copy what the parent set into the one root config.
- `--filter`, `--tags`, `--wires`, `--excludeWires`, `--target`, `--excludeTarget` and the other `--exclude*`/`--names`/`--directories`/`--httpRoutes`/`--httpMethods` flags on `pikku all`: removed. A custom filter is another backend.
- `addons.addonDir`: removed; `pikku cloud addon add --dir` or the `addons/` default decides.

### Generated clients live in `.pikku/sdk/<backend>/`; the config paths for them are gone

`pikku all` writes, for each declared backend, `.pikku/sdk/<backend>/exposed/` (fetch, rpc, websocket, react-query, realtime, queue and scope clients, and `pikku-product.gen.ts` with the typed `useAnalytics` and `useFlag` hooks when the app declares events or flags, with their typed maps under `contract/`, cut from that backend's `expose: true` functions) and, only when it has `remote: true` functions, `.pikku/sdk/<backend>/remote/` (a types-only contract in the shape of an addon SDK). Server code stays under `.pikku/backends/<name>/`. Tiers: `expose: true` is exposed, `remote: true` is remote, anything else is internal.

- Removed from `clientFiles`: `fetchFile`, `websocketFile`, `rpcWiringsFile`, `reactQueryFile`, `realtimeFile`, `queueWiringsFile`, `scopesFile`, `mcpJsonFile`. Removed top level: `httpMapDeclarationFile`, `rpcMapDeclarationFile`, `channelsMapDeclarationFile`, `rpcRemoteMapDeclarationFile`, `mcpJsonFile`. The loader refuses each and names the new home. The MCP manifest is `.pikku/backends/<name>/mcp/mcp.gen.json`.
- Still in `clientFiles` (frontend glue, until frontends choose a backend): `typesFile`, `envFile`, `rpcFile`, `authClientFile`, `nextBackendFile`, `nextHTTPFile`, `tanstackStartFile`. Glue imports one backend's SDK, so a project that sets it declares exactly one backend.
- Imports: replace `#pikku/pikku-fetch.gen.js` and the other client imports with the SDK. Add a tsconfig path alias, for example `"@sdk/api/*": [".pikku/sdk/api/exposed/*"]`, then `import { PikkuFetch } from '@sdk/api/pikku-fetch.gen'`. In general `@sdk/<backend>` maps to `.pikku/sdk/<backend>/exposed/`.
- `backends.<name>.publish: true` packs the `remote/` SDK as `<package>-<backend>-<version>.sdk.tgz` beside package.json, the way an addon SDK is. It is off by default and refuses a backend with no remote functions, a non-semver package version, or a package that declares no `@pikku/core` range.

### `deploy` is a project default with per-backend overrides, and `standalone` is the default provider

`deploy` at the top of `pikku.config.json` is the default for every backend and frontend: `provider`, `target` (`serverless` or `server`), `bundler`, `mangleIdentifiers`, `splitting`, `serverlessIncompatible`, and the `providers` name-to-package map. A backend overrides `provider` and `target` in `backends.<name>.deploy`, and a frontend in `frontends.<name>.deploy` (`deploy: false` still keeps a frontend out of the deploy). `grouping` and `embed` are per backend only. `target` in a backend `filter` is unchanged: it selects which functions the backend carries, and `deploy.target` says how the backend is deployed.

- `deploy.defaultProvider` is now `deploy.provider`. `deploy.defaultTarget` is now `deploy.target`. `deploy.grouping` and `deploy.embed` moved to `backends.<name>.deploy.grouping` and `.embed`. The loader refuses the old keys and names the new home. `deploy.contributors` stays refused (register contributors in an addon).
- A deploy with no provider resolves to `standalone` with target `server`. It used to fall back to cloudflare, and never does now. Precedence is `-p`, then `backends.<n>.deploy` / `frontends.<n>.deploy`, then `deploy.provider`, then `standalone`. A project that relied on the cloudflare fallback must set `deploy.provider: "cloudflare"`.
- Frontends deploy through their resolved provider unless `deploy: false`. The provider must declare support for the frontend's `kind` (`frontends.kinds` on `ProviderAdapter`); otherwise the run fails before any build. Only `standalone` declares support (`spa`, `static`, embedded via `serve`). A `serve` frontend ships inside its backend's bundle with that backend's provider, so a differing `frontends.<n>.deploy.provider` is an error. `ProviderAdapter` gains optional `frontends` and `deployFrontend`.
- `pikku deploy plan` and `apply` run once per declared backend, each on its own filtered state and `.pikku/backends/<name>/`; `--backend <name>` narrows. A project with one backend still builds into `.deploy/<provider>/`; with several, each builds into `.deploy/<backend>/<provider>/` and `--result-file` gains a `.<backend>` suffix.
- A `serve` frontend ships inside a single-unit bundle, so a project with several backends cannot use `serve` with a single-unit provider (standalone).

### The loader refuses unknown keys, `outDir` is fixed, and `environments` names backends and frontends

Every key in `pikku.config.json` must be a key of the CLI input type (`packages/cli/types/config.d.ts`); the loader refuses the first one that is not, naming its new home when it moved.

- `outDir`: removed. Generated files always go to `.pikku/` beside `pikku.config.json`.
- `dev`: removed at the top level. `dev.port` is `backends.<name>.dev.port`; `dev.db` and `dev.contributors` are gone.
- `entrypoint`, `showcase`, `fabric`, `node`, `rpc`, `frontend`, `verboseMeta`: nothing read them; delete.
- `workflows` (`orchestratorQueue`, `workerQueue`), at the top level or under a backend: nothing read it; delete. The workflow queue names are `config.workflow` (`orchestratorQueueName`, `stepWorkerQueueName`) in the app's own config.
- `supportsImportAttributes` at the top level is `schema.supportsImportAttributes`. `nextHTTPFile` and `nextBackendFile` at the top level are `clientFiles.*`.
- `security`, `tsc`, `diff`, `tags`, `wires` and the other flags that leaked into configs: delete (a filter is `backends.<name>.filter`).
- Any `*File`, `*Dir` or `*Directory` generated path (`scenarioSchemaDirectory`, `workflowRoutesFile`): generated, not configurable. `authFile`, `authTypesFile` and `authMetaJsonFile` stay real keys.
- `addons`: not a top-level collection yet; wire addons in code with `wireAddon`.
- `scenarios.environments`: the top-level `environments`.

`environments.<name>` is now `{ backends, frontends, production }`:

```json
"environments": {
  "local": {
    "backends": { "api": {} },
    "frontends": { "web": "http://localhost:5173" }
  },
  "prod": {
    "backends": { "api": { "url": "https://api.example.com", "signInPath": "/api/auth/sign-in/virtual-user" } },
    "frontends": { "web": "https://example.com" },
    "production": true
  }
}
```

A backend is a URL or `{ url, signInPath, sessionPath, rpcPath }`; with no `url` it is `http://localhost:<backends.<name>.dev.port>`. `apiUrl`, `appUrl`, `appUrls`, `signInPath`, `sessionPath` and `rpcPath` directly under an environment are refused, naming where each went. A frontend entry replaces `appUrls` (the key is the `app` a virtual user declares); with one frontend, or one marked `primary`, it is also the fallback for a virtual user that names no app. `pikku scenario run`, `pikku virtual-user run` and `rpc`, and `pikku pages screenshot` take `--backend <name>`; it defaults to the environment's only backend and is an error when there are several.

### A workflow or agent with no `auth` wants a session

A workflow is a function, so it now takes the same `auth` default as one: unset means a session is required, and only an explicit `auth: false` is anonymous. The same goes for an agent. Both used to be open when `auth` was unset.

| Before                                                        | Now                                                                     |
| ------------------------------------------------------------- | ----------------------------------------------------------------------- |
| A workflow or agent with no `auth` ran for anyone             | It needs a session. `auth: false` keeps the old behaviour               |
| `/workflow/:name/*` and `/rpc/agent/:name/*` reached any name | Only `expose: true` ones. Anything else answers 404                     |
| A refused start left a failed run behind                      | Unchanged: the workflow refuses when it runs, and the run ends `failed` |
| A graph applied no checks of its own                          | A graph's `auth` applies the same way                                   |
| A run with no owner could be read by anyone with its id       | Refused, unless the workflow is `auth: false`                           |
| Any run could be read through any workflow's URL              | The run must belong to the workflow in the URL                          |

The routes stay one per action. They take an optional session and leave the decision to the workflow's own `expose`, `auth`, `scopes`, `permissions` and input schema. `POST /rpc/<workflow>` is unchanged and runs the same declaration.

What to do:

- **Schedules, triggers and queue jobs:** a workflow or agent started with no user now fails with `Authentication required`. Add `auth: false`. A workflow written as `pikkuWorkflowFunc(async ...)` must use the `{ auth: false, func }` form, and `pikkuFlow` takes `auth` too.
- **Clients of the generated routes:** add `expose: true` to each workflow or agent they call. Send a session unless it is `auth: false`.
- **A run with an owner** is only for that owner, even on an `auth: false` workflow.
- **Permissions on status:** a workflow's permissions are not run on status, stream or approve. A run is read by its owner, and answered by the gate's `approvers`.
- `rpc.startWorkflow` and `rpc.agent` do not check `expose`, and do not need it. The generated routes call `rpc.exposedWorkflow` and `rpc.exposedAgent`, which do; `checkWorkflowRunAccess` no longer checks `expose` itself.

**A run loads its owner's session every time it executes.** The run row holds the user id and nothing else. Each execution (the workflow body, each step, each child run, each resume) loads the session from `sessionStore` and runs the workflow's `auth`, scopes, feature flag and permissions against it, so a permission revoked while the run is in flight stops its next execution.

A run with an owner needs a `sessionStore`; without one it stops with `workflows that need a session require a sessionStore`. Use a store, for example `@pikku/better-auth`. A run with no owner, such as an `auth: false` workflow started by a schedule, needs none.

**Nothing checks a workflow on its behalf.** `checkWorkflowStart` is removed, and so is the `gate` option of `runPikkuFunc`. A start from a generated route or from `rpc.startWorkflow` records who started the run and hands over; the workflow judges its own `auth`, scopes, permissions and input when its function runs. Observable changes:

- A start the workflow refuses now answers 200 with a run id (or starts inline), and the run ends `failed` with the refusal. It used to answer 401, 403 or 422 and leave no run. `/run` surfaces the failure as an error.
- Reading a run answers 401 for a caller with no session on a workflow that wants one, 403 for another user's run, and 403 for an ownerless run unless the workflow is `auth: false`. The workflow's permissions are not run on reads and approvals; an approval is judged by the gate's `approvers`.

If you called `checkWorkflowStart` yourself, delete the call:

```ts
return rpc.startWorkflow('checkout', input)
```

Related changes:

- **`workflow.approval()` must declare `approvers`.** A missing `approvers` is now compile error PKU645. It used to default to `any`, which accepted an answer from anyone. Write `approvers: 'any'` to keep that gate open to any signed-in user.
- **`approvers: 'owner'` on a run with no owner** now refuses every user. Previously it accepted anyone.
- **The approve route** needs a session, also on an `auth: false` workflow, and honours the workflow name in its URL.
- **`assertWorkflowRunOwner` refuses a run with no owner.** If you call it yourself for internal readers, gate those with their own scope instead. `streamWorkflowRunStatus` now takes `workflowName` and `wire` in place of `session`.
- **The workflow, agent-thread, webhook-delivery and virtual-user read functions moved from `@pikku/addon-console` to `@pikku/addon-admin`**, because a deployed stage has those and no console. Call them as `admin:getWorkflowRuns`, `admin:getAgentThreads`, `admin:listWebhookDeliveries`, `admin:getVirtualUserRuns` and so on, with the scopes `admin:workflows:read|manage`, `admin:agents:read|manage`, `admin:webhooks:deliveries` and `admin:virtualUsers:read`, in place of the `pikku:console:*` ones. A project that opens these screens must wire `@pikku/addon-admin`. The console's `startVirtualUserRun` and `setVirtualUserSchedule` pass-throughs are deleted: call the host's own `startVirtualUserRun` and `setVirtualUserSchedule` functions directly.
- **The secret, variable, installed-addon, scorer and access functions moved from `@pikku/addon-console` to `@pikku/addon-admin`**, because a deployed stage has those and no console. Wire `@pikku/addon-admin` to call them. The host must supply `secrets` and `variables` (and optionally `metaService`, read only for an addon icon). The RPC names and scopes changed:

  | Was                          | Now                        | Scope                                                      |
  | ---------------------------- | -------------------------- | ---------------------------------------------------------- |
  | `console:secretGet`          | `admin:secretGet`          | `pikku:console:secrets:read` -> `admin:secrets:read`       |
  | `console:secretHas`          | `admin:secretHas`          | `pikku:console:secrets:read` -> `admin:secrets:read`       |
  | `console:secretSet`          | `admin:secretSet`          | `pikku:console:secrets:write` -> `admin:secrets:write`     |
  | `console:variableGet`        | `admin:variableGet`        | `pikku:console:variables:read` -> `admin:variables:read`   |
  | `console:variableSet`        | `admin:variableSet`        | `pikku:console:variables:write` -> `admin:variables:write` |
  | `console:getInstalledAddons` | `admin:getInstalledAddons` | `pikku:console:addons:read` -> `admin:addons:read`         |
  | `console:getAddonInstances`  | `admin:getAddonInstances`  | `pikku:console:addons:read` -> `admin:addons:read`         |
  | `console:getScorers`         | `admin:getScorers`         | none                                                       |
  | `console:getMyAccess`        | `admin:getMyAccess`        | none                                                       |

  `console:startVirtualUserRun` and `console:setVirtualUserSchedule` are deleted, not moved. The scopes `pikku:console:secrets:*`, `pikku:console:variables:*`, `pikku:console:virtualUsers:run` and `pikku:console:virtualUsers:schedule` are removed from the `pikku:console` tree. Grant `admin:secrets:*`, `admin:variables:*` and `admin:addons:read` instead; `ADMIN_SCOPE_TREE` in `@pikku/better-auth` gained the same three branches.

- **`/workflow-run/:runId/stream` is no longer generated by `scaffold.console`.** The stream is `admin:streamWorkflowRun`: set `"scaffold": { "admin": true }` in `pikku.config.json` and it is generated, together with `wireAddon({ name: 'admin', package: '@pikku/addon-admin', expose: true, globalSecrets: ..., globalCredentials: ... })`, as `workflowRunStream: { route: '/workflow-run/:runId/stream', method: 'get', sse: true, auth: true, func: ref('admin:streamWorkflowRun') }`. If you already wire `@pikku/addon-admin` by hand, set `globalSecrets` and `globalCredentials` (with reasons) on your `wireAddon`, as generated: without `globalSecrets`, `admin:secretHas` and `admin:secretGet` are refused with `Access denied to secret key` for every caller. Add the route yourself and leave `scaffold.admin` off: wiring it twice is a duplicate. It needs a session and the `admin:workflows:read` scope, which is console-style access to every run, ownerless ones included, not run ownership: grant it only to people who may see every run.
- **`pikku validate` exits with code 1** when it reports errors. CI that ignored these will start failing.
- **A route built for one agent cannot resume another agent's run.** `rpc.exposedAgent.resume` and `.approve` take the route's `expectedAgentName`; after the run's owner is checked, a run of a different agent answers 403 `This run does not belong to this agent`. `rpc.agent.resume`, `.approve`, `resumeAgent` and `resumeAgentSync` take no agent name: they check only the run's owner and the run's own agent's auth. The `agentApprove(name)` helper now calls `rpc.exposedAgent.approve`, so its agent must be `expose: true`.
- **A published addon** keeps its old meta until it is rebuilt, so its workflows stay open until then.

To find affected code, search for `pikkuWorkflowFunc`, `pikkuFlow`, `pikkuAgent(`, `rpc.startWorkflow`, `workflow.approval(` and `assertWorkflowRunOwner`, and run `pikku validate`.

### `pikku dev` and `pikku serve` read vault secrets over HTTP from a connection file

The vault client in `@pikku/cli` no longer talks to a unix socket. `PIKKU_VAULT_SOCKET` and `PIKKU_VAULT_TOKEN` are deleted and ignored, with no fallback. Set `PIKKU_VAULT_CONNECTION_FILE` to the path of a JSON file `{ "url": "http://...", "token": "..." }` (mode 0600). The CLI calls `POST /rpc/vault:secretGetOwn@v1` on that host with the token as a bearer; on a 401 or a connection error it re-reads the file once and retries, so a renewed token or a new host port reaches a running project. The client stays read-only.

To find affected setups, search for `PIKKU_VAULT_SOCKET` and `PIKKU_VAULT_TOKEN` in scripts and process managers.

### `pikku cloud report` is now `pikku report`, and findings are no longer anonymous

`pikku cloud report` is gone, with no alias. Use `pikku report`, with the same flags.

- Findings are kept in `.pikku/findings/` at the checkout root instead of `~/.pikkustudio/findings`. `PIKKUSTUDIO_FINDINGS_DIR` still overrides it. Anything already held in the old folder is not carried over.
- Logged out, findings stay on the computer and `--consent yes` sends nothing.
- Logged in, a yes or always sends them with the account token. Findings are not anonymous, and the consent question names the account.
- A failed write warns and exits 0. If `always` or `never` cannot be saved, it applies to that run only and the output carries a warning; set `PIKKU_REPORT` where the home directory is read-only.

### A bound `workflow.approval` is read into the graph, and can now fail it

`const decision = await workflow.approval(...)` used to be dropped from the workflow graph and `plannedSteps`. It is now a real step, so the rules a bare `await workflow.approval(...)` always followed apply to it too. Two forms that passed silently now fail `pikku all` with `PKU641`:

- `const { status } = await workflow.approval(...)`. Assign the outcome to a variable and read its properties.
- A `reason` the inspector cannot resolve, such as a variable computed from `data`. Write the reason as a literal or a template string.

Rewrite those forms as above. `pikkuWorkflowFunc` remains the default.

To find the affected code, run `pikku all` and look for `PKU641`.

### A `pikkuPermission` now refuses a call with no session

`pikkuPermission` used to be a pass-through, so its check ran with `session` undefined. It now behaves like `pikkuAuth`: with no session the check does not run and the call is refused with a 403. Inside the check `session` is always defined, and the check returns `true` or `false`. This also applies to the permission a `pikkuPermissionFactory` returns, including a plain function.

A check with no `skipWithoutSession` on a sessionless function is now the error `PKU587`, and `pikku all` fails on it. That covers `pikkuAuth` and `pikkuPermission`, directly on the function or through `addGlobalPermission`, which reaches every sessionless function, workflows included. Every function that can run with no session is sessionless, because a `pikkuFunc` already refuses that call before permissions run.

To fix it, choose one:

- The function really needs a session: use `pikkuFunc`, or `auth: true`.
- Anonymous callers should reach it: add `skipWithoutSession: true`. With no session the check is not called and counts as passing, in an OR key and in an AND array.

```ts
// before
addGlobalPermission([
  pikkuPermission(
    async (_services, _data, { session }) =>
      session === undefined || Boolean(session.userId)
  ),
])

// after
addGlobalPermission([
  pikkuAuth({
    skipWithoutSession: true,
    func: async (_services, session) => Boolean(session.userId),
  }),
])
```

Skipped means the call goes through. With no session the function itself decides what an anonymous caller may see, normally by limiting its query to public rows. A check that must look at the data of an anonymous caller cannot be a permission.

A scheduled task, queue worker or sessionless workflow step that has a permission and runs with no session used to run the check, and now fails with a 403 unless the check has `skipWithoutSession`. A global permission applies to the workflow orchestrator and step workers too.

`skipWithoutSession` goes on the `pikkuPermission` or `pikkuAuth` inside a `pikkuPermissionFactory`: the factory takes no options.

To find the affected code, run `pikku all` and look for `PKU587`.

### A `pikkuPermission` that never uses its data is reported as PKU586

A `pikkuPermission` written inline is now reported as `PKU586` when it has no data parameter, the parameter starts with `_`, or the parameter is never referenced. `pikku all` warns and still builds. Under `pikku all --strict-meta` it is a critical and the build fails.

`pikku validate --strict --codegen` now runs codegen with `--strict-meta`, so it fails on `PKU586`, and also on an agent tool with no description, which it did not check before.

Replace the permission with `pikkuAuth`, whose handler takes the services and the session:

```ts
// before
export const isAdmin = pikkuPermission(
  async (_services, _data, { session }) => session?.role === 'admin'
)

// after
export const isAdmin = pikkuAuth(
  async (_services, session) => session.role === 'admin'
)
```

`pikkuAuth` refuses a caller with no session without running the check. If that call has to go through, such as on a route with `auth: false`, use `pikkuAuth({ skipWithoutSession: true, func: ... })`. See the section below.

A permission that reads a wire other than `session`, such as `functionId`, is not reported, because `pikkuAuth` is not given the wire.

`pikku new permission` now scaffolds a `pikkuAuth`.

To find the affected code, run `pikku all` and look for `PKU586`.

### `x-request-id` is replaced by `traceparent`

Pikku now uses W3C trace context. An HTTP request's `wire.traceId` is 32 lowercase hex, and `wire.trace` adds `spanId`, `parentSpanId` and `sampled`. `errorId` in error responses has the same format.

- `x-request-id` is no longer read or sent, and `CF-Ray` no longer sets the trace.
- `generateRequestId` is removed from the `fetch` and `fetchData` options. The `traceId` option accepts only 32 lowercase hex; anything else logs a warning and is ignored.
- `DeploymentService.invoke` and `buildMeshHeaders` take a `traceparent` string as their last argument instead of a trace id.
- An inbound `traceparent` on public HTTP is ignored unless you pass `trustInboundTraceparent: true`. Mesh calls keep their trace through `pikkuMeshAuthMiddleware`. A remote addon host needs the option to continue its consumer's trace.

To find affected code, search for `x-request-id`, `generateRequestId`, `cf-ray` and custom `DeploymentService` implementations.

### Jobs and workflow runs carry `traceparent`

A job, a scheduled task and a workflow run now stay on the trace that started them. `wire.traceId` on those wires is 32 lowercase hex, not `q-<id>` or `cron-<id>`, and every wire has `wire.trace`.

- `runQueueJob` no longer takes `traceId`; set `job.traceparent`. `runScheduledTask` takes `traceparent`.
- `RemoteQueueJobData` and `RemoteScheduledJobData` take `traceparent` instead of `traceId`. A sender that used `traceId` as the job id must send `jobId` as well.
- A custom `QueueService` must carry `JobOptions.traceparent` and set `QueueJob.traceparent`. A custom `SchedulerService` takes `traceparent` as the last argument of `scheduleRPC`.
- BullMQ and pg-boss store a traced job as `{ __pikkuTraceparent, data }`. `job.data` is unchanged, and old jobs still parse. Code reading Redis or the pg-boss tables directly sees the wrapper.
- `WorkflowRunWire` gains `traceparent`, and `createRun` sets it when the wire has none. No schema change: stores keep `wire` as it is.

To find affected code, search for `traceId` passed to `runQueueJob`, `runScheduledTask`, or a remote job body, and for custom `QueueService` and `SchedulerService` implementations.

### Every wire is traced, and channel RPC carries `traceparent`

Channels, agent tools, MCP, CLI, triggers, webhook sources, gateways and `runRpc` now have a W3C `wire.traceId` and `wire.trace`. A wire that reaches `runPikkuFunc` without one becomes the root of a new trace.

- `ChannelRPCRequest.traceId` is now `traceparent`. `createChannelRPCResponder` ignores it unless you pass `trustInboundTraceparent: true`, and a capability then gets it as a second argument, `{ traceparent }`.
- `channelHandler.trace` is new. A custom channel handler that does not extend `PikkuAbstractChannelHandler` should accept it.
- `schedulerService.scheduleRPC` and `webhookService.send` called from a function are stamped with its trace. `SendWebhookInput` gains `traceparent`.
- `IncomingWebhookService.accept` takes `traceparent`, and `enqueue` takes it as a second argument. A subclass that overrides either must pass it on.
- `dispatchWebhookSourceJob` takes the worker's wire as a second argument. Run `pikku` to regenerate the webhook source worker.
- `runRpc` on Cloudflare workers takes `traceparent` as a third argument, and starts a new trace without one.
- A serverless channel is one trace, like a local one. `Channel` gains `traceparent`: a custom `ChannelStore` must keep it in `addChannel` and return it from `getChannel`. The Kysely `channels` table gains a `traceparent` text column:

  ```sql
  ALTER TABLE channels ADD COLUMN traceparent TEXT;
  ```

To find affected code, search for `traceId` on a channel RPC frame, and for overrides of `accept` or `enqueue`.

### A job's `pikkuUserId` reaches the worker on every adapter

BullMQ, pg-boss and SQS dropped `JobOptions.pikkuUserId`, and the Azure and Cloudflare consumers ignored it. A job signed by `SignedQueueService` now runs as that user on all of them: the worker gets `wire.pikkuUserId` and the user's stored session where it had neither. Graph child runs and Cloudflare step workers keep the run's user the same way.

Check a worker that relied on running with no session, and any `pikkuUserId` you pass today, since it now takes effect. A job that is unsigned, forged or signed for another queue or payload still runs as nobody.

- BullMQ and pg-boss store the claim as `__pikkuUserId` in the payload envelope. Jobs already queued still parse.
- `SQSQueueService` from `@pikku/lambda` now sends the job's data as the message body, where it sent `{ id, queueName, data, pikkuUserId }`. Workers used to receive that whole object as their data, so remove any code that unwraps it. Drain the queue before deploying.
- `wrapJobTrace` takes `pikkuUserId` as a third argument, and `unwrapJobTrace` returns it.
- `RemoteQueueJobData` gains `pikkuUserId`. Run `pikku` to regenerate the remote job schemas, which also stops `traceparent` being stripped from remote queue jobs and scheduled tasks.

### Workflow runs are recovered after a restart

`pikku dev` and `pikku serve` now sweep for work a dead process left behind, at startup and every 30s. A run that was left `running` by an earlier crash resumes on the next start.

- A step caught in flight runs again, as a new attempt with the same `invocationId`. Make its side effects idempotent on `invocationId`.
- A step that runs out of attempts this way fails with `WorkflowStepLeaseExpiredError`. That includes `retries: 0`, so such a step fails at the first restart that catches it in flight.
- A sleep keeps its original deadline, and one that is overdue wakes at once.
- Set `workflow.recovery: false` in your config to turn it off, or tune `intervalMs`, `stalledAfterMs` and `undispatchedAfterMs`.
- Hosts that do not run `pikku serve` call `workflowService.startRecovery()` once the queue is consuming, or `recoverWorkflows()` from a scheduled task.
- A custom `KyselyWorkflowService` subclass needs nothing. Any other store overrides `findScheduledSteps` to have its sleeps recovered.
- `CoreConfig.workflow` is now `Partial<WorkflowServiceConfig>`. No schema change.

### Inline workflow steps get one more attempt

`retries: N` now means N+1 attempts everywhere, which is what a queued step always did. An inline step used to get N attempts, or one when `retries` was 0, so `retries: 1` never retried.

- This covers steps in an inline run, compensation steps run inline, RPC steps that are not `workflowQueued`, and function steps (`workflow.do('Name', fn, options)`) in a queued run. Scenario steps with `retries` set are covered too.
- `retries: 0` still means one attempt. Inline graph nodes already counted this way and do not change.
- Defaults do not change, so a step that declares no retries gets one more attempt too: 6 instead of 5 with `DEFAULT_STEP_RETRIES`, or your `workflow.retries` config plus one for a function step.
- A step that failed once on `retries: 1` may now succeed, and its side effects run one more time. Make them idempotent on `invocationId`, and lower `retries` by one wherever you counted on the old total.

To find affected code, search for `retries:` in your workflows.

### `pikku verify` is now `pikku validate`

The `pikku verify` command is gone. `pikku validate` runs what it ran, and runs the type-checks by default.

| Before                         | After                                      |
| ------------------------------ | ------------------------------------------ |
| `pikku verify`                 | `pikku validate --codegen`                 |
| `pikku verify --skipCodegen`   | `pikku validate`                           |
| `pikku verify --skipTypecheck` | `pikku validate --skipTypecheck --codegen` |
| `pikku verify --skipFrontends` | `pikku validate --skipFrontends --codegen` |
| `pikku verify --strict`        | `pikku validate --strict --codegen`        |

Three things change for anyone who already ran `pikku validate`:

- It exits non-zero on any error. It used to print the errors and exit 0, so a script that relied on that now stops.
- It type-checks the backend as well as the frontends, and runs the correctness checks `verify` had, so a project that passed may now report errors. `--skipTypecheck` now skips every type-check, not only the frontend one.
- `--json` prints the report as one line on stdout.

Codegen is opt-in: `validate` checks the tree as it stands unless you pass `--codegen`. `PKU563` comes from codegen, so it needs that flag.

The `@pikku/code-edit/verify` library, `console:runVerify` and the recorded last-run file are unchanged.

### `pikku deploy` respects `deploy.defaultProvider`, and a failed apply fails

`deploy plan` and `deploy apply` without `-p` now use `deploy.defaultProvider`. They always used cloudflare before, whatever the config said, so a project that sets the key and relied on that needs `-p cloudflare`.

`deploy apply` exits non-zero when the deploy fails. It used to log the errors and exit 0.

`deploy apply --runtime <name>` is a real option, and is refused unless the provider supports that runtime. It used to be ignored as an unknown option. `-p standalone --runtime bun` works as it did, and `--runtime node` now stops the deploy.

### `pikku validate --codegen` fails on an app function nothing uses

An app function that is not wired, exposed or called by name is now reported as `PKU563` at `error` severity. `pikku all` still builds, but `pikku validate --codegen` fails. Addon functions are never checked. Workflows are checked too: a workflow that is not wired, exposed or started by a literal name (`rpc.startWorkflow`, `workflowService.startWorkflow` / `runToCompletion`, `rpc.invoke`, a workflow step) is reported.

To fix it, use the function or mark it `disabled: true | 'reason'`, which leaves it out of the build. A reference to a disabled function fails the build with `PKU562`. See [`disabled-functions.md`](./disabled-functions.md).

To find the affected functions, run `pikku all` and look for `PKU563`.

A string `disabled` on a wiring (`wireHTTP({ disabled: 'reason', ... })`) now disables it, the same way `disabled: true` already did.

### `pikku validate --strict` fails on a project in the wrong layout

`pikku validate` now checks every app project's layout. Each finding is a warning, and an error under `--strict`:

| Finding                        | Reported when                                                                                                                                                                                                                                                                               |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `layout-config-not-at-root`    | `pikku.config.json` is inside a package (a directory with its own `package.json`) below a workspace root, and that workspace holds no other project                                                                                                                                         |
| `layout-config-duplicate`      | another file named exactly `pikku.config.json` is below the config (addons, `node_modules` and dot-directories such as `.pikku` are skipped)                                                                                                                                                |
| `layout-db-in-package`         | the base package has a `db/` and there is none at `<rootDir>/db`                                                                                                                                                                                                                            |
| `layout-pikku-import-not-root` | a `#pikku/*` entry in the `paths` of the tsconfig that governs a package (its own or the nearest one above it) or in its `package.json` `imports` points at a `.pikku` other than the one beside `pikku.config.json`, or, in a base with its own config, other than the base's own `.pikku` |

The layout they enforce: `pikku.config.json` and `db/` at the project top level, generated output in `<config dir>/.pikku` (the main package has its own config, so its own `.pikku`, which its `package.json` `imports` name), and the code in the project's `main` package, whatever it is called. To fix a project that moved them into its functions package, move them back to the top level, rewrite the config's paths relative to it, and point `#pikku/*` at `<top level>/.pikku` (for example `"#pikku/*": ["../../.pikku/*/index.ts"]` in `packages/functions/tsconfig.json`).

To find the affected projects, run `pikku validate` and look for findings whose id starts with `layout-`.

#### A functions package below the config maps `#pikku/*` with tsconfig paths

This is for a package with no `pikku.config.json` of its own. A base has one, so its `#pikku/*` resolves through its own `package.json` `imports` to its own `./.pikku` (`"#pikku/*": "./.pikku/*/index.ts"`), and `layout-pikku-import-not-root` accepts that.

With `pikku.config.json` at the workspace root and the code in `packages/functions`, the generated output is `<root>/.pikku`, and `package.json` `imports` cannot reach it: Node refuses an `imports` target outside the package (`../../.pikku/*`). Map it with `compilerOptions.paths` in the tsconfig that governs the package instead (the root `tsconfig.json` when the package has none of its own). tsc, bun, tsx and the esbuild deploy bundler all resolve it:

```json
"paths": {
  "#pikku/*.js": ["./.pikku/*.ts"],
  "#pikku/*": ["./.pikku/*/index.ts"]
}
```

Then delete the `#pikku` entries from `packages/functions/package.json` `imports`, delete any committed `packages/functions/.pikku` symlink, and change relative imports through it (`'../.pikku/secrets/pikku-secrets.gen.js'`) to `'#pikku/secrets/pikku-secrets.gen.js'`.

`layout-pikku-import-not-root` now reads the governing tsconfig and flags a package-level `./.pikku` mapping, which is what the symlink workaround declared. The Studio Cloud checks `functions-pkg-missing-pikku-import` and `functions-pkg-missing-pikku-wildcard-import` now accept the two keys from tsconfig `paths` as well as from `imports`. To find affected projects, run `pikku validate` and look for `layout-pikku-import-not-root` on a package below the config.

### `pikku meta context` prints a short map

`pikku meta context` now prints a short plain-text map of the project, one line per function. Anything reading its output should add `--json` or `--full`, which still print the `meta-context.v1` document unchanged.

### A cast around a service factory fails the build

A factory export wrapped in a cast (`as`, `<T>`) or a non-null assertion (`!`) now fails `pikku all` with `PKU564`. `satisfies` and parentheses are not casts: a factory inside them is read through and registered as before. That covers `pikkuServices`, `pikkuAddonServices`, `pikkuWireServices`, `pikkuAddonWireServices`, `pikkuConfig`, `pikkuAddonConfig` and `pikkuServerLifecycle`:

```ts
// Before: built, but the factory was never registered. An addon written this
// way generated no pikku-package.gen.ts, and its workflows failed at runtime
// with WorkflowNotFoundError.
export const createSingletonServices = pikkuAddonServices(
  async (config, services) => ({ ... })
) as unknown as CreateSingletonServices<Config, SingletonServices>

// After: export the call itself, and fix the type mismatch the cast hid.
export const createSingletonServices = pikkuAddonServices(
  async (config, services) => ({ ... })
)
```

The cast was usually there because the generated `pikku-package.gen.ts` did not type-check: core typed the slot every addon's factory is registered in against `CoreConfig` and `CoreSingletonServices`, which refused an addon `Config` with required fields or services narrowing a core one. That slot is now typed loosely (core), so removing the cast is enough for that case.

To find the affected code, run `pikku all` and look for `PKU564`. The message names the export and its file and line. See [`service-factories.md`](./service-factories.md).

### A computed rpc name fails the build

`rpc.invoke`, `rpc.mesh` and `rpc.startWorkflow` with a name the inspector cannot read as a string literal now stop the build with `[PKU941]`. It used to be a warning. The deploy planner binds units and bundles workflows from the literal names, so a computed name fails at runtime with "No service binding" or "Workflow not found". A `const` whose type is one string literal (`const NAME = 'billing:charge'`) is accepted and recorded like a literal. Generated `.gen.ts` files are exempt for `startWorkflow`, as before.

- Write the literal name, or a `const` holding it. To pick between several targets, branch and call each with its own literal.
- There is no opt-out.

To find affected code, search for `rpc.invoke(`, `rpc.mesh(` and `rpc.startWorkflow(` with a variable or template as the first argument, or run `pikku all` and read `PKU941`.

### A wire passed to another function fails the build

A Pikku function that hands the wire itself to a function declared outside it now stops the build with `[PKU942]`. The wire is the `wire` object, or one of its capability members: `rpc`, `channel`, `http`, `queue`, `scheduledTask`, `workflow`, `graph`, `mcp`, `cli`, `trigger`, `gateway`, and the session and credential accessors (`setSession`, `getCredential` and the rest), including a destructured or `const`-aliased copy. It is refused as an argument to a call or `new`, directly or carried inside an object, array, spread, ternary, `??`/`||` or template that is itself the argument. The wire stays bound to the function: what an outside callee does with it is invisible to the inspector, so no gate, deploy plan or `pikku graph` edge accounts for it. This replaces the old warning that only covered `rpc`.

A wire is matched by symbol, not by name: a local variable or parameter that happens to be called `rpc` or `wire` is not one.

Not refused:

- A closure that only calls the wire: `Promise.all(items.map((i) => rpc.invoke('a', i)))`, `setInterval(() => rpc.invoke('b'))`. The wire is the callee there. If the closure hands the wire to another call, that inner call is judged by the same rule.
- A method of the wire itself, `rpc.invoke(...)` and `wire.http.response.json(...)`.
- A callee declared inside the function body: a nested function, a `const` holding an arrow, a method of a local object, an inline function called in place (`const run = (r) => r.invoke('x'); run(rpc)`). The wire stays bound to the function. The local function's parameter is then the wire, so a forward to an outside helper is refused at that inner call.
- Data read from a wire, which includes the session (`wire.session.userId`), `workflowStep`, `logger` and `traceId`, and the data fields of a capability: `http.request` and `authInfo`, `channel.channelId`, `openingData` and `state`, `rpc.depth`.
- Services and plain data passed as arguments.
- A callee declared in a `@pikku/*` package other than your own project, for example the workflow service's `runToCompletion(name, data, rpc)`. The test is where the callee is declared, found with the type checker, not its type: a project function that takes `Rpc` or returns a framework type gets no exemption. A callee that cannot be resolved (an `any` value, a call result, `obj['run'](rpc)`) is refused. A project wrapper around a framework method is refused at its call site, because the wrapper takes the wire as an argument.
- Generated `.gen.ts` files.

Data is told from capability by name, not by type: a member chain after a capability key is data only when its first member is one of the fields listed above. Any other member (`wire.http.response`, `rpc.invoke` as a value) is still the capability. So `helper(wire.http.response)` is refused, and a new data field on a capability object is refused until added to that list.

There is no escape analysis. Returning a wire, storing it in module or global state, capturing it in a class, returning a closure that captures it, passing it into a callback parameter, or carrying it through an alias that is not a direct `const` copy is not detected.

Migrating:

- Make the `rpc` and `session` calls in the handler, or in a function declared inside it, and pass the result (plain data) to the outside callee.
- There is no opt-out.

To find affected code, run `pikku all` and read `PKU942`.

### A computed workflow step name fails the build

In a workflow, `workflow.do(name, rpcName, ...)` and `workflow.expectEventually(...)` with an rpc name that is not a string literal, or a `const` of one, now stop the build with `[PKU943]`. A template string such as `` `step:${id}` `` counts as computed. The step would be missing from the workflow graph, so it cannot be replayed, migrated or found by `pikku graph`. A workflow that the DSL extractor already refuses (`PKU641`) is not reported twice. Pass a literal, or branch and call each step with its own literal. There is no opt-out.

### A `pikkuWorkflowFunc` body with a construct the graph cannot show fails the build

The body of a `pikkuWorkflowFunc` is analysed into a graph, but it runs again on every replay. Some constructs were dropped from the graph without a word while still running, so Studio and `pikku graph` showed a different workflow from the one that executed. They now stop `pikku validate` and `pikku all` with `[PKU641]`:

- `forEach`, `reduce` and a bare `map` whose callback calls a workflow step, or that stands alone as a statement. Use `for (const x of data.items)` (sequential) or `await Promise.all(data.items.map((x) => workflow.do(...)))` (parallel). A `map` that only reshapes data and is not a step (`const ids = data.items.map((i) => i.id)`) is still fine.
- A ternary (`a ? b : c`) anywhere in the body. Use `if`/`else`, which becomes a branch step, or compute the value inside a step function.
- A `Promise.all(x.map(...))` that does not match the parallel fanout shape. The array must be a data array (`data.items`, not `data.items.filter(...)`), the callback an inline arrow with a plain item parameter, and its body a flat list of `workflow.do` steps. The message says which part did not match. A nested `Promise.all` or a `switch` per item belongs in a pikku function the workflow calls as a step, or in a child workflow started per item.

The same check rejects what replay would repeat: `Date.now()`, `new Date()` with no arguments, `Math.random()`, `crypto.randomUUID()` (and a bare `randomUUID()`), and `await` of any call that is not a workflow call, such as `await rpc.invoke(...)` or `await someHelper()`. Move the work into a step function and call it with `workflow.do`; `await rpc.invoke('x', input)` becomes `await workflow.do('Step name', 'x', input)`. An id built from `Date.now()` should come from the workflow's own data.

Scenarios are held to the same rules. To find affected workflows, run `pikku all` and read `PKU641`. There is no opt-out.

### A `pikkuFlow` the compiler cannot read fails the build

A graph used to be compiled with whatever the extractor could read, and the rest was dropped without a word: a node with a computed function name, a `config` entry for a node that is not in `nodes`, an option it did not know, a `next` that pointed nowhere. `pikku validate` and `pikku all` now stop with `[PKU646]`, one line per problem naming the node and the key. These now fail:

- A `nodes` entry that is a spread, shorthand or method, a key that is not a plain name, or a function name that is not a string literal.
- A `config` entry for a node that is not in `nodes`, or one that is not an object literal.
- An option other than `next`, `recover`, `compensate`, `input`, `forEach`, `mode`, `retries`, `retryDelay` and `notes`. This includes `onError`, which was removed in favour of `recover`: write `recover: 'handlerNode'` (or `'ignore'`) instead of `onError: 'handlerNode'`.
- A value the compiler cannot represent: `compensate` other than `false`, a `retries`, `retryDelay`, `mode` or `notes` that is not a literal, an `input` that is not an arrow function returning an object of literals and `ref`, `template` or `item` calls, or a `forEach` that is not a node id or an arrow returning a `ref`.
- A `next` or `recover` target that is not a node of the graph, and a `template('$0-$1', [...])` placeholder with no matching argument.
- A top-level key other than `name`, `description`, `tags`, `notes`, `expose`, `auth`, `disabled`, `nodes` and `config`, or a `name` that is not a string literal.

To find affected graphs, run `pikku all` and read `PKU646`. There is no opt-out.

### An `invokes` or `startsWorkflows` name that does not exist fails the build

After the whole project is inspected, every literal name a function passes to `rpc.invoke`, `rpc.mesh` or `rpc.startWorkflow` must exist, or the build stops with `[PKU944]`. A plain name must be a function, an rpc name (internal, exposed or remote), a workflow or a graph workflow. A name `ns:fn` must be exposed by the addon wired as `ns`. If `ns` is wired but its metadata is not available (the addon is not installed or built), the name cannot be checked and is skipped; if `ns` is not wired, it is refused. An addon package is not checked at all: what it invokes may be provided by the app that wires it. The check does not run in the setup-only pass.

Fix the name, or wire the addon that provides it. There is no opt-out.

### Direct `fs`, `process.env`, `child_process` and `process.argv` use fails validate

Four lint keys are on by default at `error`. They apply to Pikku apps and addons, not to library packages: a library or developer-tool package that `pikku validate` checks and cannot meet a key sets that key to `"off"` in its `pikku.config.json`. A project that sets nothing is enforced. All are enforced by the app's own oxlint, which `pikku validate` already requires and runs; `pikku enable lint` writes the rules.

| Key                            | lint rules required                                                                                                                                                                                                                             | Use instead                                                                      |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `lint.enforceContentService`   | `no-restricted-imports` on `fs`, `node:fs`, `fs/promises`, `node:fs/promises`, `fs-extra` and `graceful-fs` (type-only imports allowed), and `typescript/no-require-imports`                                                                    | the `content` service: keyed, project-scoped, signed reads and writes            |
| `lint.enforceVariablesService` | `no-restricted-properties` on `process.env`                                                                                                                                                                                                     | the `variables` service for non-secret values, the `secrets` service for secrets |
| `lint.enforceSupervisor`       | `no-restricted-imports` on `child_process`, `node:child_process`, `execa`, `cross-spawn` and `shelljs` (type-only imports allowed), `typescript/no-require-imports`, and `no-restricted-properties` on `Bun.spawn`, `Bun.spawnSync` and `Bun.$` | the Supervisor, which owns the process, its lifecycle and its output             |
| `lint.enforceCliCommands`      | `no-restricted-properties` on `process.argv`, `Bun.argv` and `Deno.args`, and `no-restricted-imports` on `commander`, `yargs`, `minimist` and `parseArgs` from `node:util` (or `util`)                                                          | a `pikku` CLI command, which receives typed input                                |

`lint.enforceSupervisor` and `lint.enforceCliCommands` are new. `lint.enforceVariablesService` changed rule: it required `node/no-process-env` with the `node` plugin, which reports `process.env.X` but not `{ ...process.env }` or `const { env } = process`. It now requires `no-restricted-properties` on `process.env`, which reports all three. `node/no-process-env` no longer satisfies the key. An app with a config that was valid yesterday therefore fails `pikku validate` with `lint-enforce-variables-service`, `lint-enforce-supervisor` and `lint-enforce-cli-commands`. Run `pikku enable lint`: it adds the missing `no-restricted-imports` paths and `no-restricted-properties` entries, keeps the entries you already have, removes a `node/no-process-env` set to `"error"` (it would report every site twice) and adds an `overrides` entry. Or set the key to `'off'`.

Several keys share `no-restricted-imports` and `no-restricted-properties`; there is one value for each rule in the config, holding every entry (every `paths` entry in the one options object, one object per restricted property). A path restricted only for other names (`{ "name": "node:util", "importNames": ["promisify"] }`) does not count for `parseArgs`. A rule shared by keys at different levels runs at the stricter level.

When a rule is missing or below the key's level, validate reports `lint-enforce-content-service`, `lint-enforce-variables-service`, `lint-enforce-supervisor` or `lint-enforce-cli-commands`; each use in the source is reported as the lint finding (`lint-no-restricted-imports`, `lint-no-restricted-properties`, `lint-typescript-no-require-imports`). `pikku enable lint` and `create-pikku` write an `overrides` entry that turns the policy rules off for `**/start.ts`, `**/server.ts`, `**/bin/**`, `**/scripts/**`, `**/artifacts/**`, `*.test.*` and `*.spec.*`. There is no exemption for services directories. Exempt one line with a plain oxlint comment, which works in `.ts` and `.tsx` and for each of these rules:

```ts
// eslint-disable-next-line no-restricted-properties -- bootstrap reads the port before services exist
const port = process.env.PORT
```

Not caught: access through an alias (`const b = Bun; b.argv`), string-indirected imports, and the `Bun.file` / `Deno.readFile` file APIs. Caught: `globalThis.process.env`, `globalThis.process.argv`, `globalThis.Bun.argv`, `globalThis.Bun.spawn` (and `spawnSync`, `$`), `globalThis.Deno.args`, the same through `global` and `self` (`global.process.env`, `self.Bun.spawn`, `global.Deno.args`), `process['env']`, `process?.argv`, `(process as any).argv`, `const { env } = process`, `export { x } from 'node:child_process'` and `import x = require('child_process')`. A `require()` of a listed module is reported by `typescript/no-require-imports`, not by `no-restricted-imports`.

bun lint cannot match a dotted object such as `globalThis.process`. The `globalThis`, `global` and `self` forms are therefore restricted as whole properties: `globalThis.process`, `global.process`, `self.process`, and the same for `Bun` and `Deno` (`globalThis.process.cwd()` and `typeof self.Bun` are reported too, and plain `process.cwd()` is not). A config written before this change reports `lint-enforce-variables-service`, `lint-enforce-supervisor` and `lint-enforce-cli-commands` until `pikku enable lint` adds the entries.

To relax a key for the whole project, set it to `'warn'` or `'off'`:

```json
{
  "lint": {
    "enforceContentService": "off",
    "enforceVariablesService": "warn",
    "enforceSupervisor": "off",
    "enforceCliCommands": "off",
    "enforceThrowingQueries": "off"
  }
}
```

`pikkuConfig()` runs before any service exists, so a `process.env` read there is flagged too. Read the value through the `variables` argument instead: `pikkuConfig(async (variables) => ({ port: Number(variables?.get('API_PORT') ?? 4003) }))`. Every host passes one (Cloudflare, Lambda and Azure from their bindings, the CLI runner), and `pikku serve`, `pikku dev` and the `pikku db` commands now do too; before, they called `createConfig()` with no argument. Note `variables.get` parses JSON, so a port can arrive as a number: coerce it. Tools that read a developer's project files, environment or command line, or start processes (CLIs, addons that edit a checkout, test harnesses), should set the relevant key to `'off'`.

To find the affected code, run `pikku validate`. Each finding names the file and line.

### A missing row is thrown by the query, not by the next line

`lint.enforceThrowingQueries` (default `'error'`) requires `pikku/prefer-execute-take-first-or-throw` from the `@pikku/cli/lint` JS plugin, listed in the config's `plugins`. It reports `executeTakeFirst()` followed at once by `if (!row) throw ...`; write `executeTakeFirstOrThrow(() => ...)` instead. It has no autofix. It matches the method name, whatever library the object comes from, and an error that reads the row is not reported. Run `pikku enable lint` to add it, or set the key to `'off'`. The app needs `@pikku/cli` resolvable from the directory of its lint config.

### Three rules for function bodies

The `@pikku/cli/lint` plugin has three more rules, each under its own key, all defaulting to `'error'`. They look only at code written inside a function's handler.

| Key                          | Reports                                                                   | Write instead                                        |
| ---------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------- |
| `lint.enforceTypedErrors`    | `new Error` thrown from a function, or made for `executeTakeFirstOrThrow` | a typed error from `#pikku/error`                    |
| `lint.enforcePermissionGate` | `new ForbiddenError` thrown from a function                               | a `permissions` check                                |
| `lint.enforceNoSessionGuard` | `if (!session) throw` in a `pikkuFunc`, which always has a session        | nothing; or `pikkuSessionlessFunc` if it is optional |

The session rule covers `pikkuFunc` only: a `pikkuListFunc` or `pikkuSubscribeFunc` can be public, and then a guard there is a real check. Keep it.

They do not see a handler declared apart from its `pikku*Func` call, an error built first and thrown later, an error caught and thrown again, or anything in `pikkuVoidFunc`. A permission may throw its own `ForbiddenError` to keep a specific message. Where a check cannot run before the function, disable the rule on that line with a reason. Run `pikku enable lint`.

### Function style in Bun lint

Run `pikku enable lint` after updating `@pikku/cli`. New projects get these rules automatically. The `lint.enforceFunctionStyle` setting defaults to `"error"` and also accepts `"warn"` or `"off"`.

- `pikku/export-const-arrow` expects `export const load = async () => { ... }` for exported functions. Keep generators, overloads and class methods. Check hoisting, `this` and `arguments` when converting a declaration.
- `pikku/function-spacing` requires a blank line between adjacent functions, class methods and steps with inline callbacks such as consecutive `filter` and `map` assignments. Run `bun lint --fix` to insert missing blank lines.

### Screens are made of components

The `@pikku/cli/lint` plugin checks that screens compose the app's component library. Run `pikku enable lint` to add the rules.

| Key                     | Default   | Reports                                                                                                                                                                                                                                   |
| ----------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lint.enforceBlocks`    | `'error'` | a control made by hand: `<button>`, `<input>`, `<select>`, `<textarea>`, `<table>`, `<dialog>`, `<details>`, `<progress>`, `<meter>` (`pikku/no-raw-control`), and an `own-part:` comment that excuses nothing (`pikku/no-idle-own-part`) |
| `lint.enforceBlockLook` | `'warn'`  | an element with its own `className` or `style`, or with spread props that can hide one, and a library component whose look is changed through them (`pikku/no-own-look`)                                                                  |

A part the library cannot make says why on the line above it. The reason covers the look of everything inside that element; a control inside it needs its own. A comment with no reason is refused.

```tsx
// own-part: the bar is the step's length in time, which no component draws
<div className="h-2 bg-ink" />
```

The comment stands on a line of its own above the element, or above the statement or JSX expression that comes down to it, such as `{open && (`.

The rules are off in `**/components/ui/**`, in stories and in tests. A library component is one imported from a `components/ui` folder. Name another library in the config's settings, and switch the rules off in its own source with an `overrides` entry:

```json
{ "settings": { "pikku": { "blocks": ["@acme/ui"] } } }
```

A component may still be placed with layout classes such as `mt-4` or `w-full`. Not caught: a class held in a variable, props spread onto a library component, and an element made with `createElement`.

To adopt the rules in an app that already has hand-made parts, run `bun lint --suppress-all` once. It records today's errors for each file in `eslint-suppressions.json`, and a count that grows fails. A count that falls fails too, until `bun lint --prune-suppressions` lowers it, so run that after replacing a part. Warnings are not recorded: set `pikku/no-own-look` to `"error"` first to have them counted.

`pikku validate --explain` prints every reason, by file, for a review to question. It runs no checks. While developing, the `ownParts()` Vite plugin keeps the same list in `.pikku/own-parts.md`:

```ts
import { ownParts } from '@pikku/cli/vite'

export default defineConfig({ plugins: [ownParts({ dirs: ['src'] })] })
```

### `@ts-ignore`, `any` and a blanket lint disable fail validate

`pikku validate` requires three more lint rules at `error` in every project, whatever `lint.strict` says: `typescript/ban-ts-comment`, `typescript/no-explicit-any` and `unicorn/no-abusive-eslint-disable`. Each one is a way to switch the type checker or the linter off from inside the code: `// @ts-ignore` and `// @ts-nocheck` hide a type error, `any` turns checking off for a value, and an `eslint-disable` / `eslint-disable` comment naming no rule turns every rule off, the required ones included.

- **Config:** a config without them reports `lint-rule-missing`. So does an `overrides` entry that lowers one of them for any files, tests included, and an option that keeps a rule on while letting its case through: `ts-ignore` or `ts-nocheck` other than `true`, `ts-expect-error: false`, or `ignoreRestArgs: true` on `no-explicit-any`. Run `pikku enable lint` to add the rules and the plugin and remove those options.
- **Code:** each use is reported as `lint-typescript-ban-ts-comment`, `lint-typescript-no-explicit-any` or `lint-unicorn-no-abusive-eslint-disable`. Fix the type error rather than hiding it; where a line genuinely cannot type-check, `// @ts-expect-error -- reason` is allowed and fails once the error is gone. Replace `any` with the real type, a generic, or `unknown` narrowed where it is read (`catch (e: any)` becomes `catch (e)`), not with `as never` or `as unknown as T`. Name the rule in a disable comment: `// eslint-disable-next-line <rule> -- reason`.
- **Not covered:** a disable comment that names one of these rules (`// eslint-disable-next-line typescript/no-explicit-any`) is still accepted, and generated output (`*.gen.ts`, `.pikku/`, the scaffold directory) is not linted.
- **Strict preset:** `typescript/no-explicit-any` moves from `warn` to `error` there too.

To find affected code, run `pikku validate`.

### The CLI runs on Bun only

`pikku` needs Bun 1.5 or later. Install it from https://bun.sh, or run `bun upgrade`. Started on Node, for example by `npx pikku`, it re-runs itself on Bun, so scripts keep working wherever `bun` is on PATH. Where it is not, such as a Node-only CI image, install Bun first.

- **Your app can still run on Node.** The Pikku libraries and the servers you deploy are unchanged.
- **Bundling:** a project that ran the CLI on Node without setting `deploy.bundler` was bundled with esbuild, and is now bundled with Bun. Set `"deploy": { "bundler": "esbuild" }` to keep esbuild.
- **WebSockets:** `pikku dev` and `pikku serve` no longer use `@pikku/ws` and `ws`. The `websocket-deps-missing` finding is gone.
- **Your config and services are loaded by Bun**, not by `tsx`.

### Lint is `bun lint`, configured in `bunfig.toml`

Run `pikku enable lint`. It writes the `[lint]` section of `bunfig.toml` and points your `lint` script at `bun lint`. Then delete `.oxlintrc.json`, any ESLint config, and the `oxlint` and `oxlint-tsgolint` dependencies: while one of them exists, `bun lint` ignores the rules in `bunfig.toml`, and `pikku lint` reports `lint-config-overridden`. Carry your own rules into `bunfig.toml`.

What was named after oxlint is now named after lint, with no alias:

| Before                                                | Now                        |
| ----------------------------------------------------- | -------------------------- |
| `pikku enable oxlint`                                 | `pikku enable lint`        |
| `@pikku/cli/oxlint`                                   | `@pikku/cli/lint`          |
| `jsPlugins`                                           | `plugins`                  |
| `oxlint-*` finding ids                                | `lint-*`                   |
| `validate.rules` / `validate.lint` keys naming oxlint | the `lint-*` / `lint` ones |

Disable comments are `// eslint-disable-next-line <rule> -- reason`.

### Opt in to the strict lint preset with `lint.strict`

Nothing changes unless you opt in. `pikku enable lint --strict` merges a strict preset into `bunfig.toml` (adding two `overrides` entries) and sets `"lint": { "strict": true }` in `pikku.config.json`. From then on `pikku validate` reports `lint-strict` when the resolved config lacks a preset rule at its level, and reports each use as a lint finding. Set `"strict": false` (the default) to stop requiring it. bun lint built-in rules only.

| Level                       | Rules                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `error`                     | `typescript/no-floating-promises`, `typescript/no-misused-promises`, `typescript/await-thenable`, `typescript/only-throw-error`, `eqeqeq`, `no-new-func`, `no-throw-literal`, `prefer-promise-reject-errors`, `typescript/ban-ts-comment`, `typescript/no-explicit-any`, `typescript/consistent-type-imports`, `import/no-cycle`, `unicorn/no-process-exit` |
| `warn`                      | `no-await-in-loop`, `typescript/no-unsafe-type-assertion`, `typescript/no-non-null-assertion`, `no-console`, `typescript/switch-exhaustiveness-check`, `no-shadow`                                                                                                                                                                                          |
| `off` (conflict with Pikku) | `require-await`, `import/no-default-export`, `oxc/no-barrel-file`, `no-param-reassign`, `import/no-unassigned-import`                                                                                                                                                                                                                                       |

Two overrides ship with it: `no-await-in-loop` is off in `**/*.workflow.ts` (`for...of` with `workflow.do` is the workflow DSL's sequential fanout), and `typescript/no-floating-promises` is off in `**/*.assert.ts`, `**/*.verify.ts`, `*.test.*` and `*.spec.*`. That override of a required rule is accepted by validate only while `lint.strict` is true. A `pikkuWorkflowFunc` in a `*.functions.ts` file is not covered by the workflow glob: use `// eslint-disable-next-line no-await-in-loop -- reason`.

`@pikku/core/utils` gains `mapConcurrent(items, fn, { concurrency, signal? })` for the loops the warning reports: results in input order, `concurrency: 1` is sequential, the first rejection stops new work, and an aborted `signal` rejects with `signal.reason` before the next item starts. Do not use it inside a `pikkuWorkflowFunc` body.

### The mesh is named `mesh`, and remote addons use the public RPC route

Cross-unit RPC inside one app (the deploymentService "mesh") no longer shares the word "remote" with `wireRemoteAddon`. See [`remote-rpc.md`](./remote-rpc.md).

| Before                                          | After                                       |
| ----------------------------------------------- | ------------------------------------------- |
| `PIKKU_REMOTE_SECRET`                           | `PIKKU_MESH_SECRET`                         |
| `POST /remote/rpc/:rpcName`                     | `POST /mesh/rpc/:rpcName`                   |
| `rpc.remote(name, data)`                        | `rpc.mesh(name, data)`                      |
| `pikkuRemoteAuthMiddleware`                     | `pikkuMeshAuthMiddleware`                   |
| `@pikku/core/remote`, `buildRemoteHeaders`      | `@pikku/core/mesh`, `buildMeshHeaders`      |
| `pikku enable remote-rpc`, `scaffold.remoteRpc` | `pikku enable mesh-rpc`, `scaffold.meshRpc` |
| queue `pikku-remote-internal-rpc`               | queue `pikku-mesh-rpc`                      |

Mesh tokens now use audience `pikku-mesh` and a new session-encryption info string, so deploy every unit of a split app together. Search: `rg -n "PIKKU_REMOTE_SECRET|remote/rpc|rpc\.remote\(|pikkuRemoteAuth|core/remote|remoteRpc|remote-rpc"`.

`remote: true` on a function is unchanged: it still publishes the function to `wireRemoteAddon` consumers and gives it a mesh route in split deploys.

### `wireAddon` and `wireRemoteAddon` `expose` is opt-in

An addon's `expose: true` functions are no longer reachable through `rpc.exposed` (`POST /rpc/:rpcName`) just because the addon is installed. Add `expose: true` to the `wireAddon` call to keep them, or a list to choose some. A list can no longer open a function the addon did not declare `expose: true`; PKU343 now names such an entry. Server-side `rpc('ns:fn')` calls are unaffected. Search: `rg -n "wireAddon\(" -A6`.

### `wireRemoteAddon` posts to the host's public RPC route

A remote-addon call now goes to `{serverUrl}/rpc/<fn>`, with the header `x-pikku-remote-contract: 1`. A host serving a remote addon needs `scaffold.rpc`, and each function it serves to consumers must be `expose: true` and `remote: true`; the host refuses any other function on such a call. `RemoteAddonRequestError` is gone: a failed call throws the host's registered `PikkuError`, the standard error for its status, `RemoteAddonFailedError` (502) or `RemoteAddonTimeoutError` (504). `wireRemoteAddon` gains `expose`, `timeoutMs` (default 30s) and `headers`.

### `wireAddon` `uses` may map only what the addon declares

When an addon declares `pikku.uses` in its `package.json`, every key of `uses`
on its `wireAddon` must be one of those names. A key the addon does not declare
is now a build error (PKU355) instead of extra reach the addon never asked for.
Remove the key, or have the addon declare it. Addons that declare nothing are
unaffected. Search: `rg -n "uses:" -B4 | rg "wireAddon"`.

An addon can now declare `pikku.uses` as `{ alias: 'package@range' }` and call
the dependency by the alias with full types. See
[An addon calling another addon](./remote-rpc.md#an-addon-calling-another-addon).

### `defineScreens` is now `definePlugin`

An addon declares its Studio screens with `definePlugin` from
`@pikku/core/addon`. `defineScreens`, `ScreensManifest`, `AddonScreen`,
`AddonComponentScreen` and `AddonAppScreen` are removed with no alias; the
types are `StudioManifest`, `StudioScreen`, `StudioComponentScreen`,
`StudioAppScreen` and `StudioNav`.

| Before                          | After                                                                            |
| ------------------------------- | -------------------------------------------------------------------------------- |
| `defineScreens({ title, ... })` | `definePlugin({ title, screens })`                                               |
| `title: 'Inbox'`                | `title: 'inbox__title'`, a key in `messages/{locale}.json`                       |
| top-level `icon`                | removed; a screen's `nav.icon`                                                   |
| `nav: true`                     | `nav: { area: 'rail' \| 'team' \| 'project' \| 'account', icon, order, badge? }` |
| screens under `/addons/<name>`  | `scope: 'studio' \| 'team' \| 'project'` gives the path prefix                   |

Every screen now needs a `scope`. Titles are message keys: add each one to the
addon's `messages/en.json` (next to its `package.json`), or `pikku all` fails
with PKU358. The build also fails on a duplicate path (PKU357), a `nav.badge`
naming no function of the addon (PKU359) and any non-literal field (PKU345).
`pikku new addon-ui` scaffolds the new form. Search:
`rg -n "defineScreens|ScreensManifest|AddonScreen"`.

### `definePlugin` takes widgets, things and arranged screens

Nothing to change: `widgets`, `things` and `arrangedScreens` are optional, and a
manifest with only `title` and `screens` builds as before. To use them, import
`definePlugin` from `#pikku/addon/screens`, which `pikku all` now writes for an
addon, instead of `@pikku/core/addon`: it is the same function, typed against
the addon's functions and the keys of its `messages/en.json`, so a wrong
`source`, `from`, variant or message key fails tsc. `wireAddon({ ui: true })`
now also accepts an addon that declares only arranged screens, things or
widgets. See [pikku-studio-screens.md](./pikku-studio-screens.md#widgets-things-and-arranged-screens).

The inspector now reads a top-level `const` of the same file, and spreads of
one, where `definePlugin` (and its screens) previously failed with PKU345; a
cast (`as`, `satisfies`) is read through. A function call, an import or a `let`
still fails with PKU345: inline those values. Copy entries may nest and take
`$` and figure wording, and an action's `run` may be `go:/<path>`. The host's
`installedAddons` carries `widgets`, `things` and `arrangedScreens` (and their
`actions`) as records keyed by id, not arrays.

### Platform-service contributors are declared in code and opted in with `wireAddon`

Contributors are now plain `Contributor` objects an addon registers with `defineContributors`, and a project opts in by name. The string-emitting `PlatformServiceContributor` is gone. What replaced them is in [`services.md`](./services.md).

**Removed config, with no replacement key.** These are no longer read, and a leftover entry is now a hard error rather than a silent drop: the CLI refuses `dev.contributors` and `deploy.contributors` in `pikku.config.json` by name when it loads the config, and the inspector reports an addon whose `package.json` still has `pikku.contributors` (PKU364). Delete them and use the new route below.

| Before                                                                          | After                                                                                                                     |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `dev.contributors` in `pikku.config.json`                                       | `defineContributors` in an addon, `wireAddon({ contributors })`                                                           |
| `deploy.contributors` in `pikku.config.json`                                    | the same                                                                                                                  |
| `"pikku": { "contributors": [...] }` in an addon's `package.json`               | `defineContributors` in the addon's source                                                                                |
| `devPlatformServicesFile` (config output, `pikku-dev-platform-services.gen.ts`) | `devContributorsFile` (`.pikku/contributors/pikku-dev-contributors.gen.ts`), plus `contributorsMetaJsonFile` for an addon |

To migrate a host-level contributor, move it into an addon (or a workspace package wired as one), export each variant from its own module, register it, and opt in:

```ts
// before: pikku.config.json  { "dev": { "contributors": [{ "module": "./dev/email.ts", "export": "email" }] } }
// after, in the addon:
export const contributors = defineContributors({
  email: { dev: emailDev, deploy: emailDeploy },
})
// after, in the project:
wireAddon({
  name: 'mail',
  package: '@my-org/addon-mail',
  contributors: ['email'],
})
```

A contributor is no longer `{ name, needs, provides, imports, emit }`. It is `{ provides, needs, requires, when, run(services, env, runtime, platform), onServerStart, onServerStop }`, and `run` assigns to `services` instead of returning source lines. A host that injects an addon (CI, Studio) writes a gitignored wiring file with the `wireAddon` call.

**Removed API.**

| Package                                                                 | Removed                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@pikku/deploy`, `@pikku/deploy-cloudflare`, `@pikku/deploy-standalone` | `PlatformServiceContributor`, `BindingSource`, the old string-based `ContributorPlatform`, `collectContributorImports`, `collectContributorLines`, `dedupeContributors`, `partitionContributors`, `assertContributorsSupported`, `contributorBindingSources`, `DEFAULT_BINDING_SOURCES`, and `orderContributors` / `ContributorDependencyError` (now in `@pikku/core/contributors`) |
| The standalone and Cloudflare `createAdapter` / adapter options         | `contributors` (the Cloudflare `coercion` option stays)                                                                                                                                                                                                                                                                                                                             |
| `@pikku/cli`                                                            | `mergeDevPlatformServices` keeps its name and return value, but its third argument is now the `devContributorsFile` path (it was `devPlatformServicesFile`). `loadDevPlatformServices` (new) also returns the start and stop hooks                                                                                                                                                  |

**New in `@pikku/core`:** the `@pikku/core/contributors` entry point (`defineContributors`, the `Contributor`, `ContributorPlatform`, `ContributorDb`, `ContributorBindingSource` and `ContributorVariants` types, `resolveContributors`, `orderContributors`, `selectContributors`) and `composeServerLifecycle` in `@pikku/core/lifecycle`. `wireAddon` accepts `contributors: string[]`.

**New build errors and behaviour.**

- `pikku all` (and so `pikku dev`) fails when the project declares a database (`createConfig` or `db/<dialect>`) but the pikku config has no `db`, once contributors are opted in. Set `db` or remove the declaration.
- A provider adapter with no `contributorSupport` fails the build when a project opts in to a contributor with a `deploy` variant. `ContributorSupport.runsServerLifecycle` is a new **required** field for third-party providers; set it to `true` only if the entry calls the server lifecycle.
- An opted-in contributor whose `requires` the target cannot supply (for example `requires: ['cloudflare']` in a standalone build) is a build error naming it. A contributor with no variant for the target is silently not part of it.
- Two contributors providing one key after `when` and `requires` filtering is a build error naming both. A target's baseline services may still be replaced.
- `onServerStart` on a unit that does not run the server lifecycle (a Cloudflare Worker) is a build error; `onServerStop` there is a warning.
- Unknown or unreadable opt-ins and registrations are PKU360 to PKU363; a leftover `pikku.contributors` in an addon's `package.json` is PKU364.

**Lifecycle hooks, by target.** `pikku serve` now loads the generated platform services and runs contributor hooks (both `pikku dev` and `pikku serve` skip the file when `NODE_ENV=production`). The generic server entry now supports contributors. The Cloudflare container entry now runs the app's own `serverLifecycle`, which it never did before: an app with a lifecycle that was deployed there will start running its hooks. Start hooks run before the app's `beforeStart`, stop hooks after its `afterStop`.

**Cloudflare coercion** is now the named optional contributor `kysely-coercion` (`COERCION_CONTRIBUTOR_NAME`, `coercionContributor`). It applies only when some contributor provides `kysely` and the app has a coercion map. A deploy where `kysely` came from outside the contributors no longer gets the map from the adapter.

**New peer dependencies.** `@pikku/core` is a peer of `@pikku/deploy`, `@pikku/deploy-standalone` and `@pikku/deploy-cloudflare`, and `@pikku/kysely` is a peer of `@pikku/deploy-cloudflare`. `pikku update --update-peers` writes them.

Search: `rg -n "\"contributors\"|PlatformServiceContributor|devPlatformServicesFile|collectContributor|dedupeContributors|partitionContributors|assertContributorsSupported|contributorBindingSources"`, and check the hits in `pikku.config.json` and addon `package.json` files for `"contributors"` under `"dev"`, `"deploy"` and `"pikku"`.

### `agent.stream` is an async iterable, and `usePikkuAgent` is typed

The generated client's `pikkuRPC.agent.stream` used to parse the event stream as JSON and resolve `undefined` once the run ended, so it never delivered a reply. It now returns an async iterable of the run's AG-UI events (`PikkuAgentEvent` from `@pikku/fetch`) and throws a `PikkuAgentStreamError` on `RUN_ERROR` (fetch, cli). `run` and `approve` resolve to `status: 'suspended'` with `pendingApprovals` when a tool needs approval, and `approve` takes the agent name like `run`.

`usePikkuAgent` (react) no longer takes an `RPC` type argument. It reads the app's agent names and outputs from the generated React Query file, so `usePikkuAgent('notAnAgent')` is a type error there, and `run`, `stream` and `approve` are typed.

```ts
// before: resolved undefined
await pikkuRPC.agent.stream('helpAgent', input)

// after
for await (const event of pikkuRPC.agent.stream('helpAgent', input)) {
  if (event.type === 'TEXT_MESSAGE_CONTENT') reply += event.delta
}
```

Search: `rg -n "agent\.stream\(|usePikkuAgent<"`.

### `getUploadURL` and `uploadFile` use `fileKey`, not `assetKey`

`UploadURLResult.assetKey` was `<bucket>/<fileKey>`, which no read accepts. It is replaced by `fileKey`, the key you passed in, relative to the bucket.

- `content.getUploadURL` returns `fileKey` instead of `assetKey`. A custom `ContentService` must do the same.
- `CorePikkuFetch.uploadFile` takes `fileKey` instead of `assetKey` in its first argument, and returns `{ fileKey, response }`. A function that hands the upload to the browser returns `fileKey` in its output.
- `uploadFile` now resolves a relative `uploadUrl` against the server URL, and throws `Server url is not set` if there is none. It sends through the `fetch` option when one is set.

To find affected code, search for `assetKey` and `uploadFile`.

### Six client and frontend packages are ESM only

`@pikku/assistant-ui`, `@pikku/fetch`, `@pikku/websocket`, `@pikku/react`, `@pikku/paraglide` and `@pikku/voice-agents` no longer ship a CommonJS build. Their `exports` have only an `import` condition, and `main` points at `dist/esm/index.js`.

- Use `import`. A CommonJS file can `require()` them on Node 22 and later, which loads ES modules, or use a dynamic `import()` on older versions.
- A bundler or framework that resolves through `exports` needs no change.
- A TypeScript project with `moduleResolution: node` (node10) does not read `exports`; switch to `bundler`, `node16` or `nodenext`.

To find affected code, search for `require\('@pikku/(assistant-ui|fetch|websocket|react|paraglide|voice-agents)'`.

### `telemetryOuter` and `telemetryInner` are removed; the function runner records a span

The two middleware (and the `__pikku_telemetry` log lines they wrote) are gone from `@pikku/core/middleware`. A runtime now injects `singletonServices.tracer` (`Tracer`, from `@pikku/core/trace`) and the function runner records one span per invocation: the span covers the whole middleware chain, and `pikku.function.duration_ms` is the function body alone.

- Delete `addGlobalMiddleware([telemetryOuter()])`, `telemetryInner()` and any per-route use of them.
- Nothing reads `__pikku_telemetry` log lines from core any more. A log collector that parsed them must read spans from a `Tracer` instead.
- With no `tracer` nothing is recorded. `NOOP_TRACER` is the explicit form.
- The `environmentId` and `orgId` options are gone; `pikku.org.id` is taken from the session's `orgId`.

To find affected code, search for `telemetryOuter|telemetryInner`.

### `AgentRunStateService.resolveApproval` takes one claim object naming the run

`resolveApproval(toolCallId, status)` is replaced by `resolveApproval({ runId, toolCallId, status })` (`ApprovalClaim`, from `@pikku/core/services`). There is no two-argument form any more. The stores used to claim by tool call id alone, so a caller authorized for one run could claim an approval pending on another. Now a store claims only an approval that is pending on `claim.runId`, and returns `false` for any other.

- A custom `AgentRunStateService` (or `AgentStorageService`) must take the object and add the run to its claim: only remove the approval from, or move off `pending`, a row that belongs to `runId`. It is still a compare-and-swap, and still returns whether this caller won.
- Callers pass the run the approval was read from: `resolveApproval({ runId: run.runId, toolCallId, status: 'approved' })`.
- `resumeAgentSync` (and `rpc.agent.approve`) now refuse, before claiming anything, an approval list that names a tool call that is not pending on the run being resumed.

To find affected code, search for `resolveApproval\(`.

### Agent approvals expire, and a resume after that fails the run

A run suspended for an approval or a credential now records `expiresAt` on each `PendingApproval`: 10 minutes after it suspended (`DEFAULT_AGENT_APPROVAL_TTL_MS`), or `approvalTtlMs` from the agent definition. `approvalTtlMs` must be a finite number above zero; `addAgent` refuses `Infinity`, `0` and `NaN`, so the expiry cannot be switched off.

- `rpc.agent.resume`, `rpc.agent.approve` (`resumeAgentSync`) and `approveAgent` refuse an expired approval with a `GoneError` (410) naming the run, the tool call and when it expired. The tool and the model are not called. The run is set to `failed` with `errorMessage: 'approval expired'` and its pending list cleared; a delegating parent run is failed with it.
- **Approvals saved before this release have no expiry and are refused.** Runs that were suspended at upgrade time cannot be resumed; start them again.
- Every store refuses an expired approval inside its own claim as well. A custom `AgentRunStateService` must persist `expiresAt` and make `resolveApproval` return `false` for an approval past it, or with none.
- Expired runs nobody resumes stay `suspended`; nothing sweeps them.
- **Database:** `@pikku/kysely`'s `agentToolCall` table has a new nullable `approvalExpiresAt bigint` column (epoch milliseconds). Run `pikku db generate` and then `pikku db migrate` before deploying. `KyselyAgentRunStateService` keeps approvals in its JSON column and needs no migration; MongoDB needs none.

To find affected code, search for `implements AgentRunStateService|PendingApproval`.

### `default: { sql }` and an index `where` are written once per engine

**What:** in `db/tables.ts`, a raw `default: { sql: '...' }` and an index `where: '...'` took one verbatim string for every engine. They now take an object with the SQL for each engine, and only the key for the project's configured engine (`db.engine`) is required. A missing key is an error naming the column and the engine; an unknown key is an error too.

**Why:** one string could not be right for SQLite and Postgres at once, so a declaration written for one engine failed on another with a raw database error.

**Before and after:**

```ts
// before
token: { type: 'uuid', default: { sql: 'gen_random_uuid()' } },
indexes: [{ columns: ['id'], where: 'finished_at IS NULL' }],

// after
token: { type: 'uuid', default: { uuid: true } },
indexes: [{ columns: ['id'], where: { postgres: 'finished_at IS NULL', sqlite: 'finished_at IS NULL' } }],
```

`{ uuid: true }` is new and stands for `gen_random_uuid()` on Postgres and a version 4 UUID built from `randomblob` on SQLite. `{ now: true }` now compiles to `now()` on Postgres (it stays `CURRENT_TIMESTAMP` elsewhere); generate treats `now()` and `CURRENT_TIMESTAMP` as the same default, so an existing table does not read as changed.

**Find:** `rg -n "default: \{ sql|where: ['\"\`]" db/tables.ts`

### `bigint` reads as a number and a `declareOnly` column's type is derived

**What:** the generated type of an undeclared 64-bit integer (`int8`) or decimal column on Postgres is `string`, not `number`, and a `bytea`/`blob` column is `Uint8Array`, not `Buffer`. A column declared `type: 'bigint'` (or `kind: 'bigint'`) reads as a `number`, and a value above `Number.MAX_SAFE_INTEGER` throws when the row is read. On a `declareOnly` table, `type` is optional, and a declared `type` that disagrees with the real column is an error (`integer` over an `int8` on Postgres, `real` over a `numeric`).

**Find:** columns your generated `schema.gen.ts` types `number` that are `bigint`, `numeric` or `decimal` in the database, and `declareOnly` columns whose `type` is `integer` over a `bigint`.

## How to upgrade

There are no codemods. The old names are removed with no aliases, and in most cases there is no deprecation shim either. Work through the steps below in order.

1. **Check the runtime.** Node ≥ 26 is required. Server and container deploys run on bun (see [Runtimes](#runtimes)).
2. **Update the dependencies.** `pikku update` reports which `@pikku/*` ranges can move and which peers they need. `pikku update --update` writes the new ranges into every `package.json`, and `--update-peers` writes the peer ranges as well.
3. **Rename what this guide lists.** Each entry has a search pattern. The patterns use [ripgrep](https://github.com/BurntSushi/ripgrep); `grep -rnE` takes the same regular expressions. Search your source, `pikku.config.json`, `.env*` files and CI configuration.
4. **Regenerate.** Run `pikku all`. Codegen now refuses removed config keys by name (for example `locale`, `startServerFnsFile` and `scaffold.*.auth`), so a stale config fails at load instead of being ignored.
5. **Migrate the database.** Pikku's runtime tables are no longer created when the app boots. Run `pikku db generate` and then `pikku db migrate`, and apply the hand-written renames in [Database changes](#database-changes) first.
6. **Validate.** `pikku validate` and `tsc`. Some renames do not cause type errors, because the inspector matches some declarations by identifier text (see [`define*`](#wiring-declarations-are-now-define)). Run the searches even when the build is clean.

`@pikku/migrator-sql` is not a code migrator. It applies `.sql` migration files and keeps their bookkeeping, for `pikku db migrate` and for standalone bundles.

A quick first pass that finds most of the old names:

```bash
rg -n --hidden -g '!node_modules' -g '!.pikku' -e \
  "from '@pikku/core'|@pikku/core/(ecosystem|internal|persona|actor-flow|ai-agent|ai-scorer|data-lock|services/gopass-secrets)|\
pikkuAI(Agent|Scorer|Judge)|\bwire(Scope|Secret|Variable|Credential)\(|definePersonas|selfAuthenticated|\
withRunLock|onError:|ensurePikkuSchema|\baddMiddleware\(|addTagPermission|addHTTPPermission|ZodLike|\
pikkuUserFlow|FABRIC_|pikkuFabric|pikku (fabric|persona|userflow|tests|console)\b|@pikku/cli/cloud|\
@pikku/(mantine|cucumber|shadcdn|react-layout-panel|console|db-migrator|sql-migrator)\b"
```

---

## `@pikku/core`

### Collection SQL helpers moved to `@pikku/kysely/collections`

Apps using SQL collections need `@pikku/kysely` as a direct dependency.
Upgrade it together with `@pikku/core` and `@pikku/cli`, then run `pikku all`
to regenerate `collection-runtime.gen.ts`. If you import `collectionSort`,
`collectionWhere` or the `CollectionDatabase` type directly, change the import from `@pikku/core/collections/sql`
to `@pikku/kysely/collections`. Database-independent filter and page helpers
remain available from `@pikku/core/collections`.

### `TelemetryStore` has three more required methods

(core, patch release) An implementation of `TelemetryStore` must now provide `functionMetrics(scope, q)`, `wireTypes(scope, q)` and `wireRuns(scope, q)`. Their signatures and the ordering, limits and tenant rules are in `@pikku/core/telemetry-store` and proved by `conformance()` from `@pikku/core/telemetry-store/testing`. `trace` takes an optional second argument, `{ tenant }`. A store that has no span tree can return `[]` from the three methods; run `conformance(store, { spans: false })` to see what it must still answer. Find affected code with `grep -rn "implements TelemetryStore"`.

### The package root, `@pikku/core/ecosystem/*` and `@pikku/core/internal` are gone

**What:** `import { … } from '@pikku/core'` no longer resolves to the framework surface. The `.` entry is now a type-only shim kept for the pinned bootstrap CLI. The `@pikku/core/ecosystem/*` facades and the `@pikku/core/internal` alias were deleted too (core 0.12.83 `438b776`, core 0.12.85 `266e3bc`, core 0.12.90 `cfd364a`).

**Why:** every name was published at two or three specifiers, and the root was a 206-name barrel that no bundler could split. Every name now lives on the subpath that owns it. `./types`, `./state` and `./classification` were added as entry points for names that had no other home.

```ts
// before
import {
  PikkuError,
  pikkuMiddleware,
  CorePikkuFunctionConfig,
} from '@pikku/core'
import { StepState } from '@pikku/core/ecosystem/workflow'

// after
import { PikkuError } from '@pikku/core/errors'
import { pikkuMiddleware } from '@pikku/core/middleware'
import { CorePikkuFunctionConfig } from '@pikku/core/function'
import { StepState } from '@pikku/core/workflow'
```

Where some names moved:

- The middleware factories (`pikkuMiddleware`, `pikkuMiddlewareFactory`, `pikkuChannelMiddleware`, `pikkuChannelMiddlewareFactory` and `pikkuAgentMiddleware`) are on `@pikku/core/middleware`.
- The function meta types and `PikkuRequest` are on `@pikku/core/function`.
- `SerializedError` is on `@pikku/core/errors`.
- The duration and versioned-id helpers are on `@pikku/core/utils`.

`packages/core/package.json` → `exports` lists every subpath. App code normally imports from the generated `#pikku/*` leaves, so most of this affects hand-written adapters and services.

**Find:** `rg -n "from '@pikku/core'|@pikku/core/(ecosystem|internal)"`

### Wiring declarations are now `define*`

**What:** `wireScope` → `defineScope`, `wireSecret` → `defineSecret`, `wireVariable` → `defineVariable`, `wireCredential` → `defineCredential` (core 0.12.73 `a7b26c5`). Their subpaths are unchanged.

**Why:** `wire*` now always means a transport that runs something. `define*` means a declaration that the inspector reads and that does nothing at runtime.

```ts
// before
wireScope({ admin: { scopes: { invoices: {} } } })
wireSecret({ name: 'stripe', secretId: 'STRIPE_KEY', schema })

// after
import { defineScope } from '@pikku/core/scope'
import { defineSecret } from '@pikku/core/secret'
defineScope({ admin: { scopes: { invoices: {} } } })
defineSecret({ name: 'stripe', secretId: 'STRIPE_KEY', schema })
```

A stale `wire*` call is **not** a type error. It is silently not extracted, and the problem shows up later as "scope not declared". An addon whose `.pikku` output was generated before this change has to be rebuilt.

**Find:** `rg -n "\bwire(Scope|Secret|Variable|Credential)\("`

### Variables: `required` is gone, `optional` replaces it

**What:** `CoreVariable` and `VariableDefinitionMeta` no longer have `required`. Every variable is now required unless it declares `optional: true`, which is how secrets already worked (`4dcd1043e`, #1369).

```ts
// before
defineVariable({ name: 'apiBase', variableId: 'API_BASE', required: true })
defineVariable({ name: 'beta', variableId: 'BETA_FLAG' })

// after
defineVariable({ name: 'apiBase', variableId: 'API_BASE' })
defineVariable({ name: 'beta', variableId: 'BETA_FLAG', optional: true })
```

**Find:** `rg -n "required:\s*(true|false)" -g '*variable*'`. Also check every `defineVariable` call: a variable that may be absent now needs `optional: true`, or the deploy gate blocks on it.

### Personas, actors and user flows are now virtual users

**What:** the testing and synthetic-user surface was renamed twice. User flows became scenarios in core 0.12.52 (`472a349`). Actors and personas became virtual users in core 0.12.142 (`33b102d`, `a084c3b`). Nothing is aliased.

| Before                                                                                                                           | After                                                                                         |
| -------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `pikkuUserFlow`, `pikku userflow run/list`, meta flag `userFlow`                                                                 | `pikkuScenario`, `pikku scenario run/list`, `scenario`                                        |
| `definePersonas({...})`                                                                                                          | `defineVirtualUsers({...})` (`@pikku/core/virtual-user`)                                      |
| `@pikku/core/persona`                                                                                                            | `@pikku/core/virtual-user`                                                                    |
| `@pikku/core/actor-flow`                                                                                                         | `@pikku/core/virtual-user/conversation`                                                       |
| `pikku persona list/run/sync`                                                                                                    | `pikku virtual-user list/run/sync`                                                            |
| step option `actor: true`, `wire.actor`, `{ actor: actors.x }`                                                                   | `virtualUser: true`, `wire.virtualUser`, `{ virtualUser: … }`                                 |
| `requireActor(scenarioStep)`                                                                                                     | removed: declare `virtualUser: true` and read `wire.virtualUser`                              |
| `personaEmail(id, domain, runId)`                                                                                                | `virtualUserEmail(id, domain, runId)` and `virtualUserEmails(ids, domain, runId)`             |
| `PIKKU_ALLOW_ACTOR_SIGN_IN`, `PIKKU_DEV_ACTOR_SIGN_IN`                                                                           | `PIKKU_ALLOW_VIRTUAL_USER_SIGN_IN`, `PIKKU_DEV_VIRTUAL_USER_SIGN_IN` (and the `VITE_*` copy)  |
| `SCENARIO_ACTOR_SECRET`, `PIKKU_PERSONA_SECRETS` (and their short-lived `*_VIRTUAL_USER_*` renames), `pikku virtual-user secret` | removed: virtual users sign in with a signed statement (see [better-auth](#pikkubetter-auth)) |
| sign-in route `/sign-in/actor`, `/sign-in/persona`                                                                               | `/sign-in/virtual-user`                                                                       |
| default email domain                                                                                                             | `virtualuser.invalid`                                                                         |

When an app relies on the default email domain, the next provisioning creates new accounts (`pikku virtual-user sync`, a deploy, or the start of `pikku dev`). The old rows are left in place, unused.

`createCookieJar` and `createHttpVirtualUsers` are exported from `@pikku/core/virtual-user`. `createHttpVirtualUsers` no longer takes `secret` or `operator`. `wireVirtualUserSignIn` is removed.

The database columns were renamed as well. See [Database changes](#database-changes).

**Find:** `rg -n -i "persona|\bactors?\b|userflow|user_flow|ACTOR_SIGN_IN|ACTOR_SECRET"`

### Scenario steps: surfaces, phases and the scenario subpath

- **Per-surface bindings** (core 0.12.73 `86a50b9`). `browser: true` with `func`, and the third `B extends boolean` type argument, are gone. A step declares one implementation per surface:

  ```ts
  // before
  pikkuScenarioStep<In, Out, true>({ name, browser: true, func: async (…) => … })

  // after
  pikkuScenarioStep<In, Out>({
    name,
    browser: async (services, data, { browser }) => { … },
    default: async (services, data, { rpc }) => { … },
  })
  ```

- **No `scenario.step`** (core 0.12.82 `fd72e58`). Each step is a `given`, a `when` or a `then`. `then` is not just a new name for `step`: every binding of a `then` step runs, and the bindings must agree.
- **Scenario imports moved** to `@pikku/core/scenario` (core 0.12.83 `438b776`), off `@pikku/core/workflow`. This covers `requireScenarioEnv`, `pollUntil`, `addFeature` and `ScenarioHttpResponse`. `ScenarioRpcResponse` is now `ScenarioHttpResponse` (`5396ec2d3`).
- **`FileScenarioRunStore`, `scenarioArtifactContentType` and `scenarioRunSummary` left `@pikku/core/services`** (core 0.12.138 `15c4968`), because they use `node:fs`. Import them from `@pikku/core/services/file-scenario-run-store`.
- **Assertions are not retried** (core 0.12.85 `02a70cd`). `expect*` helpers default to `retries: 0`. A scenario that passed only because an assertion was retried now fails.
- **`pikkuScenario` takes no `auth`, `scopes` or `permissions`** (core 0.12.66 `b501612`).

**Find:** `rg -n "browser:\s*true|scenario\.step\(|ScenarioRpcResponse|FileScenarioRunStore|from '@pikku/core/workflow'"`

### Agents: `AI*` → `Agent*`

**What:** the agent runtime was renamed (core 0.12.84 `7406bfe`, #596). The model-provider types keep their names: `AIEmbeddingService`, `AIProviderOptions`, `AI*Params`, and the `@pikku/ai-*` packages.

| Before                                                          | After                                                               |
| --------------------------------------------------------------- | ------------------------------------------------------------------- |
| `pikkuAIAgent`, `pikkuAIScorer`, `pikkuAIJudge`                 | `pikkuAgent`, `pikkuAgentScorer`, `pikkuAgentJudge`                 |
| `CoreAIAgent`, `AIAgentInput`, `AIAgentStep`, `AIMessage`       | `CoreAgent`, `AgentInput`, `AgentStep`, `AgentMessage`              |
| `AIAgentRunnerService`, `AIStorageService`, `AIRunStateService` | `AgentRunnerService`, `AgentStorageService`, `AgentRunStateService` |
| `@pikku/core/ai-agent`, `@pikku/core/ai-scorer`                 | `@pikku/core/agent`, `@pikku/core/agent-scorer`                     |
| queues `ai-score-fast`, `ai-score-slow`                         | `agent-score-fast`, `agent-score-slow`                              |
| tables `ai_*`                                                   | `agent_*` (see [Database changes](#database-changes))               |

Drain the old scorer queues before you deploy. `pikku all` deletes and regenerates an agent scaffold that still imports a removed entry point, so move any local edits out of `<scaffold>/agent/agent.gen.ts` first.

Agents declare their model as `<provider>/<model>` (for example `openai/gpt-4o`). The `models`, `agentDefaults` and `agentOverrides` config blocks are gone (core 0.12.21 `9060165`).

Sessionless agent threads are no longer shared (core 0.12.74 `afef587`). Reading, listing, resuming or approving an existing thread needs a session principal. A sessionless agent still runs, but each conversation lasts for one request only.

**Find:** `rg -n "pikkuAI(Agent|Scorer|Judge)|\bAI(Agent|Message|Storage|RunState)|ai-(agent|scorer)|ai-score-|agentDefaults|agentOverrides"`

### Authorization: function-scoped permissions, opt-in escape hatches

- **Permissions are declared on functions only** (core 0.12.64 `c478794`, #972; core 0.12.80 `e3b4c14`). Wire-level, tag-level and HTTP-route-level permissions are removed: `addTagPermission`, `addHTTPPermission`, and the `permissions` field on HTTP, channel and MCP wirings. Global permissions are combined with AND. A function's own permissions are combined with OR. Both gates have to pass.

  ```ts
  // before
  addHTTPPermission('/admin/*', { isAdmin })
  wireHTTP({ route: '/admin/x', method: 'post', func, permissions: { isAdmin } })

  // after
  const adminOnly = pikkuFunc({ func: …, permissions: { isAdmin } })
  addGlobalPermission(…) // app-wide, ANDed
  ```

- **`addMiddleware` is gone** (core 0.12.98 `80eb5c0`). Use `addTagMiddleware` or `addGlobalMiddleware`. The inspector matches the call by name, so a leftover `addMiddleware(...)` compiled and registered nothing.
- **`scopes` are gone from `pikkuSessionlessFunc`** (core 0.12.75 `dd19aa7`). A scope check always fails when there is no session, so the field could never pass.
- **`selfAuthenticated` is now `permissionsInBody`**, and it has to be allowed in `pikku.config.json`. (`pikkuWorkflowComplexFunc` needed a second opt-in, `complexWorkflows`, until it was removed; see [`pikkuWorkflowComplexFunc` is removed](#pikkuworkflowcomplexfunc-is-removed-every-workflow-runs-from-its-compiled-graph-pku643).)

  ```json
  { "allow": { "permissionsInBody": true } }
  ```

- **`wireGateway` takes no `permissions`.** Gateway handlers now go through the function runner, so their own `auth`, `scopes` and `permissions` apply. `CoreWorkflow` lost its unused `permissions` field (core 0.12.66 `b501612`).
- **`wireAddon`'s `auth`, `tags` and `scopes` now apply to direct wirings** of an addon function, not only to `namespace:fn` RPC calls (core 0.12.74 `afef587`).
- **`ZodLike` is removed.** Import `StandardSchemaV1` from `@standard-schema/spec`.

**Find:** `rg -n "addTagPermission|addHTTPPermission|\baddMiddleware\(|selfAuthenticated|ZodLike"`. Also search for `permissions:` on `wireHTTP`, `wireChannel` and `wireGateway` calls, and for `scopes:` inside `pikkuSessionlessFunc`.

### Workflows

- **`withRunLock` → `withRunLease`, and persistent workflow services require `leaseService`** (core 0.12.133 `a16b0ba`). Runs and steps are held on the app's `LeaseService` instead of `pg_advisory_lock`, `GET_LOCK` or Redis `SET NX`. `PgWorkflowQueueOptions` and `RunLockHoldTimeoutError` are removed. A custom workflow service that overrides `withRunLock` has to rename it.

  ```ts
  // before
  const workflowService = new PgKyselyWorkflowService(db)
  const redisWorkflows = new RedisWorkflowService(redis, 'workflows')

  // after
  import { PgKyselyLeaseService } from '@pikku/kysely-postgres'
  const leaseService = new PgKyselyLeaseService(db)
  const workflowService = new PgKyselyWorkflowService(db, { leaseService })
  const redisWorkflows = new RedisWorkflowService(redis, {
    leaseService,
    keyPrefix: 'workflows',
  })
  return { leaseService, workflowService /* register the same leaseService */ }
  ```

  The lease services are `InMemoryLeaseService` (`@pikku/core/services`), `PgKyselyLeaseService`, `KyselyLeaseService` (SQLite, single host only) and `RedisLeaseService`. They need the `pikku_lease` table and the `workflow_step.lease_expires_at` column, which `pikku db generate` writes.

- **The `onError` step option and graph `onError` node field are removed** (core 0.12.135 `ce3e5f5`). A graph node uses `recover` (`nodeId`, `nodeId[]` or `'ignore'`) and reads the failure from `wire.flow.recoveringFrom`. A DSL workflow undoes completed steps with saga compensation: a function declares `compensate`, `workflow.milestone(name)` bounds how far the unwind goes, and `{ compensate: false }` opts a call out. `getRunSteps` is now abstract on `PikkuWorkflowService`.

  ```ts
  // before (graph)
  { charge: { func: 'chargeCard', onError: 'refund' } }

  // after
  { charge: { func: 'chargeCard', recover: 'refund' } }
  ```

- **`inline: false` → `workflowQueued: true`** on function config (core 0.12.40 `ba1ab08`). A queued step now throws when no queue service is configured. Before, it quietly ran inline.
- **Dynamic, database-stored workflows are removed** (core 0.12.71 `a261006`). This removes `getAIGeneratedWorkflows`, `validateWorkflowWiring` and `computeEntryNodeIds`. `WorkflowService.getNodesWithoutSteps` is removed too (core 0.12.74 `6a307f0`).
- **A graph run starts only at a declared entry node** (core 0.12.80 `6dada45`). The generated `POST /workflow/:workflowName/graph/:nodeId` route is gone, and `approveStep` takes the caller's session.

**Find:** `rg -n "withRunLock|RunLockHoldTimeoutError|PgWorkflowQueueOptions|onError:|inline:\s*false|getAIGeneratedWorkflows|new (PgKysely|MySQLKysely|Kysely|Redis|MongoDB)WorkflowService\("`

### HMAC and webhooks

- **The HMAC helpers are async** (core 0.12.138 `15c4968`). `@pikku/core/hmac` now runs on Web Crypto. `hmacSha256Hex`, `hmacDigest`, `verifyHmacSignature` and `verifyPublicKeySignature` return a Promise, as do `WebhookService.sign`, `WebhookService.verify` and `verifySlackSignature` (`@pikku/gateway-slack`). `timingSafeStringEqual` is still synchronous. An empty or missing secret now always fails verification (`9b12c8a`).

  ```ts
  // before
  if (!verifyHmacSignature(body, signature, secret))
    throw new UnauthorizedError()

  // after
  if (!(await verifyHmacSignature(body, signature, secret)))
    throw new UnauthorizedError()
  ```

- **Webhook signing secrets live in the credential store** (core 0.12.128 `658f047`; core 0.12.135 `fb36c37`). `wireTriggerWebhookSource` no longer takes `secret`. Declare `verify`, and the runner checks every request against the credential `<name>WebhookSecret` before `receive` runs. `setup` writes that credential itself instead of returning `secret`, and `pikku webhooks setup` dropped `--secretsOut`. `WebhookSigningSecret` is removed.

  ```ts
  wireTriggerWebhookSource({
    name: 'github',
    verify: {
      hmac: {
        header: 'x-hub-signature-256',
        prefix: 'sha256=',
        algorithm: 'sha256',
        encoding: 'hex',
      },
    },
    receive: githubWebhookReceive,
  })
  ```

- **`receive` is declared with `pikkuWebhookReceive` and returns no `{ respond }`** (core 0.12.136 `149faae`). A handshake writes to `http.response` and returns nothing. An HTTP function that returns nothing is now answered with its response's status (200 by default) instead of a forced 204.

**Find:** `rg -n "hmacSha256Hex|hmacDigest|verifyHmacSignature|verifyPublicKeySignature|verifySlackSignature|webhookService\.(sign|verify)|WebhookSigningSecret|respond:"`. Also check every `wireTriggerWebhookSource` that passes `secret`.

### Outbound fetches: an allowlist no longer unlocks a private host

- **`safeFetch` runs its private-address and DNS checks even for a host in `allowedHosts`** (core after 0.12.156). Before, listing a host in `allowedHosts` skipped both checks, so an allowlisted name resolving to `10.x` or `169.254.169.254` was fetched. A host that is meant to be private (a self-hosted service, `localhost`, an in-cluster receiver) now goes in the new `privateHosts` option as well. It is affected wherever an allowlist reaches it:
  - **Outgoing webhooks:** `config.webhook.allowedHosts: ['127.0.0.1']` alone no longer delivers to `127.0.0.1`. Add `privateHosts: ['127.0.0.1']`.
  - **`voiceInput`:** an audio URL on a private host is refused even when it is in `allowedAudioHosts`. There is no private opt-in here; send that audio inline as `data`.
  - **`@pikku/ai-vercel` attachment downloads** (`safeDownload(allowedHosts)`) behave the same way as `voiceInput`.
  - **Direct `safeFetch` / `assertFetchableUrl` callers:** add `privateHosts` next to `allowedHosts`.

  ```ts
  // before
  await safeFetch(url, init, { allowedHosts: ['billing.internal'] })

  // after
  await safeFetch(url, init, {
    allowedHosts: ['billing.internal'],
    privateHosts: ['billing.internal'],
  })
  ```

- **Refusals are `NetworkHostNotAllowedError`** (from `@pikku/core/errors`) with `host` and `reason` (`'not-declared' | 'private-address' | 'scheme' | 'redirect'`), instead of a plain `Error`. It still extends `Error`. The messages changed wording, and name hosts only: code that matched on `'URL host is not in the allowlist: '` or the old `'Refusing to fetch from a private/internal host: <host>'` text should check `error.reason` instead.
- **`allowedHosts` entries are host patterns, and an invalid one throws a `TypeError`.** An entry is `host`, `host:port`, an IP literal, or one leading `*.` with at least two labels after it (`*.example.com`). `*.com`, a bare `*`, a wildcard over an IP, empty labels, and anything with a scheme or path (`https://api.example.com`) used to be compared literally and never matched; they are now refused when the call is made. `hostMatches` and `validateHostPattern` are exported from `@pikku/core/safe-fetch`.
- **A secret's `allowedHosts` uses the same matcher.** A wildcard entry no longer matches an IP literal, an entry `validateHostPattern` refuses matches nothing, and an entry with a port matches only that port.

**Find:** `rg -n "allowedHosts|allowedAudioHosts|safeFetch|assertFetchableUrl|not in the allowlist|private/internal host"`

### Secrets, content and other removals

- **Stored secrets and credentials must be set again** (core 0.12.74 `afef587`). The key derivation is now PBKDF2 with a salt. Values held by the Kysely, MongoDB and Redis secret services and by the Kysely credential service cannot be decrypted after the upgrade, and the app fails on the first read until each value is set again.
- **`PIKKU_REMOTE_SECRET` must be at least 32 characters** (same release). Generate one with `openssl rand -base64 32`. Roll it out to every service in the mesh at once, because old bearer tokens no longer verify.
- **Signed content URLs bind the request path**, and `LocalContent` requires a `JWTService`. URLs signed before the upgrade stop working and must be issued again.
- **`LocalContent` signs its own URLs.** Its third constructor argument is a signing key instead of a `JWTService`. Servers take `localContent` instead of `contentSigningJWT`, `createLocalContentRequestHandler` takes `getVerifier` instead of `getJWT`, and `verifySignedContentRequest` is now `LocalContent.verifySignedURL`. Previously issued links stop verifying. Find: `rg -n "new LocalContent|contentSigningJWT|getJWT|verifySignedContentRequest"`
- **`ContentService` takes object arguments with a required `bucket`** (core 0.12.20 `66d1b4f`). For example `signURL({ bucket, key, … })`, `writeFile({ bucket, key, … })`.
- **`GopassSecretService` and `@pikku/core/services/gopass-secrets` are removed** (core 0.12.72 `6be5ab0`). Implement `SecretService` against your own secret backend.
- **The passphrase data lock is removed** (`b3bc7d635`). This removes `@pikku/core/data-lock`, `DataLock`, `wireDataLock`, `createDataLockResolver` and the `dataLocks` table. Column encryption remains. Supply your own `KEKResolver`.
- **`secretBroker` is removed, and addons are scoped** (core 0.12.82 `b930dca`). An addon reads only the secrets and credentials it declares. Grant more with `wireAddon({ secretGrants, credentialGrants })`, or `wireAddon({ globalSecrets: '<reason>' })`.
- **`OAuth2Client` and `createOAuth2Handler` are removed from `@pikku/core/oauth2`** (core 0.12.64 `9f0d0eb`, `1dc77d5`). Credential linking goes through better-auth's `credentialOAuth` plugin. The `OAuth2AppCredential` and `OAuth2Token` types remain.
- **`wireChannel` takes two type arguments**, `wireChannel<In, Channel>` (core 0.12.80 `f8f1244`).
- **MCP tools:** `wireMCPTool` was removed before 0.12.0. Put `mcp: true` on the function config. `wireMCPResource` and `wireMCPPrompt` still exist.

**Find:** `rg -n "GopassSecretService|data-lock|DataLock|secretBroker|OAuth2Client|createOAuth2Handler|wireMCPTool|contentService\.\w+\('"`

---

## `@pikku/cli` and `pikku.config.json`

### Emails are written in React; the HTML templates are gone

**What:** `pikku emails` (`generate`, `init`, `catalog`, `add`) and `pikku meta emails` are removed, as are `renderEmail` and the email metadata accessors in `@pikku/core`, the catalogue in `@pikku/code-edit/emails`, and the re-branding of `emails/theme.json` by `pikku ui theme apply`. A config that sets `emailTemplatesDir` is refused.

**Write instead:** render the email first and send the result. See [Emails are rendered before they are sent](#emails-are-rendered-before-they-are-sent). `@pikku/react-email` inlines `className` styles for emails you write in React.

**To find affected code:** search for `emailTemplatesDir`, `pikku-emails.gen` and `renderEmailTemplate`.

### Fabric is now Pikku Studio Cloud

**What:** every Fabric name was removed with no aliases (core and cli 0.12.142 `fdcc821`). The CLI group was later moved into an addon bundled with the CLI (cli 0.12.187 `bf9bb86`).

| Before                                             | After                                                                                   |
| -------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `pikku fabric …`                                   | `pikku cloud …`                                                                         |
| `fabric.projectId` in `pikku.config.json`          | `cloud.projectId`                                                                       |
| `~/.fabric/`                                       | `~/.pikkustudio/` (run `pikku cloud login` again)                                       |
| `FABRIC_*` environment variables                   | `PIKKUSTUDIO_*` with the same suffix (`PIKKUSTUDIO_PROJECT_ID`, `PIKKUSTUDIO_TOKEN`, …) |
| the `/sign-in/fabric` operator route               | served by Pikku Studio Cloud itself; `@pikku/better-auth` no longer has a plugin for it |
| `@pikku/cli/cloud` (the typed cloud client)        | removed from the public surface. The client is internal to the CLI.                     |
| `pikku skills install --fabric`, the Fabric skills | removed from the open-source skills set (cli 0.12.187 `88c7d37`)                        |

The sealed-box salt `pikkufabric/sealed-box/v1` is unchanged, so secrets that were already sealed still open.

`pikku cloud deploy apply` now waits for the deploy to finish by default. The branch is a positional argument, and `-y` answers the prompts. `--sync`, `--branch`/`-b` and `--auto-apply` are gone. Use `--detach` to queue the deploy and exit without waiting (cli 0.12.134 `a0047d1`, 0.12.116 `1bba2a5`).

For the better-auth side of this rename, see [`@pikku/better-auth`](#pikkubetter-auth).

**Find:** `rg -n -i "fabric"`

### The Pikku Console is no longer served by the CLI

**What:** `packages/console` was removed from the monorepo (#2025). `pikku serve --console` is gone, `pikku dev` no longer mounts `/console`, and the CLI package no longer ships `console-app` (cli 0.12.185 `5da003f`). The `pikku console` command was removed earlier (cli 0.12.69 `f14a7df`). `@pikku/console` on npm is a deprecated stub. The console's backend functions live in `@pikku/addon-console`.

The administration functions (users, roles and scopes, credentials, audit) moved from `console:*` to `admin:*` in `@pikku/addon-admin` (`dc3ac77`). The console addon's privileged functions now require the `admin` scope by default. Run `pikku all` again, because an old `console.gen.ts` leaves them open.

**Find:** `rg -n "pikku (serve|dev).*--console|/console\b|console:(scope|credential|getAudits|getAuditFilters)|@pikku/console\b"`

### Removed and renamed commands

| Before                                | After                                                               |
| ------------------------------------- | ------------------------------------------------------------------- |
| `pikku tests`                         | `pikku scenario run` and `pikku dev --coverage` (cli 0.12.71)       |
| `pikku db seed`                       | `pikku db reset` seeds; `--no-seed` skips it (cli 0.12.98)          |
| `pikku persona …`, `pikku userflow …` | `pikku virtual-user …`, `pikku scenario …`                          |
| `pikku enable --noAuth`               | removed (see `scaffold` below)                                      |
| `pikku knowledge next` / `reconcile`  | `pikku knowledge gaps` (core 0.12.137)                              |
| `pikku deploy apply --desktop`        | a frontend's `native.bundleServer` (cli 0.12.175)                   |
| standalone `--runtime node`           | removed: the standalone provider builds for bun only (cli 0.12.177) |
| `pikku changes done --waive "<why>"`  | removed: every width must pass `done`; see below                    |

`pikku changes done --waive` let whoever ran `done` finish a change whose phone widths did not match the original, and a builder agent runs `done` too. It is gone: every width must pass `done`. To find affected code, search scripts and prompts for `--waive`.

No environment variable turns a `pikku changes done` gate off: `PIKKU_CHANGES_CHECK_GATE=off` no longer skips `pikku check`, and `PIKKU_COMPARE_GATE=off` no longer skips the page compare, for a person or a builder. Both run the CLI that runs `done` (its runtime and script), never one named by `PIKKU_CLI_BIN`. To find affected code, search scripts, CI and agent prompts for `PIKKU_CHANGES_CHECK_GATE` and `PIKKU_COMPARE_GATE`; a change that cannot pass has to be fixed, or asked about with `pikku changes ask`.

`pikku changes next` takes its merge settings as options, not environment variables: `--no-merge` instead of `PIKKU_CHANGES_NO_MERGE=1`, and `--merge-one` instead of `PIKKU_CHANGES_MERGE_ONE=1`. The variables are ignored, so a loop that still sets them merges. Search for `PIKKU_CHANGES_NO_MERGE` and `PIKKU_CHANGES_MERGE_ONE`.

`spawnSync`, `execSync` and `execFileSync` from `node:child_process` are refused by `bun lint` (`no-restricted-imports`) in `@pikku/addon-changes-cli`'s source, tests excepted: run a tool with `runCli`, asynchronously, with an explicit `cwd` and an absolute binary. `refuseUntilChecked` and `checkPageGate` take the CLI to run (`cli: [binary, ...args]`) and `checkPageGate` the `cwd`; `mergeChangeset` takes `{ storePath, bun }`, and without a `bun` a lockfile conflict stays a conflict.

`pikku dev` keeps workflow runs where `pikku serve` keeps them: in the project's database when it has the workflow tables, so a run survives a restart of the dev server and is resumed by it. It used to keep every run in memory. A local script or test that relied on runs vanishing with the dev server now finds them in `dev.db` (or the configured database); start from an empty one with `pikku db reset`. To find affected code, search for code that expects a run to be gone after a restart.

The generated local services (`pikku serve`, `pikku dev`, a generated local CLI) and the standalone entry fence workflow runs with leases in the same database (`KyselyLeaseService` on SQLite, `PgKyselyLeaseService`) instead of in-memory leases, unless the host passes its own `leaseService`. A second process on the same database can no longer run a run or step the first holds, and a run whose server was killed is resumed once its lease lapses (about 30 seconds) rather than at once. A project whose migrations predate the `pikku_lease` table gets a warning at boot and keeps in-memory leases until `pikku db generate` and `pikku db migrate` add it.

### `pikku.config.json`

- **`allow`**: `permissionsInBody` has to be listed here before it can be used (see [Authorization](#authorization-function-scoped-permissions-opt-in-escape-hatches)).
- **`scaffold.<feature>`** is `boolean | { path?: string }` (cli 0.12.108 `8d6a6bc`, 0.12.111 `c858555`). The `auth` key and the `'auth'`/`'no-auth'` strings are refused at load. A feature that was `{ "auth": false }` becomes `true`.
- **`locale` → `metaLocale`** (cli 0.12.126 `967d1de`).
- **`clientFiles.startServerFnsFile` → `clientFiles.tanstackStartFile`** (`2783d93c6`).
- **`frontend` → `frontends`**. The one entry with `serve` is the frontend that `pikku serve`, `pikku dev` and standalone deploys mount (cli 0.12.175 `2dcc651`). App commands moved under `pikku app`.
- **`scenarios.actors` and `scenarios.personas` are gone.** Only `scenarios.emailDomain` remains, and virtual users are declared in code with `defineVirtualUsers`.
- **`models`, `agentDefaults` and `agentOverrides` are gone** (see [Agents](#agents-ai--agent)).
- **`node` → `addon`**, and `external` → `addon` everywhere (cli 0.12.3 `6e8777b`, core 0.12.1 `62a8725`). Addons are declared in code with `wireAddon({ name, package })`, not with an `addons` field in the config.
- **`verboseMeta` is removed** (cli 0.12.93).
- **`pikku dev` runs each backend as its own process** when the project declares two or more. The parent runs codegen once and watches; each backend serves `.pikku/backends/<name>` on its `dev.port`. `--backend <name>` runs one; `--port` is refused with several. A single declared backend runs as it did.
- **`content` takes a `buckets` list, and the prefixes move to the backend.** Root `content` is `{ contentPath?, sizeLimit?, buckets }`: the shared directory and limit, and every bucket that exists. Each backend that uses content adds `backends.<name>.content: { buckets, uploadUrlPrefix?, assetUrlPrefix? }`: the buckets it may use (each must be in the root list) and its own route prefixes, because each backend is its own server. A backend with no `content` has no content access. `contentPath` and `sizeLimit` in a backend, and the prefixes at the root, are refused naming where they live. `pikku all` writes `.pikku/backends/<name>/content-buckets.gen.ts` with `type ContentBucket`; declare `content: ContentService<ContentBucket>` in your application types so an unlisted bucket fails to compile. This is a type check only, with no runtime allowlist. `pikku serve` takes `--backend <name>` when several backends are declared.

**Find:** `rg -n "\"(locale|startServerFnsFile|frontend|actors|personas|models|agentDefaults|agentOverrides|node|external|addons|verboseMeta|auth)\"\s*:" pikku.config.json`

### `createConfig` and generated files

- **`createConfig` dev fields are flat** (cli 0.12.26 `3aaed21`):

  ```ts
  // before
  export const createConfig = pikkuConfig(async () => ({
    dev: { db: true, content: true },
  }))

  // after
  export const createConfig = pikkuConfig(async () => ({
    sqliteDb: '.pikku-runtime/dev.db',
    content: {},
  }))
  ```

  `createConfig` lives in its own `config.ts`, which is where `pikku db` looks for it (cli 0.12.111 `274cab3`).

- **Generated files renamed:** `db/schema.d.ts` → `db/schema.gen.ts`, `versions.json` → `versions.pikku.json` next to `pikku.config.json`, and `pikku-nodes-meta.gen.json` → `pikku-addon-meta.gen.json`.
- **Scenario codegen moved to `.pikku/scenarios/`**, with its own `pikku-bootstrap-scenarios.gen.ts`. Production bootstraps no longer import step bodies (core 0.12.70 `dc3e11e`).
- **The generated `#pikku` leaves no longer export** `createScenarioRunner`, `flattenAnalyticsEvent` or the feature flag values. Import those from `pikku-flags-manifest.gen.js`, where they are named `declaredFeatureFlags`, `featureFlagsMeta` and `featureFlagsFallback` (cli 0.12.180 `62680bf`).

---

## Runtimes

- **Node ≥ 26** for every package. Node 24 was the minimum from core 0.12.58 (`daec082`).
- **Server and container entries run on `@pikku/bun-server`**, and the generated Dockerfile uses `oven/bun` (cli 0.12.177 `fa83945`). `@pikku/node-http-server` no longer carries the `dispatchJobs` / `dispatchSecret` shim. The remote job inbox is served by the `scaffold.remoteJobs` routes.
- **Dispatch routes fail closed** (`@pikku/cloudflare` 0.12.17 `c2d4f86`, `@pikku/node-http-server` 0.12.8 `b28e2da`). `POST /__pikku/queue-job` and `/__pikku/scheduler-job` reject every request until `PIKKU_DISPATCH_SECRET` is set on the worker and sent in `x-pikku-dispatch`.
- **A deployed Cloudflare Worker is always production** (core 0.12.138 `6f11bb5`). The adapter pins `NODE_ENV=production`, so 5xx responses no longer include the error message or stack.
- **The better-auth framework adapters moved** into `@pikku/next` and `@pikku/tanstack-start` (`c899301`).
- **Built entries listen on your configured `hostname`** (`@pikku/cli`, `@pikku/deploy-standalone`, `@pikku/deploy-cloudflare`). The standalone binary and the server and container entries bind `HOST` when it is set, otherwise the `hostname` that `createConfig` returns, otherwise `0.0.0.0`. An app whose config says `localhost` or `127.0.0.1` is unreachable from outside its container: set `HOST=0.0.0.0` on the deployment, or remove `hostname` from the config. **Find:** `rg -n "hostname" -g '*config*.ts' -g 'services.ts'`

Package names: the runtimes are published as `@pikku/express`, `@pikku/express-middleware`, `@pikku/fastify`, `@pikku/fastify-plugin`, `@pikku/next`, `@pikku/lambda`, `@pikku/cloudflare`, `@pikku/azure-functions`, `@pikku/bun-server`, `@pikku/node-http-server`, `@pikku/uws`, `@pikku/uws-handler`, `@pikku/ws`, `@pikku/tanstack-start` and `@pikku/modelcontextprotocol`.

**Find:** `rg -n "dispatchJobs|dispatchSecret|PIKKU_DISPATCH_SECRET|\"node\":\s*\"[<>=~^ ]*(18|20|22)"`

---

## Services

- **Runtime tables are declared, not created at boot** (cli 0.12.111 `274cab3`; `@pikku/kysely`). `ensurePikkuSchema` is replaced by `requirePikkuSchema`, which only checks that the tables exist and stops with a message naming `pikku db generate` and `pikku db migrate` when they are missing. `pikku db generate` writes only the tables your project's services use.
- **Lease services and workflow constructors**: see [Workflows](#workflows).
- **Secrets have to be set again** after the PBKDF2 change: see [Secrets, content and other removals](#secrets-content-and-other-removals). The KEK salt table (Kysely), hash field (Redis) or collection (MongoDB) is created on first use.
- **`@pikku/pg` → `@pikku/kysely-postgres`**, **`@pikku/auth-js` → `@pikku/better-auth`**, and **`@pikku/db-migrator` / `@pikku/sql-migrator` → `@pikku/migrator-sql`**. The old packages are deprecated stubs or were never published.

**Find:** `rg -n "ensurePikkuSchema|@pikku/(pg|auth-js|db-migrator|sql-migrator)\b"`

---

## `@pikku/better-auth`

### Plugin factories: only the `pikku*` names

**What:** the bare aliases were removed (better-auth 0.12.35 `14059e0`). A bare `ban()` in a `plugins: [...]` list looked like one of better-auth's own factories. The current exports are `pikkuBan`, `pikkuVirtualUser`, `pikkuCredentialOAuth` and `pikkuDelegatedAuth`.

```ts
// before
plugins: [ban(), actor({ secret }), credentialOAuth({...}), delegatedAuth({...})]

// after
import { pikkuBan, pikkuVirtualUser, pikkuCredentialOAuth, pikkuDelegatedAuth } from '@pikku/better-auth'
plugins: [
  pikkuBan(),
  pikkuVirtualUser({ verifyKey: await variables.get('VIRTUAL_USER_VERIFY_KEY') }),
  pikkuCredentialOAuth({...}),
  pikkuDelegatedAuth({...}),
]
```

**Find:** `rg -n "\b(ban|actor|credentialOAuth|delegatedAuth|fabric|pikkuActor|pikkuFabric)\("`

### The Fabric/Cloud plugin is removed

**What:** `pikkuFabric` and `FabricPluginOptions` are removed, together with the `fabric` registry entry (better-auth 0.12.55 `39dc189`). Pikku Studio Cloud now serves the operator sign-in route itself. `@pikku/better-auth` has no Cloud plugin. Remove the plugin from `auth.ts`, and remove `FABRIC_AUTH_PUBLIC_KEY` and `FABRIC_STAGE_ID` as well. The default impersonation gate admits only callers holding `admin:impersonate`.

**Find:** `rg -n "pikkuFabric|FabricPluginOptions|FABRIC_AUTH_PUBLIC_KEY|FABRIC_STAGE_ID"`

### Virtual user sign-in uses a signed statement

**What:** the shared actor and virtual-user secret is replaced by a short-lived, single-use EdDSA statement (better-auth 0.12.56 `a084c3b`). The app checks it against `VIRTUAL_USER_VERIFY_KEY`. `pikku dev` generates the key pair, and a deployed stage's deployer holds `VIRTUAL_USER_SIGNING_KEY`. `@pikku/jose` provides `JoseVirtualUserStatementVerifier`. In production, neither sign-in endpoint is registered.

```ts
// before
actor({ secret: await secrets.getSecret('SCENARIO_ACTOR_SECRET') })

// after
pikkuVirtualUser({ verifyKey: await variables.get('VIRTUAL_USER_VERIFY_KEY') })
```

Declare `VIRTUAL_USER_VERIFY_KEY` as an optional variable. Delete the `SCENARIO_*_SECRET` secret and any `wireVirtualUserSignIn` call. A stage that has to run scenarios still opts in with `PIKKU_ALLOW_VIRTUAL_USER_SIGN_IN`. Rename the user flag column too (see [Database changes](#database-changes)).

**Find:** `rg -n "SCENARIO_\w*SECRET|wireVirtualUserSignIn|OperatorSignIn|createMissing|PIKKU_PERSONA_CREATE_MISSING"`

### better-auth's `admin()` plugin is dropped; admin is scope-based

**What:** admin capabilities are scopes on an `admin` tree, not `user.role === 'admin'` (core 0.12.67 `ae4f59a`). The full `admin` scope still grants everything. better-auth's `admin()` plugin was then dropped (better-auth `20d8a39`).

- Remove `admin()` from `plugins`. Add `pikkuBan()` if you ban users.
- `callAdminApi`, `AdminApiHttpWire`, `syncProjectedAdminRole`, `projectedAdminRole` and `ADMIN_ROLE_SCOPES` are removed. `ADMIN_SCOPES`, `ADMIN_SCOPE_ROOT` and `ADMIN_SCOPE_TREE` are unchanged.
- User administration is exported as `createAuthUser`, `deleteAuthUser`, `revokeAuthUserSessions`, `setAuthUserBanned` and `setAuthUserPassword`.
- `user.role` and `session.impersonatedBy` are no longer declared. `pikku db generate` writes the migration. No code checks `user.role` as a fallback any more.

**Find:** `rg -n "\badmin\(\)|callAdminApi|AdminApiHttpWire|ProjectedAdminRole|ADMIN_ROLE_SCOPES|role\s*===\s*'admin'"`

### Virtual user verify key: checked at start-up, statements carry a `kid`

**What:** `VIRTUAL_USER_VERIFY_KEY` may now be a single key (unchanged) or a JSON list of `{ kid, publicKey }`. Two behaviours change for existing apps:

- A verify key that is not an Ed25519 SPKI (PEM or base64) now throws when `pikkuVirtualUser` or `JoseVirtualUserStatementVerifier` is constructed, instead of failing each sign-in. A valid key behaves exactly as before, and statements without a `kid` still verify.
- Statements minted by the CLI (`resolveStatementMint`) carry a `kid` header (the RFC 7638 thumbprint of the public key). `signVirtualUserStatement` stays synchronous and takes an optional precomputed `kid`. A verifier holding several keys rejects an unknown `kid`.

**Find:** `rg -n "signVirtualUserStatement|VIRTUAL_USER_VERIFY_KEY"`

### better-auth 1.7

`@pikku/better-auth` now uses better-auth 1.7.5 (`dfd7019`). Code that calls better-auth's internal adapter directly needs these changes: `findAccountByProviderId(accountId, providerId)` → `findAccountByKey({ providerId, accountId })`, `createUser` takes the provisioning source as its second argument, and `generateState` takes its link target by name.

---

## Frontend and removed packages

- **`@pikku/react`**:
  - The react-i18next shim is removed (react 0.12.4 `68c69b5`). `@pikku/react/i18n`, `useI18n` and `I18nProvider` are gone. Use Paraglide's `m()`.
  - The dev "Sign in as …" switcher is removed (cli 0.12.187 `8606fd7`): `useDevVirtualUsers`, `signInAsVirtualUser`, and the earlier `useDevActors` and `<DevActorSwitcher>`. To sign in with one click, post a virtual user id to `/auth/sign-in/switch-virtual-user`.
- **Removed packages:** `@pikku/mantine` (use Tailwind and shadcn), `@pikku/react-layout-panel` (now a shadcn registry item), `@pikku/cucumber` (use `pikkuFeature`, `pikkuScenario` and `pikkuScenarioStep`), `@pikku/shadcdn` (use `npx shadcn add`), and `@pikku/console` (see [the Console](#the-pikku-console-is-no-longer-served-by-the-cli)).
- **`@pikku/code-edit`**: the brand placeholder helpers, Unsplash search and site crawling are removed (`862a4f5`).
- **`@pikku/addon-flow`**: `flow:map` → `flow:fanout` (`cb079cc`).
- **`@pikku/addon-console`**: `getAddonMeta` is paginated (`{ cursor?, limit?, … }` → `{ packages, total, nextCursor }`), and the `oauth-*` functions are removed.

**Find:** `rg -n "@pikku/(mantine|react-layout-panel|cucumber|shadcdn|console)\b|@pikku/react/i18n|useI18n|useDev(Actors|VirtualUsers)|DevActorSwitcher|flow:map"`

---

## Database changes

Apply these renames **before** the first boot on the new version, then run `pikku db generate` and `pikku db migrate` to create what is new. The runtime no longer creates or alters tables.

```sql
-- Agent tables (core 0.12.84). MongoDB collections are renamed the same way.
ALTER TABLE ai_threads        RENAME TO agent_threads;
ALTER TABLE ai_message        RENAME TO agent_message;
ALTER TABLE ai_tool_call      RENAME TO agent_tool_call;
ALTER TABLE ai_working_memory RENAME TO agent_working_memory;
ALTER TABLE ai_run            RENAME TO agent_run;
ALTER TABLE ai_run_score      RENAME TO agent_run_score;

-- Virtual user runs and schedules (core 0.12.142)
ALTER TABLE virtual_user_run      RENAME COLUMN persona TO virtual_user_id;
ALTER TABLE virtual_user_schedule RENAME COLUMN persona TO virtual_user_id;
DROP INDEX idx_virtual_user_run_persona;
CREATE INDEX idx_virtual_user_run_virtual_user_id ON virtual_user_run (virtual_user_id, created_at);

-- better-auth user flag (better-auth 0.12.56)
ALTER TABLE "user" RENAME COLUMN actor TO virtual_user;
```

Created by `pikku db generate`:

- the `pikku_lease` table, for every project that runs workflows or uses `leaseService`;
- `workflow_step.lease_expires_at` (`bigint`, epoch milliseconds);
- the `audit` and `virtual-user` tables, which used to be created at boot;
- the removal of `user.role` and `session.impersonatedBy` once `admin()` is dropped, and the `banned`, `banReason` and `banExpires` columns that `pikkuBan()` adds.

`templates/online-shop/db/sqlite/` and `templates/starter/db/sqlite/` contain the rename migrations as they were applied to those projects.

### Declaring tables in `db/tables.ts`

`db/tables.ts` now holds a plain declaration: `defineTables` from `#pikku/db`, one entry per table with its `columns`, and the annotations on the columns. See [Declaring tables](./db-tables.md). It is opt-in: an app with no `db/tables.ts` and hand-written migrations behaves as before.

The earlier shape is gone, with no fallback. `pikku db generate`, `migrate` and `check` stop on a `db/tables.ts` that exports `statements`, and say so. The pieces that shape used are removed from `@pikku/kysely`: `defineTables`, `requiredType`, and the `AppTables`, `SchemaStatementFactory` and `ForeignKeyTarget` types. `PikkuSchema`, `compileTables`, `tableRequirements`, `pikkuSchemas`, `applyPikkuSchemas` and `requiredPikkuSchemas` stay.

Before:

```ts
import { defineTables, requiredType } from '@pikku/kysely'

export const tables = defineTables({
  requires: [{ table: 'user', column: 'id', owner: 'Better Auth' }],
  statements: [
    (db, types, ctx) =>
      db.schema
        .createTable('note')
        .addColumn('noteId', ctx.key, (col) => col.primaryKey())
        .addColumn('body', ctx.text, (col) => col.notNull())
        .addColumn('userId', requiredType(types, 'user', 'id'), (col) =>
          col.notNull().references('user.id').onDelete('cascade')
        ),
    (db) =>
      db.schema.createIndex('note_user_id_idx').on('note').column('userId'),
  ],
  annotations: { note: { body: { security: 'pii' } } },
})
```

After:

```ts
import { defineTables } from '#pikku/db'

export const tables = defineTables({
  note: {
    columns: {
      noteId: { type: 'key', primaryKey: true },
      body: { type: 'text', required: true, security: 'pii' },
      userId: { references: 'user.id', onDelete: 'cascade', required: true },
    },
    indexes: [{ columns: ['userId'] }],
  },
})
```

- `ctx.key` is `type: 'key'`, `ctx.text` is `type: 'text'`; `.notNull()` is `required: true`.
- `requires` and `requiredType` go: a `references` without a `type` takes the target's type from the migrations.
- `annotations.<table>.<column>` moves onto the column itself.
- An index keeps its name if you give it one (`indexes: [{ columns: ['userId'], name: 'note_user_id_idx' }]`); the default is `<table>_<columns>_idx`. Name it whenever a deployed index already has another name, or generate writes a second one.
- A foreign key's `onDelete` defaults to `restrict`; write `cascade` where the old statement did.
- A statement the declaration cannot express (a view, an expression index) has no place in `db/tables.ts`. It goes in a hand-written migration.
- A table something else creates, which the old shape could only reach through `annotations`, is declared with `declareOnly: true`: it gets types and annotations, and no SQL.

Run `pikku db generate` after converting. A declaration that matches the existing migrations writes nothing and reports `app-tables` as covered; a difference is refused with the column and the change named, so fix the declaration until it is covered.

To move an app that has no `db/tables.ts` yet:

1. Create `db/tables.ts` and declare the existing tables as they stand, one at a time if you like. A table you leave out stays hand-written.
2. If the project has a `db/annotations.ts`, move each table's entries onto its columns in `db/tables.ts`, then delete that file. `pikku db generate` refuses to run while it exists. See [`db/annotations.ts` is removed](#dbannotationsts-is-removed).
3. Run `pikku db generate`. A table that matches its migrations is adopted and not created again. If it differs, generate refuses and names the column and the difference. Fix the declaration, not the migration. Then run `pikku db migrate`.
4. From here on, change the declaration and run `pikku db generate`. Existing migration files stay as they are.

**Find:** search for `statements:` and for `defineTables`, `requiredType`, `AppTables`, `SchemaStatementFactory` and `ForeignKeyTarget` imported from `@pikku/kysely`.

### Column annotation types moved to `#pikku/db`

`ColumnAnnotation` and `TableAnnotations` are no longer exported from `@pikku/kysely`. Import them from `#pikku/db`, which also holds the new plain table declaration types (`defineTables`, `TablesDeclaration`, `ColumnDeclaration`, `OnDelete`):

```ts
import type { ColumnAnnotation, TableAnnotations } from '#pikku/db'
```

### `db/tables.ts` imports from `#pikku/db`

An app reaches Pikku through the generated `#pikku` alias, and that includes `db/tables.ts`. `pikku all` writes `.pikku/db/index.ts`, a forwarder of `@pikku/core/db`, and the commands that load `db/tables.ts` (`db generate`, `db codegen`, `db migrate`, `db export`, `all`) write it first, so it exists on a fresh clone with no `.pikku`. Importing `defineTables`, `ColumnAnnotation`, `TableAnnotations` or any declaration type from `@pikku/core/db` is now a `core-import` error from `pikku validate`, which names `#pikku/db`:

```ts
import { defineTables } from '#pikku/db'
```

In an addon the generated tree is `.pikku/addon`, so the import is `#pikku/addon/db`. In an app the `imports` map carries the usual `"#pikku/*": "./.pikku/*/index.ts"` entry. An addon publishes only `dist`, so its `imports` map points at `./dist/.pikku/*/index.js` and the `./.pikku/*/index.ts` form goes in its `tsconfig.json` `paths`. A scaffolded project already has these.

**Find:** search for `@pikku/core/db`.

Find affected code by searching for `ColumnAnnotation` and `TableAnnotations` imported from `@pikku/kysely`.

A declared foreign key now defaults to `onDelete: 'restrict'` instead of always cascading. Write `onDelete: 'cascade'` on a column that relied on it.

### `db/annotations.ts` is removed

Column annotations live on the columns in `db/tables.ts`, and nowhere else. `pikku db migrate`, `generate`, `check` and `pikku validate` refuse a project that still has `db/annotations.ts`, with one sentence pointing here. Nothing falls back to it, so a classification it held would otherwise stop applying without a word.

Removed with it:

- `pikku db annotate`, which wrote `db/annotations.ts` for you.
- `.pikku/db/classification-map.gen.d.ts` and its `DbClassificationMap` type, which the file was written against.
- The scaffolder that created an empty `db/annotations.ts` on first migrate.

`db/annotations.gen.json` stays: the console, codegen and coercion read it. `pikku db migrate` now writes it from `db/tables.ts` alone, and deletes it when there is no `db/tables.ts`.

The fields keep their names: `security`, `form`, `keyId`, `classification` (the anonymize strategy), `kind`, `tsType`, `format`, `description`. A table your migrations create is declared `declareOnly: true`: it gets its types and annotations, and no SQL is generated for it. Give each column its `type` as the migration made it (`pikku db generate` names any mismatch). Table and column keys may be camelCase or snake_case. A map nested under a schema name (`{ app: { user: … } }`) becomes bare table names.

Before:

```ts
// db/annotations.ts
import type { DbClassificationMap } from '../.pikku/db/classification-map.gen.d.ts'

export const classifications = {
  user: {
    email: { security: 'pii', classification: 'fake:email' },
    apiKey: { security: 'secret', form: 'wrapped' },
    createdAt: { kind: 'date' },
  },
} satisfies DbClassificationMap
```

After:

```ts
// db/tables.ts
import { defineTables } from '#pikku/db'

export const tables = defineTables({
  user: {
    declareOnly: true,
    columns: {
      email: { type: 'text', security: 'pii', classification: 'fake:email' },
      apiKey: { type: 'text', security: 'secret', form: 'wrapped' },
      createdAt: { type: 'timestamp', kind: 'date' },
    },
  },
})
```

Then delete `db/annotations.ts` and run `pikku db migrate`. A column you do not list stays `private`, as before.

**Find:** `db/annotations.ts`, `DbClassificationMap`, `classification-map.gen.d.ts` and `pikku db annotate` in scripts.

### `PikkuSchema` is a table declaration, not a list of statements

A `PikkuSchema` from `@pikku/kysely` now holds `tables` (a `TablesDeclaration` from `@pikku/core/db`) where it held `statements`. `compileTables` turns the declaration into DDL, and its `requires` are read off any `references` that point outside it. DDL a declaration cannot express goes in `extraStatements`, which run after the tables and their indexes:

```ts
const schema: PikkuSchema = {
  name: 'orders',
  tables: {
    orders: {
      columns: {
        id: { type: 'key', primaryKey: true },
        userId: { references: 'user.id', onDelete: 'cascade', required: true },
      },
      indexes: [{ name: 'idx_orders_user', columns: ['userId'] }],
    },
  },
  foreignOwner: 'Better Auth',
}
```

A schema that still has builder statements moves them to `extraStatements` with `tables: {}`, and keeps any `requires` they need. A declaration emits its tables first, then their indexes, so a schema that interleaved them now writes the same statements in that order.

**Find:** search for `statements:` in objects typed `PikkuSchema`.

### `pikku db migrate` warns about sensitive-looking column names

`pikku db migrate` (and `reset`) now warns, with PKU486 and PKU487, about a column whose name reads like personal data or a credential and that has no `security` annotation. These are warnings only: nothing fails unless you pass `--fail-on-warn`. Nothing else changes. A column with no annotation was already `private` and still is, so the generated types and the manifest are the same as before.

- PKU486: a name like `email`, `phone`, `first_name`, `address`, `dob`, `ssn`, `ip`, `lat`, or `name` on a person table. Declare `security: 'pii'`.
- PKU487: a name like `password`, `api_key`, `token`, `client_secret`, `credential`. Declare `security: 'secret'`, with `form: 'hashed'` for a value you only verify, or `form: 'wrapped'` | `'sealed'` for a value you read back.

Any explicit `security` ends the warning, `private` included, except `public` on a name that looks like pii. Tables that Better Auth, the runtime or an addon create are skipped. Booleans, dates and numbers are skipped, as are names ending `_at`, `_count`, `_id`, `_type`, `_ref` or `_verified`.

**Find:** run `pikku db migrate` and read the PKU486 and PKU487 lines.

### HTTP method values in telemetry follow OpenTelemetry

HTTP function spans now carry uppercase `http.request.method` values such as `GET` and `POST`. Filters covering data on both sides of the upgrade should handle both cases. Unrecognized methods are recorded as `_OTHER`. The Pikku route and request APIs still use lowercase methods.

### Run telemetry moves to OTLP; `.pikku/runs` is gone

`pikku dev` and `pikku all` no longer write run samples to `.pikku/runs`, and the run-telemetry middleware (`packages/cli/src/utils/run-telemetry.ts`) is deleted. Nothing reads those files any more.

Spans, logs and process metrics now leave a standalone binary and `pikku serve` over OTLP/HTTP, and only when asked:

- Set `OTEL_EXPORTER_OTLP_ENDPOINT` or `PIKKU_OTLP_ENDPOINT` to export all signals. `PIKKU_TELEMETRY=0` disables telemetry.
- `PIKKU_OTLP_HEADERS` applies to every signal; `PIKKU_OTLP_TRACES_HEADERS`, `PIKKU_OTLP_LOGS_HEADERS` and `PIKKU_OTLP_METRICS_HEADERS` add to one signal. For GreptimeDB put `x-greptime-pipeline-name=greptime_trace_v1` on the traces variable only.
- A non-loopback endpoint needs `PIKKU_OTLP_ALLOW_REMOTE=1` and `https`. Credentials in the URL, or a malformed headers value, stop the process at boot.
- The generated Kysely database now records a `db.*` child span under the function span when telemetry is on.

The table covers Pikku-specific variables. See [runtime telemetry](./telemetry-sinks.md) for standard OpenTelemetry endpoint and queue settings.

| Variable                                                                             | Default                                        | Meaning                                                                                                                                                                   |
| ------------------------------------------------------------------------------------ | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PIKKU_OTLP_ENDPOINT`                                                                | unset (off)                                    | OTLP/HTTP base URL. Unset means no exporter, no timer, no connection.                                                                                                     |
| `PIKKU_TELEMETRY`                                                                    | unset                                          | `0`, `false` or `off` (trimmed, any case) turns telemetry off even when an endpoint is set.                                                                               |
| `PIKKU_OTLP_ALLOW_REMOTE`                                                            | unset                                          | `1` allows a non-loopback host. The endpoint must then be `https`.                                                                                                        |
| `PIKKU_OTLP_HEADERS`                                                                 | none                                           | `k=v,k2=v2`, sent with every signal.                                                                                                                                      |
| `PIKKU_OTLP_TRACES_HEADERS`, `PIKKU_OTLP_LOGS_HEADERS`, `PIKKU_OTLP_METRICS_HEADERS` | none                                           | Added to one signal only.                                                                                                                                                 |
| `PIKKU_OTLP_LOG_LEVEL`                                                               | `info`                                         | Lowest level forwarded as an OTLP log. An unknown name logs a warning and uses `info`.                                                                                    |
| `PIKKU_OTLP_LOG_FIELDS`                                                              | unset                                          | `1` also exports an object's fields as log attributes (sensitive names redacted). Off by default: only the message text leaves.                                           |
| `PIKKU_OTLP_OUTCOME_PRODUCER`                                                        | unset                                          | Supervisor-assigned ID unique to this boot. HTTP roots carry the ID and a completion sequence for incident monitoring. Skipping a root disables sequencing until restart. |
| `PIKKU_OTLP_SQL_TEXT`                                                                | unset                                          | `1` records the (parameterless) SQL text on `db.*` spans. Off by default.                                                                                                 |
| `PIKKU_OTLP_SERVICE_NAME`                                                            | `PIKKU_PROJECT`, else the unit or project name | `service.name`.                                                                                                                                                           |
| `PIKKU_STAGE`, `PIKKU_PROJECT`                                                       | none                                           | Resource attributes when set.                                                                                                                                             |

Fails closed, at boot (exit 1), never by silently dropping telemetry: a non-loopback host without `PIKKU_OTLP_ALLOW_REMOTE=1`; a non-loopback `http` endpoint; credentials in the URL; a query string, fragment or trailing `?` or `#` in the URL (send credentials in a headers variable); a malformed headers value; a non-http(s) or unparsable URL. Error messages never echo the URL, only the host of a refused remote endpoint.

Logs export the message text only. Object fields leave only with `PIKKU_OTLP_LOG_FIELDS=1`, and then any field whose name contains `token`, `secret`, `password`, `pwd`, `pass`, `auth`, `cookie`, `key`, `credential`, `session`, `bearer`, `jwt`, `otp`, `pin`, `ssn`, `sig`, `salt`, `dsn`, `csrf`, `xsrf`, `sid`, `cvv`, `card`, `oauth`, `url`, `headers` or `connection` is exported as `[redacted]`. Message text and exported strings are scrubbed best-effort for URL userinfo, `Bearer` tokens, `Authorization` headers and `token=`/`key=`/`secret=`/`password=`/`sig=`/`code=` pairs; do not put secrets in messages.

**Find:** search for `.pikku/runs` and for imports of `run-telemetry`. Anything that read the samples should read the exported spans instead.

## Messaging wiring

Use `wireMessaging` from `#pikku/messaging` in apps and `@pikku/core/messaging` in libraries.
Run `pikku update --update` to migrate named imports, calls and re-exports
from `@pikku/core/gateway` and `#pikku/gateway`, then run `pikku all` to
regenerate the project. This covers both `wireGateway` and `wireMessagingGateway`.
Use the direct `wireMessaging(...)` spelling so the inspector can find the wiring.

The new type names are `MessagingAdapter`, `InboundMessage` and `OutboundMessage`.
The codemod recognizes `wire.gateway.send` in Pikku callbacks and converts it
to `wire.messaging.reply`. Check namespace imports, destructured handlers and
custom wrappers manually. Replace `wire.gateway.gatewayName` with `wire.messaging.name`.

The listener service is now `LocalMessagingService` from
`@pikku/core/services/local-messaging`. Slack apps replace `@pikku/gateway-slack`
with `@pikku/addon-slack`, and import `SlackMessagingAdapter` from `@pikku/addon-slack/messaging`. Check the package name in workspace catalogs or
custom dependency ranges after updating. Update any external consumers of
generated metadata to read `messaging`, including deployment manifests.

For runtime status, grant `admin:messaging:read` to roles that need it and
read `messaging` from `admin:messagingStatus`. If you already applied the
earlier runtime status schema, preserve its rows by renaming the table in
your migration before generating a new schema diff. For example, on PostgreSQL
run `ALTER TABLE pikku_gateway_status RENAME TO pikku_messaging_status` if
only the old table exists. New installations can use the generated schema.

## Messaging setup moves into `definePlugin`

In `definePlugin`, rename `gateways` to `messaging`. Each key matches the `platform` on a `wireMessaging` registration. Studio uses this metadata to guide setup. See [Messaging setup](./pikku-studio-screens.md#messaging-setup) for the available steps and validation rules.

- `PKU372`: a `wireMessaging` with a `platform` that no `definePlugin` sets up is a warning, and a failure under `pikku all --strict-meta`, so `pikku validate --strict --codegen` now fails on it. Add the platform's `messaging` entry to the `definePlugin` of an addon wired with `ui: true` (an addon's `definePlugin` is only read for a `wireAddon` with `ui: true`), or to the app's own `definePlugin`.
- `PKU373`: a `keys` step of the app's own `definePlugin` that names a secret no `defineSecret` declares is a warning, and a failure under `--strict-meta`. The typed `definePlugin` also types `secret` as one of the declared secret ids (any string when the app declares none). Declare the secret, or fix the name.
- `PKU345` also refuses an empty `setup: []`.
- `PKU371`: a second `definePlugin` in one package silently replaced the first. It is now a build error naming both files; merge them into one call.

A main app now gets the typed `definePlugin` at `#pikku/screens`, as an addon gets `#pikku/addon/screens`; import it from there to have the app's message keys and functions checked.

## Trigger wording moves onto `wireTrigger`, webhook source setup into `definePlugin`

`wireTrigger` takes an optional `title` next to its `description`, plain English strings recorded in the trigger meta. Studio words a trigger from them, so `definePlugin` has no `triggers` field. It takes `triggerSources`, keyed by a `wireTriggerWebhookSource`'s name, so a package says how a person connects a webhook source without any code at runtime; see [pikku-studio-screens.md](./pikku-studio-screens.md#triggers-and-trigger-sources). A setup step gains the kind `manual` (something only a person can do at the provider's console), for gateways too. The checks are new:

- `PKU374`: a `wireTrigger` that no `wireTriggerSource` and no webhook source (named before the colon of `<source>:<event>`; a source name that holds a colon, like `acme:eu`, is matched by its longest prefix) can fire is a warning, and a failure under `pikku all --strict-meta`. A trigger named under a `wireAddon` namespace is not checked, and one inside an addon is left to the addon bans (PKU920).
- `PKU375`: a `wireTriggerSource`, or a webhook source of the package, with no `wireTrigger` is a warning, always. A `disabled` trigger counts as wired.
- `PKU376`: a wired trigger with no `description` is a warning, and a failure under `--strict-meta`, so `pikku validate --strict --codegen` now fails on it. A `title` is not required. A trigger an addon words (it fires from a webhook source the addon ships, or is named under a `wireAddon` namespace) is not checked, and a `disabled` trigger is not wired.
- `PKU377`: a webhook source of the package with no `triggerSources` entry is a warning, and a failure under `--strict-meta`.
- `PKU378`: a `keys` step of a `triggerSources` entry in this app's own `definePlugin` must name a secret a `defineSecret` declares (a provider API key, say) or the credential the source verifies with; any other is a warning, and a failure under `--strict-meta`. A source with no `verify` has no credential, so only a declared secret passes. An addon's `definePlugin` is not checked, as for PKU373.

A webhook source's event whose schema is an identifier with no traceable vendor (a hand-written `~standard` object, or an unknown library) is no longer a build error: it is a PKU489 warning, and the event is recorded without a schema.

Each webhook source's `events` also records, for an event whose schema is an exported variable, the name of its JSON schema under `eventSchemas` in the generated meta. An event whose schema is written inline has none, and the build warns.

**Find:** `pikku all --strict-meta` (or `pikku validate --strict --codegen`) now reports PKU376 for every `wireTrigger` without a `description` and PKU377 for every webhook source you wire without a `triggerSources` entry. Add `description` (and, if you like, `title`) to each `wireTrigger`, and the setup entry to your `definePlugin`.

## Move email to messaging

Replace the singleton `emailService` with `messaging: { email: ... }` in host services, and send with `messaging.email.send(input)`. The project type is `messaging: { email: EmailService }`. Run code generation again. The local scenario spy records `email.send`.

## Emails are rendered before they are sent

**What:** `messaging.email.send` takes a text or an HTML email and nothing else. Removed with no alias:

| Removed                                                                                                                                                              | From                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `template` on a send, `SendTemplateEmailInput`                                                                                                                       | `@pikku/core/services`  |
| `TemplateEmailService`, `TypedEmailService`, `TemplateEmailInput`, `TemplateEmailServiceOptions`, `TemplateRender`, `TemplateRenderingEmailService`, `RenderedEmail` | `@pikku/core/services`  |
| `renderTemplate` on `LocalEmailService`                                                                                                                              | `@pikku/core/services`  |
| the type parameter of `createEmailProvider` and `EmailContent`                                                                                                       | `@pikku/core/messaging` |
| the `Emails` step of `pikku all`, `.pikku/email/pikku-emails-meta.gen.json`, and the emails watch and re-render of `pikku dev`                                       | `@pikku/cli`            |
| `@pikku/react-email/dev`                                                                                                                                             | `@pikku/react-email`    |

`@pikku/react-email` itself stays, as an optional build tool for emails written in React. Neither core nor the CLI knows about it.

**Before:**

```ts
// services.ts
const emailService = new TemplateEmailService({
  emails,
  delegate: existingServices?.messaging?.email,
})

// a function
await messaging.email.send({
  to: user.email,
  template: { name: 'welcome', data: { firstName: user.name } },
})
```

**After:**

```ts
import { renderEmail } from '@project/emails'

await messaging.email.send({
  to: user.email,
  ...renderEmail({ name: 'welcome', data: { firstName: user.name } }),
})
```

1. Render at each send, as above. Any renderer that returns `{ subject, html, text }` works: an email published in Appi, a `packages/emails` you keep, or plain `subject` and `text`. The `x-pikku-email-template` header is no longer added: pass it in `headers` if something reads it.
2. Delete the `TemplateEmailService` from `services.ts`, hand `existingServices.messaging` on, and type it `messaging: { email: EmailService }`. Remove `messaging` from `allowShadowedServices`. A language you passed as `defaultLocale` is now chosen at the render.
3. If you keep a `packages/emails`, build it yourself. `pikku all` and `pikku dev` import the built module and no longer build it: put its own `build` before them in the project's scripts, and in CI. To see an edit under `pikku dev`, build the package and restart.
4. A sign-in method turned on by an older `@pikku/code-edit` sends a template from `auth.ts`: change those sends too. Newly added ones send a short plain-text email, which you can replace with a rendered one.
5. The online-shop and field-service starters have no `packages/emails` any more, and `pikku validate` no longer checks its `brand.ts`. A project created from an older starter keeps its own.

**Compiler:** a project that pins emails published in Appi builds them with Appi's artifact compiler, installed in that project. Pikku needs no compiler for a rendered email.

**Order:** a project that publishes its emails from Appi moves its sends to the rendered form first, which already works with the previous release, and updates Pikku second. Update `@pikku/core`, `@pikku/cli`, `@pikku/code-edit` and `@pikku/react-email` together.

**Rolling back:** pin the last set that renders templates: `@pikku/core@0.12.180`, `@pikku/cli@0.12.238` and `@pikku/react-email@0.12.4`. Rendered sends work with it unchanged, so only step 2 has to be undone, and only if templates are still sent.

**Find:** `rg -n "TemplateEmailService|TypedEmailService|SendTemplateEmailInput|template: \{|pikku-emails-meta|react-email/dev"`
