# @pikku/deploy-standalone

## 0.12.42

### Patch Changes

- f300c6e: An app that runs `@pikku/inspector` builds as a standalone executable. The inspector's native module, `@ast-grep/napi`, stays an import for `bun build --compile`, which embeds it.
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

## 0.12.41

### Patch Changes

- 2dc011c: Default `pikku binary` and standalone application builds to Bun AOT. Build with Bun 1.5+ on the target platform or set `PIKKU_COMPILE_AOT=0` to use JIT for cross-compilation. Standalone builds preserve public error names when minifying.
- b7795e4: Replace the event hub relay registry and per-topic maps with one optional host `clusterRelay` shared by rooms and application subscriptions. Return a `PgClusterRelay`, `RedisClusterRelay` or `NatsClusterRelay` from the singleton factory to forward live updates across nodes. Remove old relay registrations. Addons retain the application publisher and cannot receive the host relay through service injection.
- 38efe5f: Use the OpenTelemetry SDK for runtime traces, metrics and logs. Configure processors and readers at startup through @pikku/otel. Replace the OTLP sink registry with an injected live run feed and support Cloudflare Worker trace delivery over diagnostics channels.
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
  - @pikku/deploy@0.12.30
  - @pikku/migrator-sql@0.12.15
  - @pikku/otel@0.0.2

## 0.12.40

### Patch Changes

- 89d6755: An orphaned sidecar now sends itself SIGTERM instead of calling `process.exit(0)`, so the server's signal handler runs the lifecycle `beforeStop` hooks and stops singleton services. Anything the server spawned no longer outlives a desktop shell that crashed. If the shutdown hangs, the process is forced out after 10 seconds.
- 6e06f58: Set `deploy.splitting: true` in `pikku.config.json` to keep each lazily imported module in its own file, so a standalone server only holds in memory the code it has used. It is off by default. When it is on, ship every `bundle.chunk-*.js` beside `bundle.js`; the compiled binary embeds them for you. Providers other than standalone keep building one file.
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
- Updated dependencies [6e06f58]
- Updated dependencies [77ba76c]
- Updated dependencies [9cdef78]
- Updated dependencies [f4dcde6]
- Updated dependencies [1787069]
  - @pikku/core@0.12.174
  - @pikku/deploy@0.12.28

## 0.12.39

### Patch Changes

- cb15d73: Standalone servers using the built-in content store now require a dedicated `PIKKU_CONTENT_SIGNING_KEY` at startup. Generate 32 random bytes once per deployment, encode them as base64 and supply the value through platform secrets or the runtime environment. Upgrade core, CLI and the adapter together and rebuild the artifact. Request fresh upload and private download links after upgrading. Public reads and host-provided content services keep their existing behavior.

  `pikku dev`, `pikku serve` and `pikku db seed` no longer make up a signing key. A project that uses built-in content must supply `PIKKU_CONTENT_SIGNING_KEY` as a secret, or the command stops.

  Breaking: `LocalContent` now signs and verifies its own URLs. Its third constructor argument is a signing key instead of a `JWTService`. Servers take `localContent` instead of `contentSigningJWT`, `createLocalContentRequestHandler` takes `getVerifier` instead of `getJWT`, and `verifySignedContentRequest` is replaced by `LocalContent.verifySignedURL`. Previously issued links stop verifying.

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
  - @pikku/deploy@0.12.27
  - @pikku/migrator-sql@0.12.14

## 0.12.38

### Patch Changes

- 539f88e: A standalone binary is now built with `process.env.NODE_ENV` set to `production`. `bun build` had fixed it as `development` whatever the binary was run with, so an unexpected error reached the client with its message and stack.
- Updated dependencies [7dcc517]
- Updated dependencies [63a6031]
- Updated dependencies [8a61b14]
  - @pikku/core@0.12.169

## 0.12.37

### Patch Changes

- f84edd6: A `--provider standalone` build now gives the app a `content` service when the project configures `content`: a `LocalContent` with the upload and asset routes and the size limit the build resolved. Before, the compiled app had no `content`, so its `!!content` permissions answered 403. Files are kept in a `content` directory under `PIKKU_DATA_DIR`, which the artifact now requires at boot, naming it when it is missing. URLs are not signed yet in this build: a stand-in only encodes the claims, so the handler's expiry and path checks run but anyone can mint a signature, and the artifact warns at boot (TODO: a declared signing key). A `--platformServices` module's own `content` replaces the local one. A build for a provider that does not build the content service, with no `--platformServices` module, warns when a function requires `content` that nothing may supply it. `pikku dev` and `pikku serve` share one `createLocalContent` and keep their per-process signing key in the CLI.
- 203e23c: Standalone deploys a server-rendered frontend. A `kind: "ssr"` frontend that sets `serve` is compiled into the binary: `dist/client/` is embedded, and every request no asset or wired route claims goes to the `fetch(request)` of the default export of `dist/server/server.js`, as TanStack Start builds it. `/api/*` stays the backend's, and a path not wired under `/api` is dispatched without the prefix. `PikkuBunServer` takes the handler as `frontendFetch`. Such a frontend can ship in a native app with `bundleServer`. Its `serve.urlPrefix` must be `/`, and `bundleServer` without `serve` is refused. A standalone redeploy no longer builds from the previous run's `-dist` output.

  `frontends.<name>.serve` also takes `true`, the same as `{}`.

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
- Updated dependencies [f84edd6]
- Updated dependencies [203e23c]
- Updated dependencies [258146e]
- Updated dependencies [fd86157]
  - @pikku/core@0.12.167
  - @pikku/deploy@0.12.26

## 0.12.36

### Patch Changes

- cb1693c: A host can name platform services modules for a standalone build. `pikku deploy plan`, `pikku deploy apply` and `pikku ci -p` take `--platformServices <module>`, repeatable; `pikku ci` hands it to its plan stage, moving a path inside the project into the worktree. `pikku dev` and `pikku serve` take `--platform-services` the same way, now repeatable. Modules run in the order given, each over what the ones before it returned, and a later module's key wins with a warning. A module may also export a `serverLifecycle`, which the standalone entry, the generic server entry, `pikku dev` and `pikku serve` run around the app's: start in order, stop in reverse. Every stop hook runs even when one fails, and a failed start stops what had already started. A host module inside the project's source, whether the host requested it or the provider names it, is not mistaken for the app's lifecycle. `pikku dev` and `pikku serve` now run every shutdown step even when one fails (a failed `beforeStop` used to skip stopping the services and the server), and `pikku serve` now stops cleanly on SIGTERM as well as SIGINT, so a supervisor's stop runs the host's drain; in both, a second signal while stopping is ignored. In `pikku dev`, a signal that arrives while a failed frontend is already stopping the server no longer runs the stop hooks again.

  Each backend whose provider takes the modules (standalone) gets them; the others are built without them, with a warning, and a run where no backend takes them is refused before anything builds or deploys. The build refuses a module named twice, one with neither export, one that would bundle a second `@pikku/core`, a project `@pikku/core` too old for host modules, and a package it cannot find (a compiled `pikku` binary has no install to fall back on). `@pikku/core/lifecycle` exports the `PlatformServicesModule` type, the shape of such a module.

  New `@pikku/queue-nats/platform-services`: with `NATS_URL` set it connects to the stage's existing stream as `connectNats` does, registers the queue workers in `afterStart` and, in `beforeStop`, waits up to 10 seconds for the queue jobs and recurring fires in flight before the app's services stop (work still running after that is acknowledged if it finishes before the connection closes, and otherwise may be redelivered after its `ack_wait`); without `NATS_URL` it returns nothing, so the same build runs on the in-memory queue. `NatsLifecycle` gains an optional `drain()`, and `NatsServiceFactory` a `drainScheduler()`. `ProviderAdapter.platformServicesModule` may now return a list, and is called once without a context before anything builds; a caller that assumed a string return must handle a list. `@pikku/cli` now depends on `@pikku/queue-nats`.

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
  - @pikku/deploy@0.12.25

## 0.12.35

### Patch Changes

- 33cde1a: Security: the generated standalone, server and container entries no longer overwrite the app's `hostname` with `0.0.0.0`. They listen on `HOST` when it is set, otherwise on the `hostname` from `createConfig`, otherwise on `0.0.0.0`. If your config sets `localhost` or `127.0.0.1` and the app runs in a container, set `HOST=0.0.0.0`.
- 3d02f56: `pikku dev` keeps workflow runs in the project's database, as `pikku serve` does, so a run survives a restart of the dev server. The generated local services and the standalone entry fence runs with leases in the same database (`KyselyLeaseService`, `PgKyselyLeaseService`, `MySQLKyselyLeaseService`), so a second process on it cannot run a run or step the first holds; without the `pikku_lease` table they warn and keep in-memory leases. The `pikku check` and page compare that `pikku changes done` runs lead their own process group, stopped as a group on timeout and when the CLI exits or is stopped by SIGTERM or SIGINT.
- aaad408: Contributors are removed, with `@pikku/core/contributors`, `wireAddon({ contributors })`, the contributors command and config keys, and a deploy provider's `contributorSupport`. Services are ordinary code in three layers: a host's platform services (`createPlatformServices`, named by a deploy provider's `platformServicesModule(ctx)` or by `--platform-services`), `pikkuServices` and `pikkuWireServices`. Only the platform layer receives the raw environment. A `kysely` the platform module returns gets the app's column coercion map. See docs/MIGRATION.md.
- Updated dependencies [6f7b3a1]
- Updated dependencies [e2273da]
- Updated dependencies [34929df]
- Updated dependencies [d340ea3]
- Updated dependencies [32d3ae5]
- Updated dependencies [fdca6f2]
- Updated dependencies [aaad408]
  - @pikku/core@0.12.163
  - @pikku/deploy@0.12.24

## 0.12.34

### Patch Changes

- 140d08a: Declared analytics events now ship inside the bundle. The bootstrap imports `analytics/pikku-analytics-meta.gen.ts`, which registers the declared names in runtime state; read them with `getDeclaredAnalyticsEvents()` from `@pikku/core/analytics` instead of `metaService.getAnalyticsMeta()`, which returned `{}` on a Cloudflare Worker or standalone binary and so dropped every event. `analytics/pikku-analytics-meta.gen.json` now holds names only; the declaration details moved to `pikku-analytics-meta-verbose.gen.json`. A Cloudflare worker or standalone build with an analytics sink and no declared event refuses to start (`assertAnalyticsSinksDeclared`).
- 50b2442: A host with a database keeps workflow runs across a restart. `pikku serve`, a generated local CLI and the standalone entry build the SQLite, Postgres or MySQL workflow service and run service on the project's database, and recover stalled runs on start. A project without a database, or one whose workflow tables are not migrated, keeps the in-memory service.
- Updated dependencies [140d08a]
- Updated dependencies [a6a1b07]
  - @pikku/core@0.12.162

## 0.12.33

### Patch Changes

- 353bc05: Column constraints in `db/tables.ts` are real. `enum`, `min`, `max`, `minLength` and `maxLength` always reach the generated zod schema, the generated union types and `pikku meta db` / the console schema, and `pattern` reaches zod only. On Postgres and MySQL they also become named inline `CHECK`s on new tables, new columns and existing columns, and the introspectors read checks back on postgres, sqlite and MySQL. Check names are `<table>_<column>_<hash>_<kind>_check`, the hash being of the table and column pair so two tables never collide (MySQL keeps check names schema-wide); a name too long for the engine has its readable front cut and keeps the hash and the ending. The scheme is unreleased, so no deployed names change. MySQL checks are read back as a real MySQL 8.4 stores them (introducers, escapes), a `NOT ENFORCED` check is read as not enforcing, and MariaDB is refused before anything runs against it.

  SQLite gets no generated `CHECK`: it cannot change one without rebuilding the table, so the constraints there are validation only. `pikku db generate` and `pikku db check` print one notice listing each declared constraint with the `CHECK` to add in a hand-written migration, suppressible with `validate.rules["db-sqlite-unenforced-constraints"] = "off"`. A `CHECK` written by hand in a sqlite migration is left alone and still types the column, and the notice leaves out any constraint such a check already enforces.

  Adding, changing or removing a constraint on an existing Postgres or MySQL column is written instead of refused: `ADD`/`DROP CONSTRAINT` on postgres and `ADD CONSTRAINT`/`DROP CHECK` on MySQL 8.0.16+ (older servers, MariaDB and Aurora 2.x are refused up front; Aurora 3.x is accepted), each added check carrying a `-- pikku:check-probe` line that `migrate` runs against the live rows first, through `checkProbeHook` (the MySQL probe is bounded by `max_execution_time`). `migrate` now refuses a pending migration marked `-- pikku:destructive` unless `allowDestructive` is given (`pikku db migrate --allowDestructive`, the standalone bundle's `db migrate --allow-destructive`); `pikku ci` passes it only when its worktree's database is its own (a SQLite file or embedded Postgres inside the worktree) or when `pikku ci --allowDestructive` says so; a worktree that points at a local server does not get it. A generated check the declaration no longer wants is recognised by its name shape (`<...>_<8hex>_<kind>_check`) and dropped even after a hand rename of its table or column, and `db check` reports it as stale; check names are cut by code point to fit the engine. The probe scan also detects `REPLACE`, `CALL`, `COPY ... FROM`, `DO` blocks and `EXPLAIN ANALYZE` of a data change. On bun, `exec` now runs each sqlite statement on its own with a sqlite-specific splitter, because bun:sqlite drops a statement's error whenever anything follows it, which let a failed migration be recorded as applied.

  A declared constraint is enforced at runtime only where a function uses the generated zod (`<Table>InsertZ`, `PatchZ`, `Z`) as its `input`; a Kysely write that skips such a function is guarded only by the DB `CHECK`s on Postgres and MySQL, and on SQLite not at all. Whole-number columns (`integer`, `bigint`, `smallint`, `serial`) are now generated as `z.number().int()`. When a declared `enum` differs from the enum the database holds, the generated union follows the declaration and codegen warns once per column (`PKU488`; on SQLite the advice is to add the `CHECK` by hand, since generate writes none there). A declaration that has both an `enum` and a `pattern`, or a numeric or text `default` its own min/max/length bounds reject, is refused when the file loads; this replaces the database silently winning.

- 9a54796: The event hub is publish-only and owned by the runtime. `services.eventHub` publishes; `pikkuSubscribeFunc` returns the topic a client may follow; the runtime attaches sockets and streams to the hub it created. See docs/MIGRATION.md. Open SSE streams get a heartbeat, open subscriptions are re-checked by a sweeper, and `PgEventHubRelay` replaces `PgEventHubService`.
- 9796787: OTLP and analytics sink registries. Core creates `otlpSinks` and `analyticsSinks` before `createSingletonServices` in `pikku dev`, `pikku serve` and standalone builds; an app registers sinks in plain code with `add(sink, map)`. The tracer is always real (the endpoint only controls the HTTP sink) and spans are skipped while no sink is registered. Removed: the `analyticsService` registration, `AnalyticsSink` with `accepts`, and the exporter-typed tracer, logger and metrics constructors. See docs/MIGRATION.md.
- Updated dependencies [7d93a3d]
- Updated dependencies [ab60937]
- Updated dependencies [04a22b1]
- Updated dependencies [353bc05]
- Updated dependencies [17d754e]
- Updated dependencies [4e18ea1]
- Updated dependencies [1a14a30]
- Updated dependencies [058b973]
- Updated dependencies [9a54796]
- Updated dependencies [d8d339a]
- Updated dependencies [f3afcf0]
- Updated dependencies [1ff018a]
- Updated dependencies [f6a9add]
- Updated dependencies [9796787]
- Updated dependencies [83e1d1f]
  - @pikku/core@0.12.159
  - @pikku/migrator-sql@0.12.12

## 0.12.32

### Patch Changes

- cedc84c: The generated standalone entry builds runtime telemetry from `PIKKU_OTLP_*` (per-signal headers, process metrics, OTLP log sink) and passes the tracer to the logger, the Kysely factory and the services. No endpoint means no exporter. The loopback guard is unchanged.
- Updated dependencies [60f3aa7]
- Updated dependencies [70ee10a]
- Updated dependencies [42f4280]
- Updated dependencies [cedc84c]
- Updated dependencies [996d0af]
- Updated dependencies [de7d8cf]
  - @pikku/core@0.12.156
  - @pikku/deploy@0.12.21

## 0.12.31

### Patch Changes

- 1540091: Frontends deploy through their resolved provider unless `deploy: false`. `ProviderAdapter` gains optional `frontends: { kinds, embedded }` and `deployFrontend()`; `standalone` declares `spa` and `static`, embedded. `pikku deploy plan` and `apply` fail before any build when a frontend's provider does not support its `kind`, and a `serve` frontend must use its backend's provider.
- Updated dependencies [bcdb663]
- Updated dependencies [7ff1d77]
- Updated dependencies [1540091]
- Updated dependencies [70e4eee]
- Updated dependencies [9bdfec9]
- Updated dependencies [bcdb663]
  - @pikku/core@0.12.155
  - @pikku/deploy@0.12.20

## 0.12.30

### Patch Changes

- c7db9e2: `pikku deploy apply` now exits non-zero when the deploy fails, and `--fromPlan` works for providers that write no `infra.json`, such as standalone. `deploy plan` stages `deploy.embed`, so a plan applied later carries the same files. `deploy.defaultProvider` now takes effect when `-p` is not given. `deploy apply --runtime` is a real option, refused unless the provider supports that runtime.
- Updated dependencies [c7db9e2]
- Updated dependencies [a679e5d]
- Updated dependencies [307fb8d]
  - @pikku/deploy@0.12.19
  - @pikku/core@0.12.152

## 0.12.29

### Patch Changes

- edd7abf: Platform-service contributors are plain objects an addon registers with `defineContributors` (new `@pikku/core/contributors`) and a project opts in to by name with `wireAddon({ contributors })`. `dev.contributors`, `deploy.contributors`, addon `pikku.contributors`, the string-emitting `PlatformServiceContributor` API and its helpers, the adapter `contributors` option and the `devPlatformServicesFile` config output are removed, and a leftover one is a hard error: the CLI refuses the config keys by name and the inspector reports an addon `package.json` with `pikku.contributors` as PKU364 (see `docs/MIGRATION.md`). Contributors can declare `onServerStart` / `onServerStop`, run around the app's server lifecycle in `pikku dev`, `pikku serve`, the generic server entry, standalone and the Cloudflare container entry (which now runs the app's own `serverLifecycle`); on a Worker `onServerStart` is a build error. `ProviderAdapter.contributorSupport` gains a required `runsServerLifecycle`. `@pikku/core` is a new peer dependency of the deploy packages and `@pikku/kysely` of `@pikku/deploy-cloudflare`. The names in `wireAddon({ contributors })` are typed from the addon's published contributors meta, so a name the addon does not register fails `tsc` and completes in the editor. A project gets a generated `#pikku/contributor` (`defineContributors` and `Contributor` typed against its own singleton services, type-only apart from core's helper); addons keep using `@pikku/core/contributors`.
- Updated dependencies [3562771]
- Updated dependencies [edd7abf]
- Updated dependencies [8a4233a]
  - @pikku/core@0.12.148
  - @pikku/deploy@0.12.18

## 0.12.28

### Patch Changes

- a9318bd: Platform service contributors declare `needs` and `provides` and run in the order those require; an unmet need, a key provided twice or a cycle fails codegen by name. Generated `createPlatformServices(env, runtime)` receives the services the entry already built (`runtime.kysely` on standalone, after the database opens). Addons ship contributors in their package.json under `pikku.contributors`, picked up by `pikku dev` codegen and by `pikku deploy plan` / `apply`, which now also pass `deploy.contributors` from `pikku.config.json` to the adapter.
- c09cd23: `pikku deploy apply -p standalone` cross-compiles when `PIKKU_COMPILE_TARGET` is set (for example `bun-linux-arm64`), passing it to `bun build --compile --target`.
- Updated dependencies [a9318bd]
  - @pikku/deploy@0.12.17

## 0.12.27

### Patch Changes

- 6c79f8d: **Breaking:** `@pikku/core/services` no longer re-exports the in-memory implementations of a wire, so importing it stops loading the workflow, queue, trigger and gateway runtimes (102 modules down to 40). Each implementation now has its own subpath, and the remote job runners moved to the wire they run:

  | Export                        | Was                    | Now                                       |
  | ----------------------------- | ---------------------- | ----------------------------------------- |
  | `InMemoryWorkflowService`     | `@pikku/core/services` | `@pikku/core/services/in-memory-workflow` |
  | `InMemoryQueueService`        | `@pikku/core/services` | `@pikku/core/services/in-memory-queue`    |
  | `InMemoryTriggerService`      | `@pikku/core/services` | `@pikku/core/services/in-memory-trigger`  |
  | `LocalGatewayService`         | `@pikku/core/services` | `@pikku/core/services/local-gateway`      |
  | `pikkuRemoteQueueJobFunc`     | `@pikku/core/services` | `@pikku/core/queue`                       |
  | `pikkuRemoteScheduledJobFunc` | `@pikku/core/services` | `@pikku/core/scheduler`                   |

  ```diff
  -import { ConsoleLogger, InMemoryTriggerService } from '@pikku/core/services'
  +import { ConsoleLogger } from '@pikku/core/services'
  +import { InMemoryTriggerService } from '@pikku/core/services/in-memory-trigger'
  ```

  The `REMOTE_*` constants and the `RemoteQueueJobData`/`RemoteScheduledJobData` types stay on `@pikku/core/services`. `@pikku/core/middleware` no longer loads the queue and scheduler runners through `remoteJobsSecret` (50 modules down to 23).

  Core also has no runtime import cycles left: the rpc runner and an agent's sub-agent tools reach the runners that call them lazily, and `wirings-stay-decoupled.test.ts` now fails on any module cycle, on a new cycle between areas, on code outside `wirings/` reaching a wire it is not declared to, and on `@pikku/core/services` loading wire runtime or more than 45 modules.

  The CLI's generated local services and remote job inbox, and the standalone deploy entry, import from the new paths.

- be98e56: `@pikku/deploy-cloudflare` applies the generated column coercion map, as `pikku dev` does.

  The adapter now ships `coercionContributor`, on by default: when `db/coercion.gen.ts` exists, every entry's `createPlatformServices` wraps the platform's `services.kysely` with `createCoercionPlugin` and the map as a literal. It runs after every other contributor so it wraps the kysely they built. A platform whose own contributor already applies the map passes `coercion: false`.

  `EntryGenerationContext` gains `coercionMap`, filled by the deploy build from the project's `coercion.gen.ts`, and a contributor's `imports` function now receives the entry context as a second argument (`collectContributorImports` takes it as a third).

- 19895c4: Every publishable package now ships only what it needs,, as `@pikku/core` does:

  - A `files` allow-list: `dist` (and `@pikku/aws-services`' `scripts`), plus the `README.md`, `LICENSE` and `package.json` npm always includes. Tarballs no longer carry `knowledge/`, `run-tests.sh`, test fixtures, stray `src/` files, the CHANGELOG or `tsconfig.tsbuildinfo`.
  - `build` deletes `dist/` and `tsconfig.tsbuildinfo` first (`bun run clean`), so a local publish can no longer ship modules whose sources were deleted.
  - `./package.json` is exported, so `import pkg from '@pikku/<name>/package.json'` resolves under an `exports` map.

- Updated dependencies [be98e56]
- Updated dependencies [1112955]
- Updated dependencies [674af8a]
- Updated dependencies [135811c]
- Updated dependencies [939dac7]
- Updated dependencies [19895c4]
  - @pikku/deploy@0.12.16
  - @pikku/migrator-sql@0.12.9

## 0.12.26

### Patch Changes

- e0846b5: A knowledge note can cite a stored file as `content:bucket/key`, checked against the project's local content directory. `StandaloneProviderAdapter` takes a `port` option that sets the default `PORT` of the generated entry and its `.env.example`.
- Updated dependencies [51ec3ac]
  - @pikku/migrator-sql@0.12.8

## 0.12.25

### Patch Changes

- 5a50446: deploy.embed puts files into a standalone binary, so a project ships with the assets it reads at runtime.
- Updated dependencies [5a50446]
  - @pikku/deploy@0.12.14

## 0.12.24

### Patch Changes

- fa83945: Server (container) entries now run on `@pikku/bun-server` and the generated Dockerfile uses `oven/bun`. The standalone provider is bun-only: the `--runtime` option and the node entry are removed. The remote job inbox is served by the `scaffold.remoteJobs` routes, so `@pikku/node-http-server` no longer carries the `dispatchJobs` / `dispatchSecret` shim.

## 0.12.23

### Patch Changes

- a9513b6: A trigger source store is now provided wherever an app runs: `pikku dev`, `pikku serve`, generated local services and the standalone deploy entry. Apps with a database get the Kysely store, falling back to memory when its table is not migrated yet. The admin addon's trigger-source functions and the webhook source runner no longer throw `No triggerSourceStore is configured`.

## 0.12.22

### Patch Changes

- 2dcc651: Native apps hang off `frontends`: `pikku app native init|add|upgrade|check <name>` writes and maintains a committed Tauri project per frontend (desktop and Android; bundled dist, a deployed URL, or a bundled server sidecar). App commands move under `pikku app` (`pikku app new`, `pikku app list`). The top-level `frontend` key is replaced by `frontends` in `pikku.config.json`, where the one entry with `serve` is what `pikku serve`/`dev`/standalone deploys mount. `deploy apply --desktop` is gone — a frontend's `native.bundleServer` asks for the sidecar instead.
- 2dcc651: The Tauri shell is a library crate a mobile build can link (`[lib]` target, program in `lib.rs`, single-instance gated to desktop), and takes a `desktopNative` list of Tauri's own plugins — crates, initialisers, per-origin capability grants and iOS consent strings generated together.
- 2dcc651: A generated native project packages on Windows: it ships a placeholder `icons/icon.ico` beside `icon.png` and lists both, where the Windows bundler refused to run with `Couldn't find a .ico icon`.

## 0.12.21

### Patch Changes

- 1fe79bc: SQLite extensions now load under bun on macOS. Bun there opens Apple's SQLite, which is built without extension loading, so the CLI points bun at Homebrew's libsqlite3 (`brew install sqlite`) as it starts, or at the one `PIKKU_SQLITE_LIBRARY` names; without one it warns and carries on without extensions. A bun standalone build on macOS embeds that libsqlite3 and opens its database with it, and fails if the build machine has none. Linux is unchanged: bun there brings a SQLite that loads extensions, and node uses `node:sqlite` everywhere.
- 1fe79bc: A standalone artifact now carries its migrations: `db/<engine>` is copied beside the bundle (and the bun binary), where `db migrate` looks for them. Before, the artifact found none and reported an empty database as up to date. A bun standalone build of an app with a database also compiles again: the bundle's require shim declared the same `dirname` alias the entry imports.
- 1fe79bc: A standalone build of a SQLite app now ships its `db.sqliteExtensions` (sqlite-vec's vec0 by default) inside the artifact, so a migration or query that uses them works in production the way it does under `pikku dev`. The node bundle loads them from `sqlite-extensions/` beside itself; a compiled bun binary embeds them and writes them out under `$PIKKU_DATA_DIR/.pikku-sqlite-extensions/` on start. The libraries are the build machine's, so an extension that cannot be resolved there fails the build; `[]` builds without them.

  `createNodeSqliteKysely` and `createBunSqliteKysely` take an `extensions` list of library paths to load into the connection.

- Updated dependencies [1fe79bc]
- Updated dependencies [1fe79bc]
- Updated dependencies [1fe79bc]
  - @pikku/deploy@0.12.12
  - @pikku/migrator-sql@0.12.6

## 0.12.20

### Patch Changes

- a43380b: deploy-standalone: start the scheduler and trigger service the project actually uses

  The generated entry constructed an `InMemorySchedulerService` and an
  `InMemoryTriggerService`, passed them to `createSingletonServices` as
  defaults, and then started its own local variables rather than what came
  back. A project whose factory returns its own — a broker-backed scheduler,
  say — got the in-memory one started as an orphan nothing references, while
  the real one never started at all, so no scheduled task ran unless a
  `pikkuServerLifecycle` hook started it by hand.

  Doing that then made it worse: both tick over one task registry, so every
  cron fires twice. In fabric that put two consumers on the workflow
  orchestrator queue and a deploy workflow lost a step, reporting `planning`
  for thirty minutes with a live build host.

  The entry now starts `singletonServices.schedulerService` and
  `singletonServices.triggerService`, so there is one start and it is the
  instance the app holds. Projects that let the defaults through are
  unaffected.

## 0.12.19

### Patch Changes

- 7434e65: Stop mangling identifiers in a bundle that a second bundler will mangle again.

  Every standalone bun binary died at boot on `TypeError: t6 is not a function`. The bundle
  esbuild wrote was correct; `bun build --compile`, which is the documented next step for
  that runtime, renamed the parameter of the already-mangled `wireCLI` to `t6` — the name
  esbuild had given the top-level `registerCLICommands` that same function calls — and the
  inner reference then resolved to the parameter object.

  Neither pass is wrong on its own, so the fix is to stop running both: a provider now
  declares `getMangleIdentifiers()`, and the standalone adapter returns false for the bun
  runtime, where `bundle.js` is an input rather than the artifact that runs. Whitespace and
  syntax minification are unaffected, and every other provider still ships a fully mangled
  bundle — `minify: true` could not express that, because esbuild ORs it over the granular
  flags and silently ignores a `minifyIdentifiers: false` set beside it.

- Updated dependencies [7434e65]
  - @pikku/deploy@0.12.7

## 0.12.18

### Patch Changes

- 265df92: Lift `PlatformServiceContributor` into `@pikku/deploy` so any provider adapter
  can accept the same service contributors.

  A contributor now declares the binding sources its emitted code reads from
  (`requires`, defaulting to `env`). An adapter that cannot provide one of them
  refuses the contributor by name at construction instead of silently emitting
  code that reads bindings the runtime never has.

  `@pikku/deploy-cloudflare` keeps its entry output unchanged and re-exports the
  type from the core package. The container entry it generates now runs only the
  contributors that live on `env`. `@pikku/deploy-standalone` gains a
  `contributors` option: both the node and bun entries build the contributed
  services from `process.env` and spread them last into
  `createSingletonServices`, so a contributed service overrides the in-process
  default.

- Updated dependencies [265df92]
  - @pikku/deploy@0.12.6

## 0.12.17

### Patch Changes

- b2e038b: Rename `@pikku/sql-migrator` to `@pikku/migrator-sql`, so a future migrator for
  another store sorts beside it rather than under a second prefix. The package has
  never been published under either name, so nothing depends on the old one.
- Updated dependencies [b2e038b]
  - @pikku/migrator-sql@0.12.3

## 0.12.16

### Patch Changes

- f970f8f: Rename `@pikku/db-migrator` to `@pikku/migrator-sql`.

  It applies `.sql` files and keeps their bookkeeping; it is not a database
  service, and `db-` read as though it were one. Nothing was ever published under
  the old name, so there is no alias to keep.

- Updated dependencies [f970f8f]
  - @pikku/migrator-sql@0.12.2

## 0.12.15

### Patch Changes

- a057bec: Give a standalone bundle a command line.

  An operator holding a standalone artifact on a machine had one thing they could
  do with it: start it. Applying the migrations it needs meant a checkout of the
  project and a second copy of the CLI on a production box, and answering "which
  build is this" meant asking whoever ran the deploy.

  The bundle now takes a command. `serve` remains the default, so an existing
  `node bundle.js` is unchanged. `version` prints the version the project declared
  at build time. `db migrate` and `db status` apply and report the migrations that
  now ship beside the bundle under `db/<engine>/` — the same path Fabric's build
  container stages them to, so the two producers of an artifact cannot disagree
  about where the SQL lives. `backup <path>` writes a consistent copy of a SQLite
  database with `VACUUM INTO`; on postgres it refuses and names `pg_dump`, which
  is the tool for it.

  Both engines are supported: a postgres build migrates over the connection it
  already opens. `PostgresMigrationClient` grew an optional `begin`, because a
  pooled client is free to answer `BEGIN`, the migration and `COMMIT` on three
  different connections — which leaves a failed migration half applied with
  nothing to roll back.

  There is deliberately no way to invoke an RPC. A running server already answers
  them with auth, sessions and middleware applied; an in-process invoke would
  answer them with none of that.

- Updated dependencies [a057bec]
- Updated dependencies [a057bec]
  - @pikku/migrator-sql@0.12.1
  - @pikku/deploy@0.12.5

## 0.12.14

### Patch Changes

- 3d75643: Run the app's server lifecycle in generated entries, and make an out-of-band
  account signable-in.

  `pikkuServerLifecycle` was only ever called by `pikku dev` and `pikku serve`, so
  an app that seeds its first admin account, probes a dependency, or warms a cache
  in `beforeStart` did all of that in development and silently skipped it
  everywhere it was actually deployed. The standalone entry and the shared node
  server entry — the one behind every `target: 'server'` unit — now import the
  app's lifecycle and call it: `beforeStart` after `init` and before the port
  opens, so work that must finish before the first request has, `afterStart` once
  the server is listening, and the stop hooks handed to the signal handler that
  already owns shutdown rather than a second listener racing it. Each shutdown
  step is isolated from the ones after it, so a hook that throws is logged without
  taking the service teardown and the socket close down with it.

  Separately, `createAuthUser` and `setAuthUserPassword` wrote credential accounts
  with no `issuer`. From better-auth 1.7 a credential account is matched by its
  issuer as well as its provider, so those accounts were invisible to sign-in,
  `updatePassword` and `findCredentialAccount` — a user who plainly existed in the
  table was reported as "user not found". The field is written only when the
  resolved schema has it, so older better-auth keeps working, and
  `setAuthUserPassword` repairs an account that predates the fix.

- 3d75643: Give a standalone artifact the database connection every other provider's runtime hands it.

  `createSingletonServices` receives `kysely` from whatever is hosting the app —
  `pikku dev` builds one, a Cloudflare deploy binds one — so app code is written
  expecting it, and the generated templates throw outright when it is absent. The
  standalone provider is its own host and supplied nothing, so a bundle built from
  a project with a database started, called the services factory, and died on the
  first line of it. The artifact was only ever startable by projects that had no
  database at all, which is not the case the provider exists to serve.

  The generated entry now opens the database itself and passes `kysely` in.
  `EntryGenerationContext` carries a `db` descriptor, and the engine is read from
  the migrations directory the project actually wrote — `db/sqlite` or
  `db/postgres`, the same two conventions the migrator emits to. Having both is
  refused rather than resolved: choosing on directory order would choose which
  database the deployed app talks to, and an app running happily against the
  wrong but entirely valid schema is invisible until someone reads the data.

  For SQLite the adapter emits the dialect its runtime can actually use —
  `@pikku/kysely-node-sqlite` for the node bundle, `@pikku/kysely-bun-sqlite` for a
  compiled bun binary, which has no `node:sqlite` to reach for. For Postgres it
  emits `PikkuKysely` from `@pikku/kysely-postgres`, connected from `DATABASE_URL`,
  the same variable every other pikku host reads, so an artifact dropped onto a
  machine already running a pikku app needs no new one. An unset `DATABASE_URL`
  fails by name rather than as a driver error about an undefined connection
  string.

  The connection pool is closed on shutdown, in `afterStop` — after the app's own
  stop hook and the draining server have both finished with it, since a pool
  closed any earlier takes the queries they are still entitled to make down with
  it. SQLite needs no counterpart: the process exiting releases the file.

  The project's generated coercion map is applied to either engine, so a deployed
  app and `pikku dev` agree about which columns are dates and which are booleans.
  It is attached when the project generated one and skipped when it did not — the
  map is built from `db/annotations.ts` rather than from the dialect, so an app
  that annotates no columns is one with nothing to coerce rather than one that
  should be handed no database at all.

  A SQLite file is located by `PIKKU_DATA_DIR` rather than derived from the bundle's
  own path: a deploy that swaps the release directory would otherwise take the
  database with it. `PIKKU_DATABASE_FILE` overrides it outright, for when the path
  has to match one something else already chose — notably `pikku db migrate`,
  which has to open the same file or the app runs against an unmigrated schema.
  Neither being set fails with the variable's name rather than as a SQLite error
  about a path of `undefined`.

- Updated dependencies [3d75643]
- Updated dependencies [3d75643]
  - @pikku/deploy@0.12.4

## 0.12.13

### Patch Changes

- 80eb5c0: Generate a desktop shell from `pikku deploy apply --desktop`

  `pikku deploy apply --provider standalone --runtime bun --desktop` now emits a
  `src-tauri/` crate that ships the compiled binary as a sidecar and opens a
  window on the server's own HTTP origin, so cookies, CORS and OAuth behave
  exactly as they do in a browser. Regeneration is idempotent and leaves an
  edited file alone rather than overwriting it.

  `--desktop-url https://app.example.com` builds the other shape: a shell that
  points at an already-deployed server. Nothing is bundled — no sidecar, no
  binary, and so no bun runtime to compile one — and the window is declared in
  `tauri.conf.json` rather than opened from Rust, because the origin is known up
  front. The url can also live in `pikku.config.json` as `deploy.desktop.url`,
  alongside `deploy.desktop.identifier`.

  Supporting changes: `SERVER_READY_MARKER` moved to `@pikku/deploy` (the CLI
  re-exports it from its old path), both HTTP runtimes expose the port they
  actually bound so `--port 0` reports a real port, and the generated server
  entry exits when its parent process goes away.

- 80eb5c0: feat: serve a built frontend from the pikku server's own origin

  A new `frontend` key in `pikku.config.json` names a directory of built
  frontend output. `pikku serve` mounts it, and `pikku deploy` ships it inside
  the distributable — into a directory beside the bundle for the node runtime,
  and embedded in the binary for a `bun build --compile` standalone. `pikku dev`
  deliberately ignores it and says so, because the frontend's own dev server owns
  that job.

  Pikku reads the frontend's output and never builds it, so an unbuilt directory
  fails with a message that says which build to run rather than booting a server
  that answers every page with a 404.

- Updated dependencies [80eb5c0]
- Updated dependencies [80eb5c0]
  - @pikku/deploy@0.12.2

## 0.12.12

### Patch Changes

- 32616af: Give the deploy pipeline one shared contract instead of a copy per adapter

  `DeploymentManifest`, `DeploymentUnit`, `EntryGenerationContext` and
  `ProviderAdapter` were hand-copied into eleven source files across the four
  provider adapters and the CLI — three copies inside `@pikku/deploy-cloudflare`
  alone. Nothing compared the copies, so they had already drifted: several typed
  `role` as a bare `string`, and none carried the manifest's addon-scoping fields.

  They now live in a new zero-dependency `@pikku/deploy` package that every
  adapter and the CLI import, and each adapter declares `implements
ProviderAdapter` so the compiler checks it against the contract it claims to
  satisfy. That check immediately caught a real disagreement: the deploy result's
  `workersDeployed` and `resourcesCreated` were `string[]` from Cloudflare — the
  shape the result file and the generated SDK types already record — but
  `Array<{ name: string }>` from the standalone adapter. Both are now `string[]`.

  The Lambda and Azure adapters also derived their esbuild externals from a
  hand-written list of 25 node builtins, so anything outside it (`async_hooks`,
  `perf_hooks`, `timers`, `http2`, …) was bundled instead of resolved from the
  runtime. They now use `nodeBuiltinExternals()`, which reads `builtinModules`
  from the running Node and cannot fall behind it.

- Updated dependencies [32616af]
  - @pikku/deploy@0.12.1

## 0.12.11

### Patch Changes

- 7406bfe: Rename the agent runtime from `AI*` to `Agent*` (#596)

  `AI` described the model provider, not the thing being named. Every symbol that
  belongs to the agent runtime now says `Agent`; the symbols that genuinely wrap a
  model provider — `AIEmbeddingService`, `AIProviderOptions`, `AIEmbedParams`,
  `AITranscriptionParams`, `AIGenerateImageParams` and their siblings, and the
  `@pikku/ai-vercel` / `@pikku/ai-deepinfra` / `@pikku/ai-voice` packages — keep
  their names.

  **Wiring**
  - `pikkuAIAgent` → `pikkuAgent`, `pikkuAIScorer` → `pikkuAgentScorer`,
    `pikkuAIJudge` → `pikkuAgentJudge`
  - `CoreAIAgent` → `CoreAgent`, `AIAgentInput` → `AgentInput`, `AIAgentStep` →
    `AgentStep`, `AIMessage` → `AgentMessage`, and the rest of the agent types
  - `AIAgentRunnerService` → `AgentRunnerService`, `AIStorageService` →
    `AgentStorageService`, `AIRunStateService` → `AgentRunStateService`

  **Entry points**

  `@pikku/core/agent` → `@pikku/core/agent`, `@pikku/core/agent-scorer` →
  `@pikku/core/agent-scorer`.

  **Queues**

  The scorer queues are now `agent-score-fast` and `agent-score-slow`. Drain the
  old `ai-score-fast` / `ai-score-slow` queues before deploying — jobs still
  sitting on them when the new workers start will never be picked up.

  **Scaffolds**

  The agent scaffold pikku wrote for your project — `<scaffold>/agent/agent.gen.ts`
  and its schemas file — imports `@pikku/core/ai-agent`, which no longer exists. A
  scaffold is normally written once and then left alone, so `pikku all` would find
  it present and leave the broken import in place. It now deletes an agent scaffold
  importing either removed entry point and regenerates it in the same run. Anything
  you added to that file goes with it, so move local edits out first.

  **Database**

  The agent tables are renamed: `ai_threads`, `ai_message`, `ai_tool_call`,
  `ai_working_memory`, `ai_run` and `ai_run_score` become `agent_threads`,
  `agent_message`, `agent_tool_call`, `agent_working_memory`, `agent_run` and
  `agent_run_score`, along with their indexes and the `ai_working_memory_pk`
  constraint. The same rename applies to the MongoDB collections.

  `ensurePikkuSchema` creates tables it cannot find, so an existing database will
  get empty `agent_*` tables and leave the old data stranded in `ai_*`. Rename
  them before the first boot on the new version:

  ```sql
  ALTER TABLE ai_threads        RENAME TO agent_threads;
  ALTER TABLE ai_message        RENAME TO agent_message;
  ALTER TABLE ai_tool_call      RENAME TO agent_tool_call;
  ALTER TABLE ai_working_memory RENAME TO agent_working_memory;
  ALTER TABLE ai_run            RENAME TO agent_run;
  ALTER TABLE ai_run_score      RENAME TO agent_run_score;
  ```

- 6794681: Publish the ecosystem surface as per-area sub-barrels under `@pikku/core/ecosystem/*`, and point generated code, the CLI, the inspector and the runtime adapters at them.

  348 names that only generated code, the toolchain or a runtime adapter ever imports now have a second home on `@pikku/core/ecosystem/<area>` — one sub-barrel per area, matching how core already publishes its entrypoints, so no single barrel grows without bound and a consumer only pulls in the area it uses.

  This step is additive: every name is still exported from the entrypoint it was published from before, so nothing downstream breaks. Removing them from the app-facing barrels is a later change, and needs a release carrying `./ecosystem/*` first.

- 5e4105e: fix(ws): cap the frame size every Pikku-owned WebSocketServer accepts

  `ws` defaults `maxPayload` to 100MB, and every `WebSocketServer` Pikku
  constructed omitted the option — so each one inherited that ceiling. A single
  unauthenticated upgrade could make the process buffer a 100MB frame, which no
  Pikku message needs: the channel protocol carries JSON control frames, not bulk
  payloads.

  `@pikku/ws` now exports `DEFAULT_WS_MAX_PAYLOAD` (1MB), and the servers Pikku
  owns are constructed with it — the `pikku dev` / `pikku serve` runner, the entry
  `@pikku/deploy-standalone` emits, and the `ws` template. Refusal is already
  defined by the protocol, so an oversized frame is closed with 1009 (message too
  big) rather than buffered.

  A server that genuinely needs to accept a larger frame now has to set
  `maxPayload` explicitly at its construction site. `yarn check:ws-max-payload`
  enforces that, so a new server cannot silently fall back to the 100MB default.

## 0.12.10

### Patch Changes

- fd9d834: Stop publishing internals that only their own package or file used. The declarations stay; only the entrypoint re-export is removed, so nothing that imported a name from where it is declared is affected.

## 0.12.9

### Patch Changes

- e110c55: Add runtime scoring for AI agents: `pikkuAIScorer` for heuristic grades and
  `pikkuAIJudge` for LLM-judged ones, graded off the request path on two queue
  lanes so a slow judge cannot starve the cheap checks. Grades are sampled
  deterministically per `(run, scorer)` and persisted to `ai_run_score`.

## 0.12.8

### Patch Changes

- 637e668: State every package's license in the package itself.

  Eight publishable packages had no `license` field, `@pikku/aws-services` said `UNLICENSED` by accident, and no package carried a LICENSE file at all — the grant lived only in the repo root, which npm tarballs never include. Every publishable package now declares its license and ships the matching LICENSE file, and `yarn check:licenses` fails the release if the two ever disagree.

  `@pikku/console` is now explicitly BUSL-1.1 and named in the root LICENSE's Licensed Work alongside `@pikku/cli` and `@pikku/inspector`; the Additional Use Grant still permits production use for any purpose, including in free and open source software. Everything else — runtimes, services, clients, deploy adapters and the agent skills — is MIT, as the root LICENSE already said.

## 0.12.7

### Patch Changes

- 6f6abfe: Mount MCP on the bun runtime. `@pikku/bun-server` now accepts `mcpJson`/`mcpPath`
  options and serves the MCP endpoint (default `/mcp`) via a new fetch-native
  handler on `PikkuMCPServer.createFetchHandler()`, which uses the MCP SDK's
  Web-Standard (`Request`→`Response`) streamable-HTTP transport — no `node:http`
  req/res. The standalone `--runtime bun` entry now wires the same `mcpImport` +
  `mcpJson` option the node entry already used, so a bun standalone build serves
  `/mcp` with the project's tools/resources/prompts instead of silently dropping
  them. `@pikku/modelcontextprotocol` is an optional peer dep of `@pikku/bun-server`
  (only imported when `mcpJson` is non-empty).

## 0.12.6

### Patch Changes

- 41ce2cb: Upgrade to TypeScript 6 and raise the minimum Node.js version to 22.

  All packages now build against `typescript@^6.0.3` and declare `engines.node >= 22`. Internal tooling (`ts-json-schema-generator`, `zod-to-ts`) was bumped to TypeScript 6-compatible releases.

## 0.12.5

### Patch Changes

- 04604fa: Mount /mcp in generated server/standalone entries when the unit has a non-empty mcp.gen.json. Previously only the dev server (`tsx src/server.ts`) mounted MCP; the deployed bundle (`pikku deploy plan`) never imported mcp.gen.json or passed `mcpJson` to `PikkuNodeHTTPServer`, so MCP tools/resources/prompts silently never served in production or standalone runtimes.

## 0.12.4

### Patch Changes

- e443e94: feat(deploy): standalone provider can target the bun runtime

  `pikku deploy plan|apply --provider standalone --runtime bun` now generates a
  `@pikku/bun-server` entry (native `Bun.serve` WebSockets, no `ws` package) and
  compiles the bundle into a single self-contained executable via
  `bun build --compile` — no runtime needed on the target host. The default
  remains `--runtime node`, which is unchanged (ships `bundle.js`, run with
  `node bundle.js`).

  `PikkuBunServer` now accepts an injectable `eventHub` in its options. Inject the
  same `BunEventHubService` you pass to `createSingletonServices` so functions and
  the WebSocket transport share one hub — otherwise a function's
  `eventHub.publish(...)` targets a different hub than the one holding the live
  sockets and broadcasts never reach connected clients. The standalone bun entry
  and the `bun` template now wire this shared hub, fixing cross-connection /
  cross-transport channel pub-sub on bun.

  Also removes the unused `@yao-pkg/pkg` dependency and its stale type shim from
  `@pikku/deploy-standalone` (the pkg-based binary path was dropped in #489).

## 0.12.3

### Patch Changes

- 9060165: Fix `@pikku/addon-graph` package exports so generated bootstrap files can be imported correctly. The Node.js HTTP server adapter is unified across dev, standalone, and container deployments. Next.js gains a worker-RPC transport. Date values in fetch responses now deserialise correctly.

## 0.12.2

### Patch Changes

- 5c98fd1: Switch standalone deploy from uWebSockets.js to Express + ws
  - Replace PikkuUWSServer with PikkuExpressServer in generated entry
  - Add WebSocket support via ws + pikkuWebsocketHandler
  - Remove pkg binary compilation — ship bundle.js directly
  - Remove native module (uws .node) handling
  - Add loadSchemas: false to avoid global state resolution issues
  - Add getHttpServer() to PikkuExpressServer for ws attachment

## 0.12.1

### Patch Changes

- 9104b68: Switch standalone deploy from uWebSockets.js to Express + ws
  - Replace PikkuUWSServer with PikkuExpressServer in generated entry
  - Add WebSocket support via ws + pikkuWebsocketHandler
  - Remove pkg binary compilation — ship bundle.js directly
  - Remove native module (uws .node) handling
  - Add loadSchemas: false to avoid global state resolution issues
  - Add getHttpServer() to PikkuExpressServer for ws attachment
