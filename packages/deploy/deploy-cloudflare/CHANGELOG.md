# @pikku/deploy-cloudflare

## 0.12.27

### Patch Changes

- a87007f: `pikku validate` fails on `setTimeout`, `setInterval` and `node:timers` / `timers/promises` imports in app source (PKU731, error by default; `lint.timers` can be `warn` or `off`), because a serverless function stops after the event that woke it; a timer inside a function declared `deploy: 'server'` is not reported. `pikku deploy plan` and `apply` warn when a project deploying to a serverless target without a long-running trigger worker wires a `wireTriggerSource` that has consumers, since the source never starts. The deploy docs and the trigger, deploy and build skills now say which wiring serverless targets can run.

## 0.12.26

### Patch Changes

- aaa22ea: Adds a typed cache. `defineCache({ prefix, schema, ttl })` from `@pikku/core/cache` is a declaration the inspector checks at build time; `pikku` generates a `TypedCacheService` from every declaration, so `cache.get('prefix', key)`, `cache.set('prefix', key, value)` and `cache.del('prefix', key)` are typed and use the declared ttl. There is no in-process fallback: `createSingletonServices` constructs the typed service over a backend. A `CacheService` ttl is whole seconds with a 60 second minimum on every backend; a shorter one is refused, never rounded up. `InMemoryCacheService` and `KyselyCacheService` (each taking a `maxEntries` option, which `pikku dev` fills from `config.cache.maxEntries`), `RedisCacheService` and `CloudflareKVCacheService` back it; the Kysely one sweeps expired rows every minute. `pikku dev` uses the Kysely cache when the project has a database and an in-memory one otherwise, and a Cloudflare unit that destructures `cache` gets a KV-backed one.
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
  - @pikku/kysely@0.13.49
  - @pikku/deploy@0.12.26

## 0.12.25

### Patch Changes

- 33cde1a: Security: the generated standalone, server and container entries no longer overwrite the app's `hostname` with `0.0.0.0`. They listen on `HOST` when it is set, otherwise on the `hostname` from `createConfig`, otherwise on `0.0.0.0`. If your config sets `localhost` or `127.0.0.1` and the app runs in a container, set `HOST=0.0.0.0`.
- 32d3ae5: A host can supply platform services from one module exporting `createPlatformServices(env, services, { requiredServices })`: a deploy provider names it with `platformServicesModule(ctx)`, and whoever starts `pikku dev` or `pikku serve` passes it with `--platform-services <module>`. On Cloudflare Workers, Cloudflare containers and the server entry, platform services are now built before `createConfig`, which receives the `variables` they provide. `pikkuPlatformServices` from `@pikku/core/lifecycle` types that module's function.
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

## 0.12.24

### Patch Changes

- edd7abf: Platform-service contributors are plain objects an addon registers with `defineContributors` (new `@pikku/core/contributors`) and a project opts in to by name with `wireAddon({ contributors })`. `dev.contributors`, `deploy.contributors`, addon `pikku.contributors`, the string-emitting `PlatformServiceContributor` API and its helpers, the adapter `contributors` option and the `devPlatformServicesFile` config output are removed, and a leftover one is a hard error: the CLI refuses the config keys by name and the inspector reports an addon `package.json` with `pikku.contributors` as PKU364 (see `docs/MIGRATION.md`). Contributors can declare `onServerStart` / `onServerStop`, run around the app's server lifecycle in `pikku dev`, `pikku serve`, the generic server entry, standalone and the Cloudflare container entry (which now runs the app's own `serverLifecycle`); on a Worker `onServerStart` is a build error. `ProviderAdapter.contributorSupport` gains a required `runsServerLifecycle`. `@pikku/core` is a new peer dependency of the deploy packages and `@pikku/kysely` of `@pikku/deploy-cloudflare`. The names in `wireAddon({ contributors })` are typed from the addon's published contributors meta, so a name the addon does not register fails `tsc` and completes in the editor. A project gets a generated `#pikku/contributor` (`defineContributors` and `Contributor` typed against its own singleton services, type-only apart from core's helper); addons keep using `@pikku/core/contributors`.
- Updated dependencies [3562771]
- Updated dependencies [edd7abf]
- Updated dependencies [8a4233a]
  - @pikku/core@0.12.148
  - @pikku/deploy@0.12.18

## 0.12.23

### Patch Changes

- a9318bd: Platform service contributors declare `needs` and `provides` and run in the order those require; an unmet need, a key provided twice or a cycle fails codegen by name. Generated `createPlatformServices(env, runtime)` receives the services the entry already built (`runtime.kysely` on standalone, after the database opens). Addons ship contributors in their package.json under `pikku.contributors`, picked up by `pikku dev` codegen and by `pikku deploy plan` / `apply`, which now also pass `deploy.contributors` from `pikku.config.json` to the adapter.
- Updated dependencies [a9318bd]
  - @pikku/deploy@0.12.17

## 0.12.22

### Patch Changes

- be98e56: `@pikku/deploy-cloudflare` applies the generated column coercion map, as `pikku dev` does.

  The adapter now ships `coercionContributor`, on by default: when `db/coercion.gen.ts` exists, every entry's `createPlatformServices` wraps the platform's `services.kysely` with `createCoercionPlugin` and the map as a literal. It runs after every other contributor so it wraps the kysely they built. A platform whose own contributor already applies the map passes `coercion: false`.

  `EntryGenerationContext` gains `coercionMap`, filled by the deploy build from the project's `coercion.gen.ts`, and a contributor's `imports` function now receives the entry context as a second argument (`collectContributorImports` takes it as a third).

- 939dac7: Cloudflare units register their addons' functions and schemas on first use instead of at Worker startup.

  `pikku all --lazy-addons` splits each wired addon's published bootstrap: its meta is still imported statically, while `schemas/register.gen.js` and `function/pikku-functions.gen.js` move into an exported, memoised `loadAddons()` as dynamic imports. Per-unit deploy codegen passes the flag for a provider whose adapter sets the new `ProviderAdapter.lazyAddonRegistration`; the Cloudflare adapter does, and its worker entries await `loadAddons()` before building singleton services. Addons already published work unchanged — the split reads their existing bootstrap, and one it does not recognise is imported whole. Other runtimes and the server container keep the eager bootstrap.

  On a synthetic addon the size of `@pikku/addon-github` (811 functions, 1416 schemas) module evaluation at startup fell from ~438ms to ~191ms and registers nothing until the first request.

- 19895c4: Every publishable package now ships only what it needs,, as `@pikku/core` does:

  - A `files` allow-list: `dist` (and `@pikku/aws-services`' `scripts`), plus the `README.md`, `LICENSE` and `package.json` npm always includes. Tarballs no longer carry `knowledge/`, `run-tests.sh`, test fixtures, stray `src/` files, the CHANGELOG or `tsconfig.tsbuildinfo`.
  - `build` deletes `dist/` and `tsconfig.tsbuildinfo` first (`bun run clean`), so a local publish can no longer ship modules whose sources were deleted.
  - `./package.json` is exported, so `import pkg from '@pikku/<name>/package.json'` resolves under an `exports` map.

- Updated dependencies [be98e56]
- Updated dependencies [1112955]
- Updated dependencies [674af8a]
- Updated dependencies [939dac7]
- Updated dependencies [19895c4]
  - @pikku/deploy@0.12.16

## 0.12.21

### Patch Changes

- fdcc821: Fabric is gone from the open toolchain. The previous names are removed with no aliases.

  The CLI group is `pikku cloud …` and the export is `@pikku/cli/cloud`. The project link is the `cloud` key of `pikku.config.json` (`cloud.projectId`), the CLI keeps its local state in `~/.pikkustudio` (run `pikku cloud login` again), and the project config file is `pikkustudio.config.json`.

  Every environment variable drops the `FABRIC_` prefix for `PIKKUSTUDIO_` with the same suffix: `PIKKUSTUDIO_API_URL`, `PIKKUSTUDIO_PROJECT_ID`, `PIKKUSTUDIO_TOKEN`, `PIKKUSTUDIO_OPERATOR_TOKEN`, `PIKKUSTUDIO_AUTH_PUBLIC_KEY`, `PIKKUSTUDIO_STAGE_ID` and the rest. Rename them wherever you set them.

  Wire ids: the operator sign-in route is `/sign-in/cloud`, the plugin and mode literal is `'cloud'`, the Better Auth plugin is `pikkuCloud`, its session field is `pikkustudioadmin`, and the signature header is `x-cloud-sig`. The cloud API calls are `getCloudLogs`, `getCloudLogsByStageKind`, `cloudCliProjects`, `cloudCliDeployments`, `providedByCloud` and `recordCloudAnalyticsEvents`. Addon packages are `@pikkustudio/*`, scaffolded files live under `scaffold/cloud` and `__cloud_*__`, and the API hosts are the `pikkustudio.app` and `pikkustudio.dev` domains.

  `pikku skills install --fabric` is `--cloud`, the install group is `cloud`, and the skills are `pikku-cloud`, `pikku-cloud-debug`, `pikku-admin-to-cloud` and `pikku-blueprint-to-cloud`.

  The stale analytics forwarder copies are removed from the online-shop example and the starter template.

  The sealed-box salt stays `pikkufabric/sealed-box/v1`: it is a cryptographic constant that already-sealed secrets depend on.

## 0.12.20

### Patch Changes

- 6f11bb5: A deployed Cloudflare Worker is always production. The adapter now pins `process.env.NODE_ENV` to `"production"` in the bundle, and core's `isProduction()` reads the literal `process.env.NODE_ENV` so that pin takes effect. Before, a Worker had no `NODE_ENV`, so `isProduction()` was false and every 5xx response returned the error message and stack trace to the client. `process.env.NODE_ENV` now wins over a variables service when it is set.
- 65675b2: Stub `fs`, `fs/promises` and `child_process` whether they are imported bare or with the `node:` prefix. The stub patterns only matched the prefixed form, so a dependency importing bare `fs` (such as `@pikku/core/services/temporary-file-service`) was aliased to `node:fs` after the stub check and failed every unit bundle with `Could not resolve "node:fs" (originally "fs")`.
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

- d75a23d: Await previously un-awaited promises (session setters, channel sends, schema compile, trigger and CLI renderer calls) and handle rejections in fire-and-forget timers and signal handlers, found by type-aware `no-floating-promises` / `no-misused-promises`.
- Updated dependencies [984ffe3]
- Updated dependencies [15c4968]
  - @pikku/deploy@0.12.15

## 0.12.19

### Patch Changes

- fa83945: Server (container) entries now run on `@pikku/bun-server` and the generated Dockerfile uses `oven/bun`. The standalone provider is bun-only: the `--runtime` option and the node entry are removed. The remote job inbox is served by the `scaffold.remoteJobs` routes, so `@pikku/node-http-server` no longer carries the `dispatchJobs` / `dispatchSecret` shim.

## 0.12.18

### Patch Changes

- 7a6595e: Serve MCP on a Cloudflare deploy.

  An MCP unit deployed to Workers answered nothing, for three independent
  reasons, and each one hid the next:

  - the analyzer gave the unit `routes: []`, so the dispatcher had no route to
    send it;
  - `generateGatewayEntry` emitted a bare `createCloudflareWorkerHandler` and
    dropped the `mcpJson` the CLI had already resolved for it;
  - `@pikku/cloudflare` had no way to receive an MCP surface at all — its
    `createCloudflareMCPHandler` was an alias for the plain worker handler, under
    a comment saying the protocol was handled elsewhere. It wasn't.

  The unit now carries the routes MCP actually needs — `POST`, `GET` and `DELETE`
  on the endpoint, plus the two RFC 9728 discovery paths — the generated entry
  passes its surface through, and `@pikku/cloudflare/mcp` mounts a
  `PikkuMCPServer` over `createFetchHandler`, falling through to the unit's
  ordinary HTTP routing for everything it does not own. A tool call now runs end
  to end through the worker's `fetch`, which a test asserts rather than assumes.

  MCP lives behind its own entry point so that the SDK only reaches the bundle of
  a unit that serves MCP, and a unit whose surface came back empty stays an
  ordinary worker rather than shipping it to answer 404s.

  `setupServices` now keys its per-isolate cache by the factories that built it.
  It served one unit per isolate and so never noticed, but a second unit's
  factories asking for services were being handed the first unit's.

  Mounting it also uncovered a latent bug in the entry generator. A path into a
  dot-directory — `.pikku/mcp/mcp.gen.json` — starts with a dot without being
  relative, and the generator's guard tested for `.` alone, so it emitted a bare
  specifier no bundler can resolve. Nothing hit it before, because the MCP import
  was the first one to point inside `.pikku` and was never emitted anyway. There
  is now one helper doing this, with the guard the bootstrap import already had.

  Known seam: the analyzer hardcodes `/mcp`, because it never reads the generated
  `mcp.gen.json`. Pikku's own codegen never writes an `mcpPath` there, so the
  route table and the mount agree today — but a project that overrides it moves
  the mount without moving the routes.

- 938f9ef: Bind a repeated service dependency once in the generated `wrangler.toml`, and
  refuse two dependencies that would bind as one

  A gateway collects one dependency per function it serves, so two functions
  sharing a unit emitted that unit's `[[services]]` block twice — and wrangler
  refuses a config that binds the same name twice, which fails the deploy
  outright rather than merely repeating a line.

  Two genuinely different units can also collapse onto a single binding name,
  because the emitted name flattens `-`, `_` and camel humps alike: `svc-base`,
  `svc_base` and `svcBase` all become `SVC_BASE`. Emitting the winner and
  dropping the loser would leave the loser's callers bound to the winner's
  worker — a deploy that succeeds and then answers from the wrong service. That
  now fails the generation with both names, which is a naming problem the author
  can see and fix.

## 0.12.17

### Patch Changes

- b28a8c0: An addon's exposed functions get their own deployment unit

  `collectFilterNames` adds the `/rpc/:rpcName` scaffold name to every unit holding an exposed function, so that unit can serve its own `/rpc/<funcName>`. `filterInspectorState` read that same string back as "this unit is the generic dispatcher" and kept every wired addon's declaration for it, so almost every function unit imported each addon's whole package bootstrap — and the node-only modules it reaches.

  No unit retains a wired addon on the strength of a catch-all route any more. Instead the analyzer emits a unit per addon carrying that addon's exposed functions, and the unit serving `/rpc/:rpcName` dispatches to it over a service binding rather than bundling it. Granularity is per addon rather than per function because an addon publishes a single prebuilt bootstrap that registers all of its functions at once.

  `node:child_process` joins `node:fs` as a stubbed builtin: Workers have no implementation of it under any compatibility flag, and it is reached from the console addon's audit tooling.

  `DeploymentUnit` gains `dispatch`, an RPC-name → unit-name map for calls whose target unit isn't the kebab-cased RPC name. `rpc.exposed(name)` falls through to the deployment service for a namespaced name with no local metadata, and Cloudflare function units with a `dependsOn` now get a `deploymentService`, which previously only gateway units had.

- Updated dependencies [b28a8c0]
  - @pikku/deploy@0.12.9

## 0.12.16

### Patch Changes

- e861ec1: Stub `node:fs` in Cloudflare worker bundles instead of leaving it external. Workers have no `node:fs` under any compatibility flag, so a bundle that imports it — as `@pikku/addon-console`'s management functions do — dies at upload with `No such module "node:fs"`. Listing the node builtins individually lets the existing stub plugin take it, the same way `pg`/`postgres` are already stubbed.

## 0.12.15

### Patch Changes

- a1eb8d2: the runtime's built-in remote job inbox stands down on units that wire the inbox themselves, so `scaffold.remoteJobs` routes and their middleware actually serve dispatch
- Updated dependencies [a1eb8d2]
  - @pikku/deploy@0.12.8

## 0.12.14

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

## 0.12.13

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

## 0.12.12

### Patch Changes

- f25f4a2: Fix seven defects found taking one project through `pikku fabric` to deploy

  **`deploy plan` rewrote the project's own scaffold.** Per-unit codegen re-runs
  `pikku all` with `--outDir` pointed at a unit's `.pikku`, and scaffold imports
  are computed against `config.outDir` — so `console.gen.ts` came back importing
  `../../../../../.deploy/cloudflare/units/<unit>/.pikku/pikku-types.gen.js` and
  the source stopped typechecking until the next ordinary `pikku all`.

  A guard for this already existed in four generators and had never once fired:
  `LocalVariablesService.get` runs values through `JSON.parse`, so
  `PIKKU_DEPLOY_CODEGEN=1` arrived as the number `1` and every `=== '1'` test
  was false. The comparison is fixed behind a shared `isDeployCodegen`, and the
  real guard now sits in the file writer, which refuses writes _and removals_
  under the scaffold directory for the duration of a per-unit run. Guarding the
  writer rather than each generator matters here: seven further generators had no
  guard at all, several write scaffold source and `.pikku` artifacts in the same
  pass (so an early return would skip too much), and the legacy-scaffold pruners
  delete from the source tree without going through a generator.

  **`fabric validate` passed on a project that could not deploy.** Deploy clones
  the repository, so a `pikkufabric.config.json` that exists only in the working
  tree is absent exactly when it is needed, and the build container aborts with
  `pikkufabric.config.json not found in repository root`. Validate now reports
  that as an error, and its success line distinguishes "can be linked" from
  "will deploy" instead of reporting unqualified success at a project that is not
  linked yet.

  **`description` reached `infra.json` as raw source.** `getPropertyValue` fell
  back to `node.getText()`, which is indistinguishable from the value for a lone
  literal — so nobody noticed that a description written as `'a ' + 'b'` arrived
  with the quotes and the `+` still in it, and rendered that way in the console.
  Compile-time constant strings are now folded, checker-free, so a node that
  cannot be resolved statically still takes the old path.

  **A wired addon that was not installed failed silently.** A missing package
  makes `resolveAddonMeta` return null, which was caught and downgraded to a
  warning; every `ref('<namespace>:…')` then resolved to nothing and the surface
  was dead at runtime with nothing in the build output saying why. The generated
  console is the common case. `wireAddon` now requires its package to be
  installed (`PKU340`), the mirror of the existing `wireRemoteAddon` check whose
  own docs already described this half as if it existed.

  **The audit-table check demanded an unquoted identifier.** Kysely's schema
  builder always quotes, so `create table "audit"` read as missing on the
  projects most likely to have it. Both this and the better-auth table checks now
  share one matcher that accepts each dialect's quoting — matched pairs only, so
  `"audit'` is not a hit — plus an optional schema qualifier.

  **Cloudflare bundles kept `pg`.** `getStubModules()` named `postgres` and
  `kysely-postgres-js` but not `pg`, which is the more common driver in
  application code, equally unreachable on a Worker, and additionally pulls at
  `net`/`tls` and `pg-native`, which a Worker build cannot resolve at all.

  **The deploy plan listed one secret twice.** Two `defineSecret` calls may
  legally share a `secretId` under different local names — the auth scaffold's
  `betterAuthSecret` alongside a hand-written one is the everyday case — and the
  manifest mapped them straight through, so the plan printed two identical
  `create` lines for one resource and `countUnchanged` counted it twice. Secrets
  and variables are now deduplicated in the manifest itself, where variables were
  already being collapsed by accident downstream.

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

## 0.12.10

### Patch Changes

- fd9d834: Stop publishing internals that only their own package or file used. The declarations stay; only the entrypoint re-export is removed, so nothing that imported a name from where it is declared is affected.

## 0.12.9

### Patch Changes

- 637e668: State every package's license in the package itself.

  Eight publishable packages had no `license` field, `@pikku/aws-services` said `UNLICENSED` by accident, and no package carried a LICENSE file at all — the grant lived only in the repo root, which npm tarballs never include. Every publishable package now declares its license and ships the matching LICENSE file, and `yarn check:licenses` fails the release if the two ever disagree.

  `@pikku/console` is now explicitly BUSL-1.1 and named in the root LICENSE's Licensed Work alongside `@pikku/cli` and `@pikku/inspector`; the Additional Use Grant still permits production use for any purpose, including in free and open source software. Everything else — runtimes, services, clients, deploy adapters and the agent skills — is MIT, as the root LICENSE already said.

## 0.12.8

### Patch Changes

- 41ce2cb: Upgrade to TypeScript 6 and raise the minimum Node.js version to 22.

  All packages now build against `typescript@^6.0.3` and declare `engines.node >= 22`. Internal tooling (`ts-json-schema-generator`, `zod-to-ts`) was bumped to TypeScript 6-compatible releases.

## 0.12.7

### Patch Changes

- d720ae8: Expose `serviceNames` (each unit-service's `sourceServiceName`) on `PlatformImports`, so a `PlatformServiceContributor` can gate its imports/emit on a custom platform-specific service being required by the unit — without the OSS adapter needing to know that service by name.

## 0.12.6

### Patch Changes

- e6bb2d6: feat(node-http-server): dispatch cron + queue jobs into the server-target container

  A `deploy: 'server'` unit runs in a long-lived Node container and is never
  uploaded as a CF script, so its scheduled tasks and queue workers previously
  had no way to fire — dispatch only reached CF scripts. `PikkuNodeHTTPServer`
  now mounts two authenticated dispatch routes when `dispatchJobs` is enabled:
  `POST /__pikku/scheduler-job` (`runScheduledTask`) and `POST /__pikku/queue-job`
  (`runQueueJob`), gated by a `dispatchSecret` checked with `timingSafeEqual`
  against an `x-pikku-dispatch` header. The cloudflare adapter's generated server
  entry now passes `{ dispatchJobs: true, dispatchSecret: process.env.PIKKU_DISPATCH_SECRET }`,
  so a fabric proxy can forward `/__pikku/*` dispatch to the container exactly
  like it forwards HTTP — one dispatch primitive for both runtimes.

## 0.12.5

### Patch Changes

- d76d50f: feat(deploy): inject platform services into `target: 'server'` container entries

  The generic server (container) entry booted the user's
  `createSingletonServices(config)` with no platform injection, so a container
  that relies on a platform-provided service (kysely from `DATABASE_URL`, secrets
  from `PIKKU_SECRET_KEK`, …) 500s on first access — the provider's contributors
  only ran in the serverless worker entries.

  The provider adapter gains an optional `generateServerEntrySource(ctx)`; the
  build pipeline now prefers it over the provider-agnostic generator for server
  units. The Cloudflare adapter implements it to emit a `@pikku/node-http-server`
  entry that runs the same contributor-driven `createPlatformServices` as its
  workers — sourcing bindings from `process.env` and merging the result into
  `createSingletonServices` exactly like `setupServices` does on the worker. The
  CF-runtime service blocks (queue/workflow/AI) are omitted since a Node
  container carries no such Worker bindings. Providers that don't implement the
  hook fall back to the unchanged generic generator.

## 0.12.4

### Patch Changes

- 5905864: perf(deploy): stub the Postgres driver out of Cloudflare worker bundles

  Templates construct their Kysely instance from `DATABASE_URL`, branching on the
  URL scheme: a `postgres://` URL pulls in `postgres` + `kysely-postgres-js`, any
  other URL uses the libsql/Turso dialect. On Cloudflare the URL is always libsql,
  so the Postgres branch is never taken — yet esbuild still inlined the Postgres
  driver (~40KB+) into every worker bundle as dead weight.

  Adds a `getStubModules()` provider hook (mirroring `getExternals()`): regex
  sources for modules the provider's runtime never executes, stubbed to `export {}`
  during bundling. The Cloudflare adapter returns `^postgres$` + `^kysely-postgres-js$`.
  Unlike `getExternals`, a stub removes the bytes entirely instead of leaving a
  bare runtime import to resolve. Applied to worker units only (the server
  container keeps Postgres, since it's a real Node process that may use it).
  Verified: cloudflare deploy verifier 21/21; a `postgres` import bundles to 48
  bytes (was 38,032) once stubbed.

## 0.12.3

### Patch Changes

- 9060165: Workflow steps now support per-step `retries` and `retryDelay` configuration. Cloudflare deployments gain Workflow Durable Object bindings for graph-DSL workflows on Workers-for-Platforms, and the deploy bundle now boots cleanly on the Cloudflare Workers runtime.

## 0.12.2

### Patch Changes

- b1b2681: fix(cloudflare): channel unit bundle was missing the `WebSocketHibernationServer` named re-export

  Two issues blocked Workers-for-Platforms channel deploys:
  1. The CF deploy adapter generated `entry.ts` with
     `export { PikkuWebSocketHibernationServer ... } from '@pikku/cloudflare/websocket'`,
     but `PikkuWebSocketHibernationServer` actually lives in
     `@pikku/cloudflare/handler` (`/websocket` exports the abstract base
     `CloudflareWebSocketHibernationServer`). Switched the adapter import to
     `/handler`.
  2. With `bundle: true, format: 'esm'`, esbuild tree-shook the named
     re-export because nothing inside the bundle used it — leaving CF to
     reject the upload with `10070: Cannot apply new-class migration to
class 'WebSocketHibernationServer' that is not exported by script`.
     Added `sideEffects` to `@pikku/cloudflare`'s package.json marking
     `handler-factories.js` and `cloudflare-hibernation-websocket-server.js`
     as side-effectful so esbuild preserves the export.

  Together these let `wireChannel(...)` units deploy to a Workers-for-Platforms
  dispatch namespace with the DO migration accepted.

## 0.12.1

### Patch Changes

- 9e8605f: Add Workers for Platforms dispatch namespace support and AI agent fixes.
  - deploy-cloudflare: Thread dispatchNamespace through deploy pipeline, reads CF_DISPATCH_NAMESPACE env var
  - core: Fix auth-gated tools visible to unauthenticated sessions (null session now hides permission-gated items)
  - core: Recursive null stripping in AI agent tool call resume path
  - ai-vercel: Handle anyOf/oneOf/array types when making optional fields nullable for strict providers

- 7ab3243: Add server-fallback deployment target for functions that can't run serverless.

  Functions can declare `deploy: 'serverless' | 'server' | 'auto'`. With `serverlessIncompatible` config, the analyzer auto-routes functions using incompatible services to a container.

  Server functions are merged into a single tree-shaken unit with a PikkuUWSServer entry, Dockerfile, and CF Container proxy Worker.

  Also adds sub-path exports to @pikku/cloudflare for tree-shaking (greet bundle 1.6MB → 444KB) and deploy verifiers for cloudflare, serverless, and azure providers.
