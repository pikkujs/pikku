# @pikku/test

## 0.12.11

### Patch Changes

- c10a8b2: Rate limits on Valkey run as one atomic function, and total the calls they refuse per route or tool and hour. Read the totals with `rateLimitService.refusals({ since })`. `RedisRateLimitService` also takes an ioredis `Cluster`, needs Valkey or Redis 7 with a login that may use `FUNCTION` and `FCALL`, and starts new windows once after the upgrade.

  Atomic functions can write before a refusal returns, expire a key with `store.expire` and read what is left with `store.remaining`. A loop that both checks and writes items no longer compiles, because a later item's refusal kept the earlier items' writes: check in one loop and write in a second.

- Updated dependencies [7f2ddba]
- Updated dependencies [e310c57]
- Updated dependencies [cd65d07]
- Updated dependencies [aa1eebd]
- Updated dependencies [ff9b06d]
- Updated dependencies [a467492]
- Updated dependencies [7447dd8]
- Updated dependencies [c10a8b2]
- Updated dependencies [4e73fb7]
- Updated dependencies [2ebaed0]
- Updated dependencies [ec06d46]
- Updated dependencies [7d9a689]
- Updated dependencies [2c9a150]
- Updated dependencies [6b12a2d]
- Updated dependencies [cb3441c]
- Updated dependencies [10137ee]
- Updated dependencies [3deb655]
- Updated dependencies [e8fc9d3]
- Updated dependencies [6df5720]
- Updated dependencies [61bdf54]
- Updated dependencies [4c9120e]
- Updated dependencies [fb96fd7]
- Updated dependencies [992857b]
- Updated dependencies [18d38f9]
- Updated dependencies [f21ded5]
- Updated dependencies [8bdea52]
- Updated dependencies [d7a3367]
- Updated dependencies [2b5753b]
- Updated dependencies [23b118b]
- Updated dependencies [b049039]
- Updated dependencies [386cbbc]
- Updated dependencies [216799c]
- Updated dependencies [6b3af55]
- Updated dependencies [0e1dd70]
- Updated dependencies [fb245ca]
- Updated dependencies [a6a12fd]
- Updated dependencies [9eeb796]
  - @pikku/core@0.12.181

## 0.12.10

### Patch Changes

- 6f6d2ca: An administrator can see which relationships an app stores. `admin:graphListRelations` and `admin:graphEdges` are new, read-only and gated by the new `admin:graph:read` scope. For a graph that keeps history they read the links in effect at a moment, each with the time it took effect. Wiring the admin addon still creates no graph tables in an app that uses no graph.

  A `GraphService` and its `temporal` store may now offer `catalog`, which lists the relations and edges they hold. The memory and Kysely providers do. `catalog` can no longer be the name of a graph declared for generated functions.

- c081896: An administrator can see which time series an app holds. `admin:timeSeriesListScopes`, `admin:timeSeriesOverview` and `admin:timeSeriesReadings` are new, read-only and gated by the new `admin:timeSeries:read` scope. An app that records nothing gets no table for it.

  A `TimeSeriesService` may now offer `catalog`, which lists the names, scopes and series that hold readings. The memory and Kysely providers do. `catalog` can no longer be the name of a definition.

- Updated dependencies [6f6d2ca]
- Updated dependencies [c081896]
- Updated dependencies [8a9c4df]
  - @pikku/core@0.12.180

## 0.12.9

### Patch Changes

- 3ba23a8: A temporal graph can take a node out of its history: `graph.<name>.anonymise(scope, node)` replaces its ID with a random one and keeps every record, and `graph.<name>.erase(scope, node)` deletes every record to or from it. A custom `TemporalGraphStore` must now implement `anonymise` and `erase`.
- Updated dependencies [d32fbd6]
- Updated dependencies [e4a577e]
- Updated dependencies [3ba23a8]
  - @pikku/core@0.12.179

## 0.12.8

### Patch Changes

- 27b14b2: Add `defineTimeSeries` and the injected `timeSeries` service: scoped readings of numbers and text with retry ids, range and aggregate queries, in-memory and Kysely (SQLite, PostgreSQL) providers, and support inside addons. `ColumnType` gains `double`.

  Named graphs now work inside addons too, and a `double` collection column reads as a number.

- Updated dependencies [ce1fd36]
- Updated dependencies [9f8db8c]
- Updated dependencies [5441207]
- Updated dependencies [97ca624]
- Updated dependencies [4c6dc68]
- Updated dependencies [ef874cc]
- Updated dependencies [27b14b2]
- Updated dependencies [f299afb]
- Updated dependencies [36550ed]
  - @pikku/core@0.12.177

## 0.12.7

### Patch Changes

- 1ecc75b: Enable native heartbeat on local WebSockets by default. Set heartbeat to false to opt out. Set resume to true for authenticated logins with a stable sessionId and sessionStore. Apply the migration for the existing channels table before upgrading SQL channel stores. The SDK reconnects after transport loss, retains channel state and restores subscriptions that pass authorization again.
- 382dc58: Rename declarative workflows to `pikkuFlow` and expose node state and branching on `wire.flow`. Change `scaffold.graph` to `scaffold.flow`, then run `pikku update --update` and `pikku all`. The built-in functions now use `@pikku/addon-flow` and the `flow:` namespace. Drain runs that still reference `graph:*` before switching.
- 1106fa4: Expose exported graphs and messaging providers as typed named services. Generate provider imports per deployment and report dynamic registry access with PKU958. Use `dynamicServices: ['messaging']` or `dynamicServices: ['graph']` on functions that intentionally select providers at runtime.

  Remove `MessagingRegistry.add`. Register providers through exported `wireMessaging` declarations. Tests can supply providers for one test with `setTestMessagingProviders(t, providers)` from `@pikku/test`.

- 81b4e3a: Node.js 26 is now the minimum. Node 24 and older are no longer supported. Projects and addons that `pikku` creates depend on `@types/node` 26.
- 38efe5f: Use the OpenTelemetry SDK for runtime traces, metrics and logs. Configure processors and readers at startup through @pikku/otel. Replace the OTLP sink registry with an injected live run feed and support Cloudflare Worker trace delivery over diagnostics channels.
- b144576: Declare a graph `temporal: true` to keep the history of its edges: write with `{ at }`, and read what was in effect at a moment, as known at a moment, with `at(validAt, { knownAt })`. Providers add it as `GraphService.temporal`; `InMemoryGraphService` and `KyselyGraphService` do. Run `pikku db generate` and `pikku db migrate` to install `pikku_graph_history`. History is stored apart from plain edges and is never erased. Graph walks on SQLite databases without `ANALYZE` no longer read every edge at each step.
- Updated dependencies [7e59d26]
- Updated dependencies [f94d02a]
- Updated dependencies [1ecc75b]
- Updated dependencies [382dc58]
- Updated dependencies [7762181]
- Updated dependencies [3d3decf]
- Updated dependencies [38efe5f]
- Updated dependencies [43af444]
- Updated dependencies [7762181]
- Updated dependencies [7d89452]
- Updated dependencies [1106fa4]
- Updated dependencies [81b4e3a]
- Updated dependencies [b7795e4]
- Updated dependencies [bc2d77d]
- Updated dependencies [38efe5f]
- Updated dependencies [db3652b]
- Updated dependencies [fe5ce90]
- Updated dependencies [1ec5dbd]
- Updated dependencies [1106fa4]
- Updated dependencies [a001d76]
- Updated dependencies [b144576]
  - @pikku/core@0.12.176

## 0.12.6

### Patch Changes

- 3441484: Allow incident readers to detect recently completed HTTP failures from longer requests. Telemetry stores can apply the new completion interval before limiting root spans. The shared store tests check the interval boundaries.
- 1787069: Workflow summary for consoles: `WorkflowRunService.getWorkflowSummary({ since })` returns per-workflow run counts by status since a date, runs running now, the latest start, the top failed steps, slow running runs and approximate storage, all from indexed queries and write-time counters. `clearRuns` deletes a workflow's finished runs older than a date, `recountStorage` backfills the storage counters, and `listRunPage` pages through every run of a workflow by keyset (sorted by start, last update, status or duration). The admin addon exposes them as `getWorkflowSummary`, `clearWorkflowRuns`, `recountWorkflowStorage` and the list function `listWorkflowRuns`. Kysely stores keep the counters, and the listing's extra indexes on `workflow_runs`, in a new optional `workflow-storage` schema; run `pikku db generate` and `pikku db migrate` to create it.

  The admin functions take dates as ISO 8601: a bare date (`2026-03-01`, UTC midnight) or a timestamp with `Z` or an offset. A timestamp without a zone is refused, since JavaScript would read it in the server's zone. A run filter gives each field once; an empty status list selects no runs.

  Upgrading a Redis store: the summary, the run listing and `clearRuns` read indexes that only runs written after the upgrade are in. Run `recountStorage()` (or the admin `recountWorkflowStorage`) once, while workflow writes are quiet, to index the runs written before it. `clearRuns` leaves a `cancelled` run alone for `CANCELLED_CLEANUP_GRACE_MS` (5 minutes) after its last update, since compensation may not have started yet.

  A `listRunPage` cursor whose sort values are not ones the store hands out (a start time that is not a time, say) is refused with `BadRequestError` instead of returning an empty page. On MongoDB, writing a step for a run that no longer exists, or that a cleanup has claimed, throws `WorkflowRunNotFoundError` and leaves no step behind.

  On MongoDB, a deletion that was interrupted leaves its run claimed and hidden, with some of its steps already gone. The next `clearRuns` for that workflow finishes it once the claim's lease has lapsed, whatever that call's own cutoff, statuses or `keepFailed`, and counts it among the runs it deleted.

- Updated dependencies [c4b11aa]
- Updated dependencies [64f13c1]
- Updated dependencies [7bbedc4]
- Updated dependencies [2bc6cac]
- Updated dependencies [27c278a]
- Updated dependencies [7726ed9]
- Updated dependencies [3441484]
- Updated dependencies [36eb173]
- Updated dependencies [aac5ad9]
- Updated dependencies [a80e79d]
- Updated dependencies [47a04c6]
- Updated dependencies [0ab2c07]
- Updated dependencies [5d05e5a]
- Updated dependencies [344e6ad]
- Updated dependencies [903fdad]
- Updated dependencies [344f435]
- Updated dependencies [a451499]
- Updated dependencies [26d3590]
- Updated dependencies [85ac3ee]
- Updated dependencies [bccfb86]
- Updated dependencies [3cb5bb9]
- Updated dependencies [e279a57]
- Updated dependencies [231b4fa]
- Updated dependencies [8651ed6]
- Updated dependencies [d20f288]
- Updated dependencies [96bd3ca]
- Updated dependencies [065b3e2]
- Updated dependencies [25b3d31]
- Updated dependencies [9628e5c]
- Updated dependencies [420d61b]
- Updated dependencies [39db7ce]
- Updated dependencies [f6a3586]
- Updated dependencies [8a9046a]
- Updated dependencies [ad6757c]
- Updated dependencies [3ab0235]
- Updated dependencies [9628e5c]
- Updated dependencies [14d0ce9]
- Updated dependencies [ae38dfc]
- Updated dependencies [a8c4427]
- Updated dependencies [90469f4]
- Updated dependencies [53e5999]
- Updated dependencies [21909d7]
- Updated dependencies [c8ecdff]
- Updated dependencies [77ba76c]
- Updated dependencies [9cdef78]
- Updated dependencies [f4dcde6]
- Updated dependencies [1787069]
  - @pikku/core@0.12.174

## 0.12.5

### Patch Changes

- 13806d4: A step left `running` by a process that died is run again as a counted attempt (or failed once its retries are spent) instead of staying `running` for ever, and an inline step now holds a lease while it works so a live one is told apart from a dead one
- f3e1500: Refresh third-party dependencies across the workspace. The Vite plugins now accept Vite 8, the browser service accepts Puppeteer Core 26.2.0, and React Email accepts Paraglide 3, Magic String 1 and Oxc Parser 0.163 alongside the existing peer versions.
- Updated dependencies [757c808]
- Updated dependencies [eeb87ec]
- Updated dependencies [c4b5307]
- Updated dependencies [d758611]
- Updated dependencies [13806d4]
- Updated dependencies [92388cb]
- Updated dependencies [c338992]
- Updated dependencies [f3e1500]
- Updated dependencies [05597fd]
- Updated dependencies [cb15d73]
  - @pikku/core@0.12.171

## 0.12.4

### Patch Changes

- 33728e3: `pikkuWorkflowComplexFunc` is removed. A workflow is a `pikkuWorkflowFunc` (compiled to a graph), a `pikkuWorkflowGraph` or a `pikkuScenario`, and the runtime runs only the compiled graph: a workflow whose meta has no graph fails when it starts, naming the workflow, instead of running its TypeScript body. A call to `pikkuWorkflowComplexFunc` fails `pikku all` with `PKU643`, which used to say complex workflows were not allowed, and `allow.complexWorkflows` is refused in `pikku.config.json`. Also removed: the inline form `workflow.do(name, async () => …)` (move the closure into a pikku function and call it by name), `InlineStepMeta`, the `'inline'` graph flow, the `'complex'` workflow source and the `dsl` field of workflow meta. A harness run is now a compiled workflow: declare it with `pikkuHarnessWorkflowFunc({ harness })`, which compiles to a graph of one `wireCall` to `runHarness`, and host it with `harnessRunExtension(setup)` from `@pikku/harness/engine`, which gives a harness workflow's wire `runHarness` and records each closure as an inline step. See `docs/MIGRATION.md`.

  A workflow's function can no longer be called by name (`rpc.invoke`, RPC, HTTP, a queue): it is started, and a call as a function fails with a `BadRequestError`. A run whose workflow no longer exists is marked `failed` (`WORKFLOW_NOT_FOUND`) instead of staying `running`. `PikkuWorkflowService.addRunExtension` adds a run extension, and a service now holds several (scenarios and harness runs together); `setRunExtension` is deprecated and adds rather than replaces.

- cac979e: Reject untranslated workflow syntax during compilation. Preserve pinned workflow step versions across deployments and allow suspended runs to resume after restoring a missing function. Explain when a scenario step is passed to `scenario.do`.
- 79a22df: Resume the step whose pinned RPC was missing without replaying exhausted siblings or forwarding a refused version to another deployment. Restore Cloudflare workflow resumption, preserve cancellation run IDs and wrapped wire reads, and identify addon scenario steps passed to `scenario.do`.
- Updated dependencies [f4ad4a5]
- Updated dependencies [ecbbc3e]
- Updated dependencies [efd1e60]
- Updated dependencies [5c88547]
- Updated dependencies [3129e14]
- Updated dependencies [d654312]
- Updated dependencies [1870ef4]
- Updated dependencies [d53e6cd]
- Updated dependencies [853926a]
- Updated dependencies [88937cb]
- Updated dependencies [a317cc1]
- Updated dependencies [33728e3]
- Updated dependencies [417266e]
- Updated dependencies [cac979e]
- Updated dependencies [fddca48]
- Updated dependencies [79a22df]
  - @pikku/core@0.12.170

## 0.12.3

### Patch Changes

- 63a6031: A `pikkuScenario` body now compiles to a graph under the workflow DSL rules, and the runtime runs only that graph. The graph holds each scenario call as one generic `wireCall` node (a wire method name and expression arguments) that core calls without knowing what it does; `@pikku/test` provides the methods, resolves the virtual user a call names, and fails a step whose virtual user the run was not given. Only the scenario API compiles to a `wireCall`, and the scenario's meta lists them as `wireMethods`. `virtualUsers.x` in a guard reads the run's wire. What the compiler cannot convert fails the build with `PKU679`, worded for a scenario author:

  - a scenario takes no services: `{ logger }`, `{ config }` and `logger.*` are refused (`PKU673` now lists every destructured service). Log from a `pikkuScenarioStep`, or assert on a step's result.
  - an inline `scenario.do(name, async () => …)` closure, and a bare `virtualUsers.x.invoke(…)` or `.converse(…)`, are refused. Move the call into a `pikkuScenarioStep`.
  - a virtual user that is computed (`virtualUsers.a ?? virtualUsers.b`, `Object.values(virtualUsers)[0]`), `Date.now()`, `JSON.parse`, a module const that is not a literal and a computed object key are refused. A regular expression in `expectError`'s `matches` is refused too: write the text the message must contain. A `virtualUser` must be `virtualUsers.x` of the scenario's own third parameter, or a `const` name taken from it (a lookalike, a value from `data` or a step result, a destructuring default or a shadowed name is refused), and an `expectEventually` or `waitFor` predicate takes one parameter.

  For every DSL workflow, a `catch (e)` binding now carries `e.status` beside `name`, `message` and `code`, and `Boolean(x)` and `JSON.stringify(x)` (one argument) are allowed in a body. The seven scenario examples the CLI scaffolds from no longer log. See the 0.13 migration guide.

  The compilers also stop reading a literal `0`, `false`, `''` or `null` as absent: an `inputExpr` of `0`/`false`/`null`, and the `times`, `atLeast`, `atMost`, `calledWith`, `within`, `interval`, `matches` and `reference` options of a scenario call, now reach the graph (`times: 0` used to read as "called at least once"), and a `description` on a `workflow.do` call reaches its node. The runtime throws, as the body did, for a node that names a virtual user the run was not given and for a `scenario.context` write through a missing value, and a scenario run whose definition changed fails with `VERSION_CONFLICT` instead of resuming without its scenario wire.

  Core calls a scenario's wire methods only when the graph lists them in its `wireMethods`, the run extension declared them (`decorateWorkflowWire` now returns `{ methods, readable }`) and the wire holds them as its own functions; the `["wire", …]` expression root reads only declared properties and never a function; and each call of a lambda argument gets its own evaluation budget. `runScheduledTask` is a recorded step, a `return await scenario.do(...)` returns the call's result, and `@pikku/knowledge`'s hollow-scenario check, `@pikku/test`'s scenario coverage and `pikku graph` read the scenario's `wireCall` nodes.

- Updated dependencies [7dcc517]
- Updated dependencies [63a6031]
- Updated dependencies [8a61b14]
  - @pikku/core@0.12.169

## 0.12.2

### Patch Changes

- aaa22ea: Adds a typed cache. `defineCache({ prefix, schema, ttl })` from `@pikku/core/cache` is a declaration the inspector checks at build time; `pikku` generates a `TypedCacheService` from every declaration, so `cache.get('prefix', key)`, `cache.set('prefix', key, value)` and `cache.del('prefix', key)` are typed and use the declared ttl. There is no in-process fallback: `createSingletonServices` constructs the typed service over a backend. A `CacheService` ttl is whole seconds with a 60 second minimum on every backend; a shorter one is refused, never rounded up. `InMemoryCacheService` and `KyselyCacheService` (each taking a `maxEntries` option, which `pikku dev` fills from `config.cache.maxEntries`), `RedisCacheService` and `CloudflareKVCacheService` back it; the Kysely one sweeps expired rows every minute. `pikku dev` uses the Kysely cache when the project has a database and an in-memory one otherwise, and a Cloudflare unit that destructures `cache` gets a KV-backed one.
- 258146e: `TelemetryStore` can list individual calls. `rootSpans(scope, { since, until?, limit?, functionId?, wireType?, status?, minDurationMs?, tenant? })` returns the root spans of a window, newest first, where the existing reads only return totals per function. The in-memory store and the conformance suite in `@pikku/test/telemetry-store` implement and check it, so a backend that implements `TelemetryStore` needs the method before it passes.
- Updated dependencies [b6537c1]
- Updated dependencies [1f7bcb9]
- Updated dependencies [aaa22ea]
- Updated dependencies [59a6219]
- Updated dependencies [e212b3e]
- Updated dependencies [5eb6060]
- Updated dependencies [4443455]
- Updated dependencies [659bddc]
- Updated dependencies [5612afc]
- Updated dependencies [d290fa8]
- Updated dependencies [5e8129e]
- Updated dependencies [a1667b5]
- Updated dependencies [82b3c3e]
- Updated dependencies [31f0f30]
- Updated dependencies [258146e]
- Updated dependencies [fd86157]
  - @pikku/core@0.12.167

## 0.12.1

### Patch Changes

- 0ef7e53: `postScenarioJson` and `ScenarioJsonRequest` are scenario-authoring helpers, so they moved from `@pikku/core/virtual-user` to `@pikku/test/scenario`. The generated scenario barrel re-exports them from there; the barrel of a project with no scenarios no longer carries them.
- b0527f3: The scenario runtime moved from `@pikku/core` to `@pikku/test`.
  `@pikku/core/scenario`, `@pikku/core/scenario/coverage` and
  `@pikku/core/services/file-scenario-run-store` are now
  `@pikku/test/scenario`, `@pikku/test/scenario/coverage` and
  `@pikku/test/scenario/run-store`, and core no longer ships the scenario
  service, features, polling helpers or run store. A project that declares a
  scenario, a feature or a step installs `@pikku/test` as a dev dependency and
  reruns `pikku all`; a project that declares none gets a `#pikku/scenarios`
  barrel that imports nothing from it. Upgrade `@pikku/cli` and `@pikku/core`
  together and rerun `pikku all`: an older CLI writes a barrel that imports
  `@pikku/core/scenario`, so the new core with the old CLI fails `tsc`. `@pikku/cli` depends on `@pikku/test` and
  `@pikku/playwright` takes it as a peer dependency, so a driver that augments
  `PikkuBrowserWire` targets `@pikku/test/scenario`. Core keeps the meta
  vocabulary the inspectors write (`ScenarioStepMeta`, `ScenarioSurface`,
  `FeaturesMeta`, exported from `@pikku/core/workflow`) and the
  `PikkuWireExtensions` seam. `scenarioStepKind` moved from core's function meta
  to `ScenarioFunctionMeta`. Apps keep importing the scenario surface from
  `#pikku/scenarios`.

  `resetPikkuState()` now also empties the middleware, permission and channel-middleware
  caches built from the registry it discards, and `@pikku/core` no longer has an
  `internal/test-kit` subpath: `@pikku/test` carries its own copies of what it
  measured core with.

- 2702108: The test kit moved from `@pikku/core` to a new MIT-licensed package,
  `@pikku/test`. `defineServiceTests`, `defineQueueIdentityTransportTests`,
  `defineQueueTraceConformance`, `defineEventHubDeliveryBackendTests`,
  `RecordingTracer`, `decodeTraces`/`decodeLogs`/`decodeMetrics` and
  `clearPikkuRuntimeState` are imported from `@pikku/test`; `MemoryTelemetryStore`
  and `conformance` from `@pikku/test/telemetry-store`. Install it as a dev
  dependency. `@pikku/core` no longer exports `./testing` or
  `./telemetry-store/testing`, and keeps no code that imports `node:test`. The
  suites measure core with their own copies of the few internals they need, and
  core exports no private subpath for them.
- Updated dependencies [85c3ea6]
- Updated dependencies [960c49a]
- Updated dependencies [d285dfc]
- Updated dependencies [0ef7e53]
- Updated dependencies [b0527f3]
- Updated dependencies [9de0849]
- Updated dependencies [cb1693c]
- Updated dependencies [2702108]
- Updated dependencies [22c255f]
  - @pikku/core@0.12.165
