# @pikku/deploy

## 0.12.30

### Patch Changes

- 382dc58: Rename declarative workflows to `pikkuFlow` and expose node state and branching on `wire.flow`. Change `scaffold.graph` to `scaffold.flow`, then run `pikku update --update` and `pikku all`. The built-in functions now use `@pikku/addon-flow` and the `flow:` namespace. Drain runs that still reference `graph:*` before switching.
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

## 0.12.29

### Patch Changes

- 3d9fac3: The Slack messaging adapter now ships in `@pikku/addon-slack`. Import `SlackMessagingAdapter` and its helpers from `@pikku/addon-slack/messaging`. `pikku update --update` moves the dependency and the imports from `@pikku/gateway-slack`, and drops the old dependency when the addon is already declared.
- Updated dependencies [ee04401]
- Updated dependencies [252e9ba]
- Updated dependencies [a3be7cb]
- Updated dependencies [8b8ddcc]
- Updated dependencies [2674be2]
  - @pikku/core@0.12.175

## 0.12.28

### Patch Changes

- 6e06f58: Set `deploy.splitting: true` in `pikku.config.json` to keep each lazily imported module in its own file, so a standalone server only holds in memory the code it has used. It is off by default. When it is on, ship every `bundle.chunk-*.js` beside `bundle.js`; the compiled binary embeds them for you. Providers other than standalone keep building one file.
- f4dcde6: Register outbound providers and conversations with `wireMessaging` from `#pikku/messaging` or `@pikku/core/messaging`. Use `wire.messaging.reply` or return a message to reply in the originating Slack thread. Run `pikku update --update` to migrate legacy imports and recognized handler references, then run `pikku all`. The listener service is now `LocalMessagingService` from `@pikku/core/services/local-messaging`. Studio setup uses `definePlugin({ messaging })` and the admin status query uses `admin:messagingStatus` with `admin:messaging:read`. Review the runtime status table rename in the migration guide before applying schema changes.

  Messaging adapters can specialize the shared input and reply contracts. Use `InboundMessage` and `OutboundMessage` for portable handlers, or the provider’s types for metadata and rich content. `wireMessaging` checks the handler against its adapter.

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

## 0.12.27

### Patch Changes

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

## 0.12.26

### Patch Changes

- 4443455: Update dependencies to their latest versions. The packages that use better-auth now require 1.7.29 or newer. `pikku validate` reports an error for a project on an older better-auth. `pikku db` no longer wraps the database it hands the auth factory to silence Better Auth's schema check, which 1.7.29 runs on first use.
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
- Updated dependencies [258146e]
- Updated dependencies [fd86157]
  - @pikku/core@0.12.167

## 0.12.25

### Patch Changes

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

- cb1693c: A host can name platform services modules for a standalone build. `pikku deploy plan`, `pikku deploy apply` and `pikku ci -p` take `--platformServices <module>`, repeatable; `pikku ci` hands it to its plan stage, moving a path inside the project into the worktree. `pikku dev` and `pikku serve` take `--platform-services` the same way, now repeatable. Modules run in the order given, each over what the ones before it returned, and a later module's key wins with a warning. A module may also export a `serverLifecycle`, which the standalone entry, the generic server entry, `pikku dev` and `pikku serve` run around the app's: start in order, stop in reverse. Every stop hook runs even when one fails, and a failed start stops what had already started. A host module inside the project's source, whether the host requested it or the provider names it, is not mistaken for the app's lifecycle. `pikku dev` and `pikku serve` now run every shutdown step even when one fails (a failed `beforeStop` used to skip stopping the services and the server), and `pikku serve` now stops cleanly on SIGTERM as well as SIGINT, so a supervisor's stop runs the host's drain; in both, a second signal while stopping is ignored. In `pikku dev`, a signal that arrives while a failed frontend is already stopping the server no longer runs the stop hooks again.

  Each backend whose provider takes the modules (standalone) gets them; the others are built without them, with a warning, and a run where no backend takes them is refused before anything builds or deploys. The build refuses a module named twice, one with neither export, one that would bundle a second `@pikku/core`, a project `@pikku/core` too old for host modules, and a package it cannot find (a compiled `pikku` binary has no install to fall back on). `@pikku/core/lifecycle` exports the `PlatformServicesModule` type, the shape of such a module.

  New `@pikku/queue-nats/platform-services`: with `NATS_URL` set it connects to the stage's existing stream as `connectNats` does, registers the queue workers in `afterStart` and, in `beforeStop`, waits up to 10 seconds for the queue jobs and recurring fires in flight before the app's services stop (work still running after that is acknowledged if it finishes before the connection closes, and otherwise may be redelivered after its `ack_wait`); without `NATS_URL` it returns nothing, so the same build runs on the in-memory queue. `NatsLifecycle` gains an optional `drain()`, and `NatsServiceFactory` a `drainScheduler()`. `ProviderAdapter.platformServicesModule` may now return a list, and is called once without a context before anything builds; a caller that assumed a string return must handle a list. `@pikku/cli` now depends on `@pikku/queue-nats`.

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

## 0.12.24

### Patch Changes

- e2273da: A deploy build running under Bun no longer treats `ws`, `undici` or `bun:*` as Node built-ins. They were left out of the bundle and refused in a Worker, so a unit using `@cloudflare/puppeteer` failed to build.
- 32d3ae5: A host can supply platform services from one module exporting `createPlatformServices(env, services, { requiredServices })`: a deploy provider names it with `platformServicesModule(ctx)`, and whoever starts `pikku dev` or `pikku serve` passes it with `--platform-services <module>`. On Cloudflare Workers, Cloudflare containers and the server entry, platform services are now built before `createConfig`, which receives the `variables` they provide. `pikkuPlatformServices` from `@pikku/core/lifecycle` types that module's function.
- aaad408: Contributors are removed, with `@pikku/core/contributors`, `wireAddon({ contributors })`, the contributors command and config keys, and a deploy provider's `contributorSupport`. Services are ordinary code in three layers: a host's platform services (`createPlatformServices`, named by a deploy provider's `platformServicesModule(ctx)` or by `--platform-services`), `pikkuServices` and `pikkuWireServices`. Only the platform layer receives the raw environment. A `kysely` the platform module returns gets the app's column coercion map. See docs/MIGRATION.md.
- Updated dependencies [6f7b3a1]
- Updated dependencies [34929df]
- Updated dependencies [d340ea3]
- Updated dependencies [32d3ae5]
- Updated dependencies [fdca6f2]
- Updated dependencies [aaad408]
  - @pikku/core@0.12.163

## 0.12.23

### Patch Changes

- cbfc133: Database declarations: a column typed `bigint` reads as a number and throws above `Number.MAX_SAFE_INTEGER`; an undeclared `int8` or `numeric` reads as a string and `bytea` as `Uint8Array`; a `declareOnly` column's `type` is optional and derived from the database, and a `type`, `tsType` or `kind` that disagrees with the real column is an error. `default` and `onUpdate` take `{ now: true }`, `{ uuid: true }` (default only), a literal or `{ sql: { postgres?, mysql?, sqlite? } }`, spelled for the configured engine, with `onUpdate` generated as a Postgres trigger, a SQLite trigger or a MySQL column attribute. `input: false` marks a server-set column and removes it from the generated zod input schemas and the Kysely insert and update types. `default: { sql }` and an index `where` now take the per-engine object (breaking, see docs/MIGRATION.md).
- Updated dependencies [6da4140]
- Updated dependencies [cbfc133]
- Updated dependencies [5bee160]
- Updated dependencies [fa51478]
- Updated dependencies [21eb299]
- Updated dependencies [57ddb6d]
- Updated dependencies [2d788a3]
  - @pikku/core@0.12.161

## 0.12.22

### Patch Changes

- 5679af0: Breaking: `db/annotations.ts` is removed. Column annotations (`security`, `form`, `keyId`, `classification`, `kind`, `tsType`, `format`, `description`) are declared only on the columns in `db/tables.ts`; a table the migrations create is declared `declareOnly: true`. `pikku db migrate`, `generate`, `check` and `pikku validate` refuse a project that still has `db/annotations.ts`, pointing at docs/MIGRATION.md. `pikku db annotate`, `.pikku/db/classification-map.gen.d.ts` and `DbClassificationMap` are gone. `db/annotations.gen.json` is still written, now from the declaration alone, and removed when there is no `db/tables.ts`. The PKU910 hint, error messages, docs and skills name the column in `db/tables.ts`.
- Updated dependencies [681b92b]
- Updated dependencies [5679af0]
- Updated dependencies [3b07a5b]
- Updated dependencies [4c2f5c4]
- Updated dependencies [cc1735d]
- Updated dependencies [be8a952]
- Updated dependencies [e825b1a]
- Updated dependencies [36d5004]
- Updated dependencies [5d1ce7a]
  - @pikku/core@0.12.158

## 0.12.21

### Patch Changes

- 996d0af: Add the `TelemetryStore` interface and row types to `@pikku/core/telemetry-store` (types only), and `MemoryTelemetryStore` plus the `conformance(store, { ingest })` suite to `@pikku/core/telemetry-store/testing`. The testing subpath imports `node:test`, so it is declared server-tier in the cloud-support data. No new dependency.
- Updated dependencies [60f3aa7]
- Updated dependencies [70ee10a]
- Updated dependencies [42f4280]
- Updated dependencies [cedc84c]
- Updated dependencies [996d0af]
- Updated dependencies [de7d8cf]
  - @pikku/core@0.12.156

## 0.12.20

### Patch Changes

- 7ff1d77: Delete everything deprecated, with no shims: the `@pikku/ai-voice` and `@pikku/openapi-to-zod-schema` packages (use `@pikku/core/agent` and `@pikku/openapi-parser`), the `pikkuStudio` alias (use `definePlugin`), the `PikkuTaskScheduler` alias (use `InMemorySchedulerService`), the `pikku semver` command (use `pikku release diff` / `pikku release snapshot`), the unprefixed local-content read fallback (files must live under `private/` or `public/`; `resolveContentRequestTarget` drops its `mode` argument), the legacy `security: 'encrypted'` column annotation (use `security: 'secret'` with `form: 'wrapped'`), and the validator checks for the removed `ban()`/`virtualUser()` aliases and the dead Next.js client.
- 1540091: Frontends deploy through their resolved provider unless `deploy: false`. `ProviderAdapter` gains optional `frontends: { kinds, embedded }` and `deployFrontend()`; `standalone` declares `spa` and `static`, embedded. `pikku deploy plan` and `apply` fail before any build when a frontend's provider does not support its `kind`, and a `serve` frontend must use its backend's provider.
- bcdb663: Warn when an SSE route is deployed to a serverless target.

  `HttpRouteInfo` in the deployment manifest now carries `sse: true` for a route wired with `sse: true`, so anything reading the manifest can tell which routes hold a connection open. The build logs a warning for each SSE route on a serverless unit: a published event cannot reach it and it costs more than a WebSocket. Nothing is forced to a server target; the route deploys where it was going to.

- Updated dependencies [bcdb663]
- Updated dependencies [7ff1d77]
- Updated dependencies [70e4eee]
- Updated dependencies [9bdfec9]
  - @pikku/core@0.12.155

## 0.12.19

### Patch Changes

- c7db9e2: `pikku deploy apply` now exits non-zero when the deploy fails, and `--fromPlan` works for providers that write no `infra.json`, such as standalone. `deploy plan` stages `deploy.embed`, so a plan applied later carries the same files. `deploy.defaultProvider` now takes effect when `-p` is not given. `deploy apply --runtime` is a real option, refused unless the provider supports that runtime.
- Updated dependencies [a679e5d]
- Updated dependencies [307fb8d]
  - @pikku/core@0.12.152

## 0.12.18

### Patch Changes

- edd7abf: Platform-service contributors are plain objects an addon registers with `defineContributors` (new `@pikku/core/contributors`) and a project opts in to by name with `wireAddon({ contributors })`. `dev.contributors`, `deploy.contributors`, addon `pikku.contributors`, the string-emitting `PlatformServiceContributor` API and its helpers, the adapter `contributors` option and the `devPlatformServicesFile` config output are removed, and a leftover one is a hard error: the CLI refuses the config keys by name and the inspector reports an addon `package.json` with `pikku.contributors` as PKU364 (see `docs/MIGRATION.md`). Contributors can declare `onServerStart` / `onServerStop`, run around the app's server lifecycle in `pikku dev`, `pikku serve`, the generic server entry, standalone and the Cloudflare container entry (which now runs the app's own `serverLifecycle`); on a Worker `onServerStart` is a build error. `ProviderAdapter.contributorSupport` gains a required `runsServerLifecycle`. `@pikku/core` is a new peer dependency of the deploy packages and `@pikku/kysely` of `@pikku/deploy-cloudflare`. The names in `wireAddon({ contributors })` are typed from the addon's published contributors meta, so a name the addon does not register fails `tsc` and completes in the editor. A project gets a generated `#pikku/contributor` (`defineContributors` and `Contributor` typed against its own singleton services, type-only apart from core's helper); addons keep using `@pikku/core/contributors`.
- Updated dependencies [3562771]
- Updated dependencies [edd7abf]
- Updated dependencies [8a4233a]
  - @pikku/core@0.12.148

## 0.12.17

### Patch Changes

- a9318bd: Platform service contributors declare `needs` and `provides` and run in the order those require; an unmet need, a key provided twice or a cycle fails codegen by name. Generated `createPlatformServices(env, runtime)` receives the services the entry already built (`runtime.kysely` on standalone, after the database opens). Addons ship contributors in their package.json under `pikku.contributors`, picked up by `pikku dev` codegen and by `pikku deploy plan` / `apply`, which now also pass `deploy.contributors` from `pikku.config.json` to the adapter.

## 0.12.16

### Patch Changes

- be98e56: `@pikku/deploy-cloudflare` applies the generated column coercion map, as `pikku dev` does.

  The adapter now ships `coercionContributor`, on by default: when `db/coercion.gen.ts` exists, every entry's `createPlatformServices` wraps the platform's `services.kysely` with `createCoercionPlugin` and the map as a literal. It runs after every other contributor so it wraps the kysely they built. A platform whose own contributor already applies the map passes `coercion: false`.

  `EntryGenerationContext` gains `coercionMap`, filled by the deploy build from the project's `coercion.gen.ts`, and a contributor's `imports` function now receives the entry context as a second argument (`collectContributorImports` takes it as a third).

- 1112955: Deploy: `wireGateway` routes reach the deployment manifest.

  A webhook gateway is now served from its handler's unit — the POST/GET wrappers, the handler they call and the services it builds — and is listed under the new `manifest.gateways` (`GatewayDefinition`). Previously the wrappers became two units of their own without the handler's services or meta, and the gateway itself appeared nowhere in the manifest.

  Websocket and listener gateways have no unit a multi-unit provider can host, so `pikku deploy plan` / `apply` now fails naming each one and its route instead of building without it. Single-unit (standalone) deploys are unaffected.

  The inspector filter now filters gateways — by handler function id, gateway name, tags or route — so a per-unit build only imports the gateway wirings it serves, and `tags` on `wireGateway` takes effect on `pikku all` as documented.

  Breaking: `DeploymentManifest` has a required `gateways` field; code that constructs a manifest by hand has to supply it.

- 674af8a: Bump every external dependency to its latest minor or patch release.
- 939dac7: Cloudflare units register their addons' functions and schemas on first use instead of at Worker startup.

  `pikku all --lazy-addons` splits each wired addon's published bootstrap: its meta is still imported statically, while `schemas/register.gen.js` and `function/pikku-functions.gen.js` move into an exported, memoised `loadAddons()` as dynamic imports. Per-unit deploy codegen passes the flag for a provider whose adapter sets the new `ProviderAdapter.lazyAddonRegistration`; the Cloudflare adapter does, and its worker entries await `loadAddons()` before building singleton services. Addons already published work unchanged — the split reads their existing bootstrap, and one it does not recognise is imported whole. Other runtimes and the server container keep the eager bootstrap.

  On a synthetic addon the size of `@pikku/addon-github` (811 functions, 1416 schemas) module evaluation at startup fell from ~438ms to ~191ms and registers nothing until the first request.

- 19895c4: Every publishable package now ships only what it needs,, as `@pikku/core` does:

  - A `files` allow-list: `dist` (and `@pikku/aws-services`' `scripts`), plus the `README.md`, `LICENSE` and `package.json` npm always includes. Tarballs no longer carry `knowledge/`, `run-tests.sh`, test fixtures, stray `src/` files, the CHANGELOG or `tsconfig.tsbuildinfo`.
  - `build` deletes `dist/` and `tsconfig.tsbuildinfo` first (`bun run clean`), so a local publish can no longer ship modules whose sources were deleted.
  - `./package.json` is exported, so `import pkg from '@pikku/<name>/package.json'` resolves under an `exports` map.

## 0.12.15

### Patch Changes

- 984ffe3: Runtime tiers now come only from the cloudsupport data (github.com/pikkujs/cloudsupport), matched by package name and installed version. A `"pikku": { "runtime" }` block in `package.json` is no longer read, and the built-in packages no longer carry one. A package the data does not list is taken to be `serverless`: the unit verifier fails the build with `RUNTIME_TIER_VIOLATION` if its bundle reaches something serverless cannot run, and the fix is to add the package to cloudsupport. A unit's own tier is its `runtime`, else the provider's default; the project's `package.json` no longer sets it. The data ships as a vendored snapshot, refreshed with `scripts/sync-cloudsupport.mjs`.
- 15c4968: The default runtime path no longer needs `node:*`, `Buffer` or an unguarded `process`, so it loads on edge runtimes (Web APIs only).

  **Breaking:** `FileScenarioRunStore`, `scenarioArtifactContentType` and `scenarioRunSummary` leave the `@pikku/core/services` barrel because they use `node:fs`. Import them from `@pikku/core/services/file-scenario-run-store`. Pre-0.13 breaking changes still ship as a patch.

  **Breaking:** the HMAC helpers in `@pikku/core/hmac` run on Web Crypto, which is async. `hmacSha256Hex`, `hmacDigest`, `verifyHmacSignature` and `verifyPublicKeySignature` now return a Promise; `timingSafeStringEqual` stays synchronous. `WebhookService.sign` and `WebhookService.verify` return a Promise, and so does `verifySlackSignature` in `@pikku/gateway-slack`: `await` them. A function-style `verify` on a webhook source may return a Promise as well. `verifyPublicKeySignature` accepts RSA and EC (P-256, P-384, P-521) PEM keys; Ed25519 and RSA-PSS keys verify as false.

  `isProduction()` (and the `PIKKU_MODEL_ALIASES` and `PIKKU_ENV` reads) now ask the registered singleton services' `variables` service first, then `process.env` when `process` exists. With neither, `isProduction()` is true, so an edge deployment never exposes error details by accident. `LocalVariablesService` resolves its `process.env` default when constructed and falls back to an empty store without `process`.

  Workflow invocation ids use a built-in SHA-1 and stay byte-identical. `@pikku/kysely` and the Cloudflare hibernation server use `globalThis.crypto.randomUUID()` and no `Buffer`; `@pikku/kysely` is marked `sideEffects: false`. `@pikku/ai-deepinfra` reads `DEEPINFRA_API_KEY` only when `process` exists and decodes base64 audio without `Buffer`.

  Runtime tiers. A package declares where it can run in `package.json`: `"pikku": { "runtime": "edge" | "serverless" | "server" }`, with optional per-subpath overrides (`"exports": { "./dev": "server" }`). `server` is the default. `@pikku/core` and the default services are `edge` (core's Node-only subpaths are `server`), `@pikku/better-auth`, `@pikku/addon-admin` and `@pikku/cloudflare` are `serverless` (better-auth statically imports `node:crypto` scrypt), and `@pikku/addon-console` is `server` and must never land in a deployed unit.

  `pikku deploy` now verifies each deployed unit before bundling it. The unit is bundled with esbuild (neutral platform, `workerd`/`worker`/`browser` conditions) under its tier's profile, ahead of the adapter's aliases and stubs so they cannot hide anything, and the build fails when the bundle holds a package declared above the unit's tier or a Node built-in the runtime does not provide. The error names the unit, package, import chain and the fix. A built-in the provider stubs is a warning. On an edge unit, a bundled `InMemory*` class also fails the build. The unit's tier is its `runtime`, else the project's own `pikku.runtime`, else the provider default (`serverless` on Cloudflare). Packages that declare nothing are judged by their imports only.

  `ProviderAdapter.getRuntimeProfile(tier?)` returns the compat date, compat flags, the built-ins the runtime provides (keyed by compat date), the stubbed ones and the externals. The Cloudflare adapter derives `wrangler.toml`, the upload metadata and the bundle externals from it; `node:os` and `node:fs` are not provided before compat date 2025-09-15. The default is `nodejs_compat_v2` with compat date 2024-12-18, which is what `wrangler.toml` and Fabric's live workers already use, so Fabric deploys see no runtime change. Only the direct-API upload in `@pikku/deploy-cloudflare` (`createWorker`, used by its own `deploy()`) moves: it sent `nodejs_compat` with 2024-01-01 before. A newer date or flag is opt-in through the adapter option `new CloudflareProviderAdapter({ compatDate })` or `getCloudflareRuntimeProfile(tier, compatDate)`. From 2025-08-15 `node:http` and `node:https` exist, and from 2025-09-15 `node:os`, `node:fs` (stubbed by the build regardless) and `node:perf_hooks`; the verifier's allowed built-ins follow the effective date. A newer date changes the runtime of every worker deployed with it.

  `declareScopes(['pikku:console'])` (from `@pikku/core/scope`) declares scopes by id without wiring anything. `wireAddon({ scopes })` only requires a scope of an addon's functions; the tree arrives with the addon's metadata, so a role granting `pikku:console` used to fail PKU124 unless the addon was wired, and a wired `@pikku/addon-console` lands in every unit carrying the `/rpc` catch-all. An app that grants the scope without the console now calls `declareScopes` and no longer needs the scaffold or the addon. When the addon is wired its tree and descriptions win and the bare id adds nothing.

  More packages declare a tier after bundling each with the edge profile. `edge`: `@pikku/addon-graph`, `@pikku/pino`, `@pikku/jose`, `@pikku/ai-vercel`, `@pikku/ai-voice`. `serverless`: `@pikku/kysely-postgres` (postgres.js needs `node:buffer`, `stream`, `events`), `@pikku/backblaze` (`copyFile` reads a local file, which the build stubs), `@pikku/gateway-slack` (`@slack/web-api` imports `node:os` and `zlib`). `server`: `@pikku/schedule` (`cron` imports `child_process`), `@pikku/aws-services` (the AWS SDK's Node handler needs `node:http2`), `@pikku/browser` (puppeteer), and `@pikku/modelcontextprotocol` except its `./fetch` subpath, which is `edge`.

  `@pikku/addon-graph` no longer needs `node:crypto` or `Buffer`: the Crypto function hashes and HMACs on Web Crypto (MD5 is built in, since Web Crypto has none) and encodes with `TextEncoder`/`atob`/`btoa`, with output unchanged.

## 0.12.14

### Patch Changes

- 5a50446: deploy.embed puts files into a standalone binary, so a project ships with the assets it reads at runtime.

## 0.12.13

### Patch Changes

- cf40182: Deployed units that call `rpc.startWorkflow('x')` now get x's meta, so the call no longer fails with `WorkflowNotFoundError`. The inspector records `startsWorkflows` for literal `rpc.startWorkflow(...)` calls. It warns when a handler computes the workflow name or passes `rpc` to a helper, because the planner cannot see those calls.

  With workflow queues, the deploy planner gives a starter unit the workflow meta and orchestrator queue meta only (new `--workflowMeta` filter), plus `workflow-state` and `queue` services. Without queues the start runs inline, so the whole workflow is bundled. Core's `startWorkflow` now requires the workflow registration only for inline runs; queued runs need only the meta.

## 0.12.12

### Patch Changes

- 1fe79bc: SQLite extensions now load under bun on macOS. Bun there opens Apple's SQLite, which is built without extension loading, so the CLI points bun at Homebrew's libsqlite3 (`brew install sqlite`) as it starts, or at the one `PIKKU_SQLITE_LIBRARY` names; without one it warns and carries on without extensions. A bun standalone build on macOS embeds that libsqlite3 and opens its database with it, and fails if the build machine has none. Linux is unchanged: bun there brings a SQLite that loads extensions, and node uses `node:sqlite` everywhere.
- 1fe79bc: A standalone build of a SQLite app now ships its `db.sqliteExtensions` (sqlite-vec's vec0 by default) inside the artifact, so a migration or query that uses them works in production the way it does under `pikku dev`. The node bundle loads them from `sqlite-extensions/` beside itself; a compiled bun binary embeds them and writes them out under `$PIKKU_DATA_DIR/.pikku-sqlite-extensions/` on start. The libraries are the build machine's, so an extension that cannot be resolved there fails the build; `[]` builds without them.

  `createNodeSqliteKysely` and `createBunSqliteKysely` take an `extensions` list of library paths to load into the connection.

## 0.12.11

### Patch Changes

- d10f5c2: Resolve a standalone build's database the way every other pikku host resolves it.

  A standalone artifact opens its own database, and decided it had one by looking
  for `db/sqlite` or `db/postgres` on disk. Every other host goes through
  `loadUserConfigForDb`: `createConfig`'s `sqliteDb` / `postgresUrl` first, the
  directory conventions only as the fallback. An app that declares its database in
  config and keeps no migrations therefore got a `kysely` under `pikku dev` and
  none in its artifact — a clean build, a plausible 94MB bundle, and a first run
  that died on the line of `createSingletonServices` that reads it.

  The build now asks the same question in the same order. Only the engine travels:
  a configured SQLite path is a developer's local file and has no meaning on the
  target host, which still names its own through `PIKKU_DATA_DIR`. Declaring both
  dialects is refused by name, matching the existing refusal of two migration
  directories, and a `createConfig` that cannot be loaded falls back to the
  directories rather than failing a build — a project with no database at all must
  still bundle.

  Two JSDoc blocks that had drifted off their declarations are reattached:
  `EntryGenerationContext['db']`, which was documenting `version`, and
  `resolveStandaloneDb`, which was documenting `resolveProjectVersion`.

## 0.12.10

### Patch Changes

- 2ce5e4b: Add `deploy.grouping.strategy: 'services'` — one deployment unit per distinct
  set of singleton services.

  One unit per function is a lot of units, and `'single'` is the only alternative,
  which is too coarse: it puts the AI SDKs in with everything. `'services'` keys a
  function on the singleton services its body destructures, minus the ones every
  unit builds regardless, and names the unit for that set (`svc-todo-store`,
  `svc-base`). On `templates/functions` it turns 44 units into 10.

  The deploy target is part of the key, so a `server` unit is named `-server` and
  never merges with its serverless twin — a function can declare `deploy: 'server'`
  itself while carrying exactly the services a serverless one does, and keying on
  services alone made that plan fail the mixed-target refusal.

  Units named this way record their key as `servicesKey` in the deployment
  manifest. The existing `services` list is keyed by capability and cannot tell
  `workflowService` from `workflowRunService`.

- 5c236ee: A deployment unit records why it is where it is. `DeploymentUnit` gains `groupedBy` — the `deploy.grouping` rule that put its functions together — and `targetForcedBy` — the `serverlessIncompatible` services that crossed it to `target: 'server'`. Both are absent for the fallback and for a target that was chosen rather than forced, so anything reading a manifest can tell a deliberate `server` unit from a crossed one. `resolveDeployTarget` now shares `incompatibleServicesFor` with the analyzer, so resolving a target and explaining it cannot drift.

## 0.12.9

### Patch Changes

- b28a8c0: An addon's exposed functions get their own deployment unit

  `collectFilterNames` adds the `/rpc/:rpcName` scaffold name to every unit holding an exposed function, so that unit can serve its own `/rpc/<funcName>`. `filterInspectorState` read that same string back as "this unit is the generic dispatcher" and kept every wired addon's declaration for it, so almost every function unit imported each addon's whole package bootstrap — and the node-only modules it reaches.

  No unit retains a wired addon on the strength of a catch-all route any more. Instead the analyzer emits a unit per addon carrying that addon's exposed functions, and the unit serving `/rpc/:rpcName` dispatches to it over a service binding rather than bundling it. Granularity is per addon rather than per function because an addon publishes a single prebuilt bootstrap that registers all of its functions at once.

  `node:child_process` joins `node:fs` as a stubbed builtin: Workers have no implementation of it under any compatibility flag, and it is reached from the console addon's audit tooling.

  `DeploymentUnit` gains `dispatch`, an RPC-name → unit-name map for calls whose target unit isn't the kebab-cased RPC name. `rpc.exposed(name)` falls through to the deployment service for a namespaced name with no local metadata, and Cloudflare function units with a `dependsOn` now get a `deploymentService`, which previously only gateway units had.

## 0.12.8

### Patch Changes

- a1eb8d2: the runtime's built-in remote job inbox stands down on units that wire the inbox themselves, so `scaffold.remoteJobs` routes and their middleware actually serve dispatch

## 0.12.7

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

## 0.12.6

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

## 0.12.5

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

## 0.12.4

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

## 0.12.3

### Patch Changes

- 8852a75: Register an agent invoked from a function body in the calling deployment unit.

  `runAgent('houseAssistant', ...)` and `rpc.agent.run('houseAssistant', ...)` resolve against the in-process agent registry, but the deploy analyzer only ever put an agent's registration in its own `agent-*` unit. A function calling one landed in a separate unit whose bootstrap never registered it, so the deployed worker threw `AI agent not found: houseAssistant`.

  The inspector now records a string-literal agent name passed to `runAgent` / `streamAgent` / `rpc.agent.run` / `rpc.agent.stream` in a function body under `agents.invokedAgentsByFile`, mirroring what it already does for `rpc.invoke` targets. The analyzer carries those names on the calling unit as `invokedAgents` and adds the `ai-model` / `ai-storage` service requirements, and per-unit codegen puts the agent — and its tools — into that unit's filter names so its wiring is generated there too. A dynamic (template-literal) agent name is warned about, as it is for `rpc.invoke`.

## 0.12.2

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

## 0.12.1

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
