## 0.12.45

### Patch Changes

- fb96fd7: Streamed agent reasoning reaches the client with its text; it arrived empty. A remote addon credential that is an object is refused instead of being sent as `[object Object]`. Binary data sent on an event stream is written as its text on every server. The Cloudflare workflow client rejects an unsupported call instead of throwing at once. The flow `groupBy` function accepts values such as `constructor` and tells objects apart. A missing schema validator is reported as an error with a stack. Every line of a text sent on an event stream stays in its one event on Express, Fastify and uws. Output read from a child process keeps letters that arrive in two pieces.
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
- Updated dependencies [e4ef68a]
- Updated dependencies [216799c]
- Updated dependencies [6b3af55]
- Updated dependencies [0e1dd70]
- Updated dependencies [fb245ca]
- Updated dependencies [a6a12fd]
- Updated dependencies [9eeb796]
  - @pikku/core@0.12.181
  - @pikku/kysely@0.13.59

## 0.12.44

### Patch Changes

- 81b4e3a: Node.js 26 is now the minimum. Node 24 and older are no longer supported. Projects and addons that `pikku` creates depend on `@types/node` 26.
- Updated dependencies [7e59d26]
- Updated dependencies [f94d02a]
- Updated dependencies [1ecc75b]
- Updated dependencies [382dc58]
- Updated dependencies [7762181]
- Updated dependencies [3d3decf]
- Updated dependencies [38efe5f]
- Updated dependencies [1106fa4]
- Updated dependencies [43af444]
- Updated dependencies [bd69e42]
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
  - @pikku/kysely@0.13.55
  - @pikku/modelcontextprotocol@0.12.22

## 0.12.43

### Patch Changes

- c8ecdff: A workflow orchestrator job whose pass settled the run as failed is now discarded instead of rethrown, so queue backends no longer redeliver it. The redelivery only saw a settled run and did nothing, while the failure stays on the run and in the log. A run that is still unsettled, or unwinding, keeps its retry. A skipped job for a settled run that did not complete or get cancelled now logs a warning.

  `@pikku/cloudflare` (the native `queue()` handler) and `@pikku/azure-functions` now acknowledge a discarded job instead of failing the batch or the invocation, so the rest of a Cloudflare batch still runs. The "workflows that need a session require a sessionStore" error and its decision doc name the real stores (`@pikku/kysely`, `@pikku/redis`, `@pikku/mongodb`; `InMemorySessionStore` from `@pikku/core/services` for local use) instead of `@pikku/better-auth`.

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
- Updated dependencies [2d70b8d]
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
- Updated dependencies [dc5b22f]
- Updated dependencies [25b3d31]
- Updated dependencies [9628e5c]
- Updated dependencies [420d61b]
- Updated dependencies [39db7ce]
- Updated dependencies [f6a3586]
- Updated dependencies [8a9046a]
- Updated dependencies [ad6757c]
- Updated dependencies [3ab0235]
- Updated dependencies [207562b]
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
  - @pikku/kysely@0.13.53

## 0.12.42

### Patch Changes

- a87007f: `pikku validate` fails on `setTimeout`, `setInterval` and `node:timers` / `timers/promises` imports in app source (PKU731, error by default; `lint.timers` can be `warn` or `off`), because a serverless function stops after the event that woke it; a timer inside a function declared `deploy: 'server'` is not reported. `pikku deploy plan` and `apply` warn when a project deploying to a serverless target without a long-running trigger worker wires a `wireTriggerSource` that has consumers, since the source never starts. The deploy docs and the trigger, deploy and build skills now say which wiring serverless targets can run.

## 0.12.41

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
  - @pikku/kysely@0.13.52
  - @pikku/modelcontextprotocol@0.12.21

## 0.12.40

### Patch Changes

- cac979e: Reject untranslated workflow syntax during compilation. Preserve pinned workflow step versions across deployments and allow suspended runs to resume after restoring a missing function. Explain when a scenario step is passed to `scenario.do`.
- fddca48: Keep queued workflows resumable through dispatch failures, preserve successful results when a wake fails, and wait for outstanding retries. Cancelled runs skip queued forward work. Compiled workflows honor `compensate: false`, distinguish literal and generated step names, and reject approvals received at or after their deadline. Step errors retain their name, message, code and status on replay.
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
  - @pikku/kysely@0.13.51

## 0.12.39

### Patch Changes

- 4359160: feat(workflow): a run can be started under a caller-chosen id, and starting the same id again returns that run instead of creating a second one
- Updated dependencies [5e7a281]
- Updated dependencies [ea76001]
- Updated dependencies [225d384]
- Updated dependencies [866800f]
- Updated dependencies [0b7fd41]
- Updated dependencies [984aa01]
- Updated dependencies [e1951a8]
- Updated dependencies [c341865]
- Updated dependencies [5ae7449]
- Updated dependencies [17f44bb]
- Updated dependencies [3e60d3d]
- Updated dependencies [3b0bef4]
- Updated dependencies [8100875]
- Updated dependencies [ce936a4]
- Updated dependencies [dbfc0f8]
- Updated dependencies [5614852]
- Updated dependencies [968ded4]
- Updated dependencies [3ec904b]
- Updated dependencies [59ccda3]
- Updated dependencies [394ef48]
- Updated dependencies [5988f1a]
- Updated dependencies [40dff36]
- Updated dependencies [cc87e19]
- Updated dependencies [4359160]
- Updated dependencies [dfe6dc6]
- Updated dependencies [7e232c1]
- Updated dependencies [0c92dea]
  - @pikku/core@0.12.168
  - @pikku/kysely@0.13.50

## 0.12.38

### Patch Changes

- aaa22ea: Adds a typed cache. `defineCache({ prefix, schema, ttl })` from `@pikku/core/cache` is a declaration the inspector checks at build time; `pikku` generates a `TypedCacheService` from every declaration, so `cache.get('prefix', key)`, `cache.set('prefix', key, value)` and `cache.del('prefix', key)` are typed and use the declared ttl. There is no in-process fallback: `createSingletonServices` constructs the typed service over a backend. A `CacheService` ttl is whole seconds with a 60 second minimum on every backend; a shorter one is refused, never rounded up. `InMemoryCacheService` and `KyselyCacheService` (each taking a `maxEntries` option, which `pikku dev` fills from `config.cache.maxEntries`), `RedisCacheService` and `CloudflareKVCacheService` back it; the Kysely one sweeps expired rows every minute. `pikku dev` uses the Kysely cache when the project has a database and an in-memory one otherwise, and a Cloudflare unit that destructures `cache` gets a KV-backed one.
- 82b3c3e: `@pikku/core/mesh` has a new `MeshDeploymentService` base class, which signs a call and reads the reply so a deployment service only implements `send`. All the built-in services use it, so they now fail the same way: the error carries the status and body of a refused call, and a reply that is not JSON throws (Lambda used to return it as a string). `buildMeshHeaders` signs only with the `jwt` and `secrets` it is passed.
- 31f0f30: A remote `rpc.invoke` of a function that returns nothing now resolves to `undefined`. The response has no body, which the deployment services rejected as a failed call (or, on Lambda, returned as an empty string).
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
  - @pikku/kysely@0.13.49
  - @pikku/modelcontextprotocol@0.12.20

## 0.12.37

### Patch Changes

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
  - @pikku/kysely@0.13.48

## 0.12.36

### Patch Changes

- 32d3ae5: A host can supply platform services from one module exporting `createPlatformServices(env, services, { requiredServices })`: a deploy provider names it with `platformServicesModule(ctx)`, and whoever starts `pikku dev` or `pikku serve` passes it with `--platform-services <module>`. On Cloudflare Workers, Cloudflare containers and the server entry, platform services are now built before `createConfig`, which receives the `variables` they provide. `pikkuPlatformServices` from `@pikku/core/lifecycle` types that module's function.
- Updated dependencies [6f7b3a1]
- Updated dependencies [34929df]
- Updated dependencies [d340ea3]
- Updated dependencies [32d3ae5]
- Updated dependencies [fdca6f2]
- Updated dependencies [aaad408]
  - @pikku/core@0.12.163

## 0.12.35

### Patch Changes

- 140d08a: Declared analytics events now ship inside the bundle. The bootstrap imports `analytics/pikku-analytics-meta.gen.ts`, which registers the declared names in runtime state; read them with `getDeclaredAnalyticsEvents()` from `@pikku/core/analytics` instead of `metaService.getAnalyticsMeta()`, which returned `{}` on a Cloudflare Worker or standalone binary and so dropped every event. `analytics/pikku-analytics-meta.gen.json` now holds names only; the declaration details moved to `pikku-analytics-meta-verbose.gen.json`. A Cloudflare worker or standalone build with an analytics sink and no declared event refuses to start (`assertAnalyticsSinksDeclared`).
- Updated dependencies [140d08a]
- Updated dependencies [a6a1b07]
  - @pikku/core@0.12.162

## 0.12.34

### Patch Changes

- 9a54796: The event hub is publish-only and owned by the runtime. `services.eventHub` publishes; `pikkuSubscribeFunc` returns the topic a client may follow; the runtime attaches sockets and streams to the hub it created. See docs/MIGRATION.md. Open SSE streams get a heartbeat, open subscriptions are re-checked by a sweeper, and `PgEventHubRelay` replaces `PgEventHubService`.
- Updated dependencies [7d93a3d]
- Updated dependencies [ab60937]
- Updated dependencies [04a22b1]
- Updated dependencies [353bc05]
- Updated dependencies [17d754e]
- Updated dependencies [9eb082a]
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
  - @pikku/kysely@0.13.46

## 0.12.33

### Patch Changes

- bcdb663: Fix SSE channels never receiving published events.

  `onChannelOpened`/`onChannelClosed` were called but not declared on `EventHubService`, so two signatures diverged: `onChannelOpened(channelHandler)` in core, `onChannelOpened(channelId, socket)` in the Bun and uWS hubs. An SSE stream on those runtimes registered under the wrong key and stayed open and silent. Both are now on the interface; Bun and uWS take the raw socket through `registerSocket(channelId, ws)` instead.

  `server.publish` (Bun) and `socket.publish` (uWS) only reach WebSockets, so both hubs now also keep a `LocalEventHubService` for non-socket channels and publish to both. `PgEventHubService` routed its lifecycle to the built-in hub while everything else went to the injected one; it now uses `delivery` throughout.

  Lambda and Cloudflare cannot hold a stream the publisher can reach, so a hub-subscribed SSE route belongs on a server target. Their hubs accept the channel and log a warning that published events will not reach it; the stream still works as a plain one the function writes to. Core warns when an SSE route has no hub configured.

  Adds `defineEventHubServiceTests` to `@pikku/core/testing`, a conformance suite covering delivery to a channel that is not the runtime's native socket, with `deliversToHandlers: false` for hubs that cannot.

  An SSE stream whose hub refuses the channel is now closed rather than left
  open: `onChannelOpened` runs before `close` is wrapped, so a rejection used to
  leave the client holding a stream no hub would ever publish to.

- Updated dependencies [bcdb663]
- Updated dependencies [7ff1d77]
- Updated dependencies [70e4eee]
- Updated dependencies [9bdfec9]
  - @pikku/core@0.12.155

## 0.12.32

### Patch Changes

- b91c219: `runRpc` on a Cloudflare MCP worker takes `traceparent` as its third argument, like every other worker entrypoint, and continues the caller's trace.
- 539c25d: Trace every wire

  Channels, agent tools and tool workflows, MCP, CLI, triggers, webhook sources, gateways and Cloudflare `runRpc` now carry `traceparent`. A wire with no trace becomes the root of one, and `scheduleRPC` and `webhookService.send` called from a function are stamped with its trace.

  Channel RPC frames take `traceparent` instead of `traceId`, and a responder ignores it unless `trustInboundTraceparent` is set. See `docs/MIGRATION.md`.

- a275026: A job signed by `SignedQueueService` now runs as its user on every queue adapter, where BullMQ, pg-boss and SQS dropped the claim and the Azure and Cloudflare consumers ignored it. Graph child runs and Cloudflare step workers keep the run's user. An unsigned or forged claim is still dropped.

  `SQSQueueService` from `@pikku/lambda` now sends the job's data as the body, so workers stop receiving the wrapper object. Generated remote job schemas keep `traceparent`, which they were stripping, and `pikkuUserId`. `defineQueueIdentityTransportTests` in `@pikku/core/testing` holds an adapter to all of this.

  Breaking: see `docs/MIGRATION.md`.

- 8bad71e: Keep one trace through jobs, scheduled tasks and workflow runs

  A function's `queueService.add` stamps the caller's `traceparent` on the job, and a workflow run stores its trace on `run.wire.traceparent`, so every step, retry, sleep, resume, child workflow and recovery stays on it. Every queue adapter carries `traceparent`, and queue and scheduler wires always have `wire.trace`.

  The `q-<id>` and `cron-<id>` trace ids are gone. `runQueueJob` no longer takes `traceId`, and remote job bodies take `traceparent`. Breaking: see docs/MIGRATION.md.

- a3a67f3: A serverless channel is now one trace: `ChannelStore` keeps the connection's `traceparent`, and every frame and the disconnect continue it. The Kysely `channels` table gains a `traceparent` column.

  Breaking: see `docs/MIGRATION.md`.

- ceedd4b: Trace with W3C `traceparent`, and remove `x-request-id`

  `wire.traceId` on an HTTP request is now 32 lowercase hex and `wire.trace` adds its span id, parent span and sampled flag. Mesh and remote addon calls send `traceparent`; `x-request-id` is no longer read or sent, `CF-Ray` no longer sets the trace, and `generateRequestId` is gone.

  Public HTTP ignores an inbound `traceparent` unless `trustInboundTraceparent` is set. `pikkuMeshAuthMiddleware` continues a caller's trace once its token has verified. Breaking: see docs/MIGRATION.md.

- Updated dependencies [5d48c4a]
- Updated dependencies [c8a477d]
- Updated dependencies [539c25d]
- Updated dependencies [593a855]
- Updated dependencies [63648ee]
- Updated dependencies [1b265fa]
- Updated dependencies [db5f42f]
- Updated dependencies [d5cc4f1]
- Updated dependencies [bf979a0]
- Updated dependencies [a275026]
- Updated dependencies [8bad71e]
- Updated dependencies [4cf8e97]
- Updated dependencies [63e12c4]
- Updated dependencies [bec7301]
- Updated dependencies [7ce879d]
- Updated dependencies [a3a67f3]
- Updated dependencies [54c11c3]
- Updated dependencies [ceedd4b]
- Updated dependencies [4263e9d]
  - @pikku/core@0.12.151
  - @pikku/kysely@0.13.41

## 0.12.31

### Patch Changes

- c2314ca: Separate the mesh from remote addons, make addon `expose` opt-in, and stop passing remote addon errors through.

  **Breaking — the mesh is renamed.** `PIKKU_REMOTE_SECRET` → `PIKKU_MESH_SECRET`, `POST /remote/rpc/:rpcName` → `POST /mesh/rpc/:rpcName`, `rpc.remote()` → `rpc.mesh()`, `pikkuRemoteAuthMiddleware` → `pikkuMeshAuthMiddleware`, `@pikku/core/remote` (`buildRemoteHeaders`) → `@pikku/core/mesh` (`buildMeshHeaders`), `pikku enable remote-rpc` / `scaffold.remoteRpc` → `pikku enable mesh-rpc` / `scaffold.meshRpc`, and the queue `pikku-remote-internal-rpc` → `pikku-mesh-rpc`. Mesh tokens now use audience `pikku-mesh` and HKDF info `pikku:mesh-session`, so every unit of a split deploy must be released together. `remote: true` on a function is unchanged.

  **Breaking — `wireAddon({ expose })` is opt-in.** Installing an addon no longer puts its `expose: true` functions on `POST /rpc`. `expose: true` on the wiring opens them, a list opens the named ones, and a list can no longer open a function the addon did not declare `expose: true` (PKU343). The "exposed function has no gate" warning moves from the addon's own build to the app that opts in. OpenAPI-generated addons now declare every operation `expose: true`, so their install-time lists keep working.

  **Breaking — `wireRemoteAddon` uses the host's public RPC route.** Calls go to `{serverUrl}/rpc/<fn>` with `{ rpcName, data }` and `x-pikku-remote-contract: 1`; a host answers such a call only for functions that are `expose: true` and `remote: true`. `wireRemoteAddon` gains `expose` (forwarded from `rpc.exposed`, after the caller's `addonMayReach` check), `timeoutMs` (default 30s) and a `headers` hook. `RemoteAddonRequestError` is removed: a registered `PikkuError` named by a 4xx is rebuilt with its status and message, any other 4xx becomes the standard error for its status without the body, and a 5xx, network failure or unreadable body becomes `RemoteAddonFailedError` (502) and is logged on the consumer. A timeout is `RemoteAddonTimeoutError` (504).

- Updated dependencies [c416188]
- Updated dependencies [3ff405b]
- Updated dependencies [c2314ca]
- Updated dependencies [bf1b54c]
- Updated dependencies [6fe33e9]
  - @pikku/core@0.12.146
  - @pikku/modelcontextprotocol@0.12.19
  - @pikku/kysely@0.13.40

## 0.12.30

### Patch Changes

- b831c5c: Move @cloudflare/vitest-pool-workers to 0.23. vitest stays on 4: the pool's latest release peers on vitest ^4.1.
- 674af8a: Bump every external dependency to its latest minor or patch release.
- 19895c4: Every publishable package now ships only what it needs,, as `@pikku/core` does:

  - A `files` allow-list: `dist` (and `@pikku/aws-services`' `scripts`), plus the `README.md`, `LICENSE` and `package.json` npm always includes. Tarballs no longer carry `knowledge/`, `run-tests.sh`, test fixtures, stray `src/` files, the CHANGELOG or `tsconfig.tsbuildinfo`.
  - `build` deletes `dist/` and `tsconfig.tsbuildinfo` first (`bun run clean`), so a local publish can no longer ship modules whose sources were deleted.
  - `./package.json` is exported, so `import pkg from '@pikku/<name>/package.json'` resolves under an `exports` map.

- Updated dependencies [3a9c9d8]
- Updated dependencies [dc952a8]
- Updated dependencies [7e44a0c]
- Updated dependencies [8ec91f0]
- Updated dependencies [ffbe1a2]
- Updated dependencies [9999ec1]
- Updated dependencies [228faad]
- Updated dependencies [84de1eb]
- Updated dependencies [e659614]
- Updated dependencies [6c79f8d]
- Updated dependencies [fa308d4]
- Updated dependencies [0a4676a]
- Updated dependencies [dfc5bb7]
- Updated dependencies [674af8a]
- Updated dependencies [135811c]
- Updated dependencies [2e05e48]
- Updated dependencies [19895c4]
- Updated dependencies [a88391a]
- Updated dependencies [3df9013]
  - @pikku/core@0.12.144
  - @pikku/kysely@0.13.39
  - @pikku/modelcontextprotocol@0.12.18

## 0.12.29

### Patch Changes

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

- Updated dependencies [6f11bb5]
- Updated dependencies [0c67e33]
- Updated dependencies [15c4968]
- Updated dependencies [d75a23d]
- Updated dependencies [9b12c8a]
  - @pikku/core@0.12.138
  - @pikku/kysely@0.13.35
  - @pikku/modelcontextprotocol@0.12.17

## 0.12.28

### Patch Changes

- a16b0ba: The workflow run lease takes the app's `leaseService` (`holdLease(leaseService, 'workflow-run:<id>', …)`) in place of `pg_advisory_lock` / `GET_LOCK`, for DSL and graph runs alike. A message for a run already being orchestrated elsewhere wakes the run again a second later instead of failing, so a long pass never spends the retry budget the queue keeps for real failures. An inline run whose lease was lost after its body finished keeps the outcome it wrote. `PgWorkflowQueueOptions` and `RunLockHoldTimeoutError` are removed. `WorkflowService.withRunLock` is renamed `withRunLease`, since what it holds runs out unless renewed; a custom workflow service overriding it renames the method.

  Pass the lease service to the workflow service — `new PgKyselyWorkflowService(db, { leaseService })` — register the same instance as the app's `leaseService`, and migrate `pikku_lease`.

  A step lease is renewed by the same loop as the run lease. A graph node whose worker died is dispatched again once its lease lapses, instead of leaving the run waiting on it. A replayed step on Kysely now sees its lease, as `getStepState` does. The in-memory store refuses a superseded worker's outcome, as the database stores do. The MySQL workflow service can now record a workflow version; it used `ON CONFLICT`, which MySQL does not have.

  `pikku db generate` now writes the `pikku_lease` table for any project that runs workflows, not only one that reaches `leaseService`, since every persistent workflow service holds its runs and steps there.

- a16b0ba: Persistent workflow services take a required `leaseService` (`WorkflowServiceOptions`) and lock runs and steps on it. The Postgres advisory and MySQL `GET_LOCK` step locks, and Redis's own `SET NX` run and step locks, are removed; `RedisWorkflowService` now takes `(connection, { leaseService, keyPrefix? })`.
- Updated dependencies [a16b0ba]
- Updated dependencies [21e9c3a]
- Updated dependencies [a16b0ba]
- Updated dependencies [a16b0ba]
  - @pikku/core@0.12.133
  - @pikku/kysely@0.13.33

## 0.12.27

### Patch Changes

- 7740547: Let the SQLite and D1 Kysely factories take extra plugins, and stop the fabric
  coercion check from missing a bool-only map.

  `createNodeSqliteKysely` and `createBunSqliteKysely` both accept a `plugins`
  array, which is how the generated `coercionMap` reaches a Kysely instance.
  `createSQLiteKysely` and `createD1Kysely` did not: they hard-coded their plugin
  array, so the one instance a deployed Cloudflare Worker builds had no way to
  apply the coercion the CLI generates. They now take an options object with
  `plugins`, layered ahead of `SerializePlugin`, which has to stay last, and
  `@pikku/kysely-sqlite` re-exports `createCoercionPlugin` and `CoercionMap` the
  way `@pikku/kysely-node-sqlite` already did, so a worker that only depends on
  the SQLite package can build the plugin.

  The fabric `coercion-map-not-wired` check tested the generated file for
  `"date" | "boolean" | "json"`, but the codegen emits `bool`, never `boolean`. A
  project whose only annotated columns were booleans passed the check with the map
  unwired — exactly the case that is invisible locally, since the dev driver
  returns `true` where a deployed stage returns `1`.

- Updated dependencies [1394385]
  - @pikku/core@0.12.124

## 0.12.26

### Patch Changes

- f4f0684: Split the web-standard half of `PikkuMCPServer` into `@pikku/modelcontextprotocol/fetch`

  `PikkuMCPServer` imports `node:http`, `node:stream` and `node:stream/promises` at
  module level for its HTTP listener and stdio entry points. `@pikku/cloudflare`'s
  MCP handler imported it from the package root, so workerd resolved those eagerly
  and every Worker with an MCP wiring died at publish with
  `Uncaught Error: No such module "node:http"`.

  The web-standard core is now `PikkuMCPFetchServer`, exported from the new
  `./fetch` entry, and `PikkuMCPServer` extends it with the node-only entry points.
  The Cloudflare handler imports the fetch entry. The root entry is unchanged for
  node consumers.

- Updated dependencies [f4f0684]
  - @pikku/modelcontextprotocol@0.12.15

## 0.12.25

### Patch Changes

- dae3315: `@pikku/cloudflare` installs the MCP package it imports.

  `mcp-handler.ts` imports `PikkuMCPServer` from `@pikku/modelcontextprotocol`, which the package declared as a peer dependency and nothing else. A peer is a requirement placed on the consumer, not an instruction to install anything here, so the workspace never linked it and the package's own build could not resolve the import — `TS2307` on a module that builds fine two packages over. The release stopped there and took every package queued behind it with it.

  The two sibling runtimes that also serve MCP, `node-http-server` and `bun-server`, each declare it twice: peer for the consumer, dev so the build has it. This matches them. Nothing about what a consumer must install changes.

- Updated dependencies [8a0ecb7]
  - @pikku/core@0.12.117

## 0.12.24

### Patch Changes

- 938f9ef: A channel worker that cannot boot now answers instead of throwing.

  The HTTP handler runs `runFetch` with `exposeErrors: true`, so a Worker that fails to start says what went wrong. The channel handler called `setupServices` and dispatched to the Durable Object with neither wrapped, and an uncaught throw in a Worker is a bodiless CF 1101 — no body, no tail, no telemetry, nothing in any log the person who has to fix it can reach. A stage whose WebSocket channels were dead looked exactly like a stage whose channels were not deployed.

  Both paths now log the failure and answer 503 with `stage` and a fixed `Channel unavailable`. `stage` separates the router's own boot from everything the hibernation class does, including its own separately-cached boot — a Durable Object binding whose class was never migrated in still resolves and then throws on dispatch, and that is a different fault with a different fix. The reason itself stays in the log: this route is unauthenticated, and a singleton boot failure is usually a service refusing to connect, an error whose message routinely carries the connection string that failed. A client mid-handshake reads the non-101 as a refusal, as it did before.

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

- Updated dependencies [87971bd]
- Updated dependencies [51bd35a]
- Updated dependencies [b312867]
- Updated dependencies [51bd35a]
  - @pikku/core@0.12.116
  - @pikku/modelcontextprotocol@0.12.14

## 0.12.23

### Patch Changes

- 4c7a1b5: Run the monorepo's own scripts through bun instead of yarn. What moves is the
  package manager each package's `prepublishOnly` and build scripts invoke, plus
  the two manifest fixes bun needs to resolve the tree: `uWebSockets.js` is
  declared with an explicit `github:` specifier, and `@pikku/uws-handler` marks
  its `uWebSockets.js` peer optional so a bun install of a consumer that brings
  its own uWS app does not try to fetch it from the registry.

  Three published behaviours change, all of them cases where an isolated
  `node_modules` or bun as the runtime had been papered over by yarn's hoisting:

  - `@pikku/migrator-sql` turns foreign keys on when it opens a sqlite database
    through bun. `node:sqlite` enforces them by default and `bun:sqlite` does not,
    which silently turned every `ON DELETE CASCADE` into a no-op under
    `bunx --bun pikku`.
  - `@pikku/cli` resolves a deploy provider against the project being deployed
    rather than against wherever the CLI itself is installed, which is what its
    own "is not installed" error asks the user to arrange.
  - `@pikku/cli` treats a specifier a runtime hands straight back — bun does this
    for the modules it implements itself — as not resolved from the project, so
    it falls back rather than loading the runtime's own copy.

- Updated dependencies [4c7a1b5]
  - @pikku/core@0.12.108
  - @pikku/kysely@0.13.25

## 0.12.22

### Patch Changes

- 3a83f85: Stop re-exporting package internals through entry points

  66 names reached consumers only because an `export *` in an entry point swept
  them up. Each one is referenced solely inside its own package, so the star is
  now an explicit named re-export listing what is genuinely public. The
  declarations themselves are untouched — this narrows the entry point, not the
  module.

- Updated dependencies [9687ad1]
- Updated dependencies [2d21628]
- Updated dependencies [985b87b]
- Updated dependencies [3a83f85]
  - @pikku/core@0.12.87
  - @pikku/kysely@0.13.19

## 0.12.21

### Patch Changes

- 266e3bc: One door per name: `@pikku/core/ecosystem/*` and the package root are gone

  `@pikku/core` published every module twice. `ecosystem/http` re-exported
  `./http`, `ecosystem/services` re-exported `./services`, and a name was
  reachable through either — so every addition had to be made in two places, and a
  consumer's import said nothing about what it actually used. The package root was
  the same problem at a larger scale: a single barrel of 206 names that no bundler
  could take apart, and the one specifier that revealed nothing at all.

  Both are deleted. Every name now lives on the subpath that owns it, and every
  import carries that subpath — `@pikku/core/http`, `@pikku/core/services`,
  `@pikku/core/errors`, `@pikku/core/types`.

  Deleting the facades meant the raw subpaths had to become a superset of them,
  which they were not: the facade tree had accumulated 25 names with no raw home
  and about 26 more filed under a different area than the module they came from.
  Those names moved to the area that owns them, and three areas were published as
  new entry points rather than left on a root that is going away — `./types` (the
  shared type surface, the largest single destination), `./state` and
  `./classification`.

  `./classification` is one door onto one subject: what a value is and how it must
  be handled. Its three halves would each have been an entry point — the brands
  and manifest types, the stored-form helpers (`hashToken`, `unsafeAsSealed` and
  friends), and `SecretValue` — split by whether a name happens to be a type or a
  value, which is the same defect as the facades. The duration and versioned-id
  helpers went to `./utils`, which already published, and `PikkuRequest` went to
  `./function`: it is the transport-agnostic request base, not an HTTP one — HTTP
  has `PikkuHTTPAbstractRequest`, and the only thing outside core that extends
  `PikkuRequest` is Azure's timer request.

  `./types` inherited the root barrel's habit before it inherited its contents, so
  the names with an owner elsewhere were moved off it. The middleware types and the
  five middleware factories — `pikkuMiddleware`, `pikkuMiddlewareFactory`,
  `pikkuChannelMiddleware`, `pikkuChannelMiddlewareFactory` and
  `pikkuAgentMiddleware`, runtime values on a types entry point — are now
  `@pikku/core/middleware`; the function meta types are `@pikku/core/function`;
  `SerializedError` is `@pikku/core/errors`; and the generic TypeScript helpers
  (`MakeRequired`, `PickRequired`, `PickOptional`, `RequireAtLeastOne`,
  `JSONPrimitive`, `JSONValue`) are `@pikku/core/utils`. What is left on `./types`
  is the vocabulary the wirings share, which no single module owns.

  `pikku` was itself a root barrel — `export * from '@pikku/core'` — and
  now exports only the services it bundles.

  One module survives at the old specifier, and only for the bootstrap:
  `packages/cli` is generated by the _published_ CLI pinned in its `build.sh`, and
  that CLI still writes a bare `@pikku/core` into the files it generates for the
  CLI itself. `bootstrap-compat/root.ts` carries the eight types it names, a test
  in core fails if that list grows, and it goes when the pin moves to a CLI
  released from this branch. The adapter names the pinned CLI reaches for —
  `pikkuState` and `CreateWireServices` — are rewritten to `@pikku/core/state` and
  `@pikku/core/types` by the same `build.sh` patch pass, so no second shim is
  needed for them.

  A guard test keeps the root shut: it parses imports and rejects a bare
  `@pikku/core` rather than grepping for it, because several tests hold a user's
  file as a template literal, where `import … from '@pikku/core'` is fixture text
  rather than an import this repo makes.

  An agent scaffold a project generated under an older CLI is refreshed rather
  than left to fail: `pikku all` already deleted one importing an entry point
  `@pikku/core` no longer publishes, and the `#pikku` hub joins that list.
  Without it a project that scaffolds the agent endpoint but
  declares no agents keeps the old file forever — the generator that would rewrite
  it only runs when agents exist, and the file being present is what stops it
  being regenerated as missing.

  `pikku new addon` also wrote a tsconfig `paths` map naming only the deleted hub.
  An addon's `imports` map points into `dist`, so `paths` is what resolves
  `#pikku/<leaf>` for the addon's own source build — it now names the two leaf
  patterns, in both the addon and its test harness.

- 786dae5: Bump every dependency whose latest release is a major across the monorepo, and
  port the code the majors broke: `cookie` 2's `parseCookie`/`stringifySetCookie`
  API in `@pikku/core` and the three runtime HTTP adapters, and assistant-ui 0.15's
  store client in `@pikku/assistant-ui`.
- 6eef0a0: Bump every dependency to its latest compatible minor/patch across the monorepo.
- Updated dependencies [7722ceb]
- Updated dependencies [375c1ff]
- Updated dependencies [02a70cd]
- Updated dependencies [aeef159]
- Updated dependencies [a281de6]
- Updated dependencies [266e3bc]
- Updated dependencies [02a70cd]
- Updated dependencies [786dae5]
- Updated dependencies [6eef0a0]
- Updated dependencies [3561d67]
- Updated dependencies [a91c433]
- Updated dependencies [02a70cd]
- Updated dependencies [9537f74]
- Updated dependencies [2b57ca8]
- Updated dependencies [266e3bc]
- Updated dependencies [9fce0f1]
- Updated dependencies [83683a0]
- Updated dependencies [456c88b]
- Updated dependencies [456c88b]
- Updated dependencies [c127273]
  - @pikku/core@0.12.85
  - @pikku/kysely@0.13.17

## 0.12.20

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

- Updated dependencies [7406bfe]
- Updated dependencies [6794681]
- Updated dependencies [a7fcd2e]
  - @pikku/core@0.12.84
  - @pikku/kysely@0.13.16

## 0.12.19

### Patch Changes

- 6a307f0: Fix four latent correctness bugs in the function, RPC and error runtimes, and
  remove dead code from the workflow service surface.

  `WorkflowService.getNodesWithoutSteps` is gone. It was declared on the abstract
  service and implemented by all five storage backends, and nothing ever called
  it — hence the non-core packages in this changeset, which only lose that method.

  **An RPC could execute twice.** `RPCService.invoke`, its addon path, and
  `rpcWithWire` each wrapped the _execution_ of a resolved function in a `try`
  whose `catch` treated `RPCNotFoundError` as "not found locally" and re-dispatched
  the call through `deploymentService`. A nested `rpc.invoke` to a missing name,
  raised from inside an already-running function, therefore re-ran that function on
  a remote instance after its local side effects had already committed. Resolution
  is now separated from execution on all three paths, so only a genuinely
  unresolvable name reaches the fallback. What escapes to callers is unchanged.

  **`addonNamespace` leaked between sibling calls.** The function runner's
  middleware path restored `rpc`, `functionId`, `audit` and `addonNamespace` after
  an invocation; the non-middleware path restored the first three but not the
  fourth. A call into an addon function with no middleware left the addon's
  namespace on the wire, so subsequent sibling calls resolved the wrong
  per-instance singletons and `credentialOverrides`.

  **Errors registered on a subclass never resolved.** `misc.errors` was typed
  `Map<PikkuError, ErrorDetails>` — instances — while `addError` stores
  constructors, a mismatch hidden by its `error: any` parameter. The instance
  lookup in `getErrorResponse` was consequently dead, and lookup fell through to a
  scan comparing `constructor.name`, so a subclass of a registered error got no
  status mapping at all. The map is now typed `Map<PikkuErrorConstructor, …>` and
  lookup walks the prototype chain first. Name matching is retained, deliberately,
  as the fallback that keeps error mapping working when two copies of
  `@pikku/core` are installed.

  **`createWeakUID` collided across instances.** The prefix was
  `Date.now().toString(36)` evaluated at module load, so any two instances loading
  the module in the same millisecond emitted identical `channelId` and `requestId`
  sequences — reproducibly, not just in principle. It is now seeded lazily from
  `crypto.randomUUID()`.

  Also: `pikkuState` keys its global map with `Symbol.for` rather than `Symbol`, so
  two copies of the package share registrations instead of silently getting
  disjoint state; and the local channel upgrade path no longer keys its middleware
  cache on the raw request path, which grew the cache without bound while the
  cached value never varied by path.

- afef587: Close eleven security weaknesses found in a review of `@pikku/core`. Most are
  breaking, and two invalidate data or credentials already in the wild — read the
  migration notes before upgrading.

  **Breaking: AI agent thread ownership now fails closed.** Reading, listing,
  resuming or approving an existing thread or run requires a resolved session
  principal (`userId`, or `orgId` for `sessionScope: 'org'`), regardless of the
  agent's `auth` setting. Previously a request without a session had no ownership
  model at all: the caller-supplied `resourceId` was accepted as the ownership
  key, so any caller could read or resume another party's thread by naming its
  `resourceId`. Worse, `threadOwnerConstraint` returned `undefined` for a
  sessionless caller, and `undefined` means _no filter_ rather than _no rows_ —
  so `getAgentThreads` returned every thread in the deployment. It now returns
  `string[]`, empty for a sessionless caller, which every storage backend already
  treats as matching nothing. Sessionless agents still run one-shot conversations,
  each with a fresh unguessable owner; what they lose is cross-request continuity.
  Wire a session to restore it.

  **Breaking: stored secrets and credentials must be re-entered.** `deriveKey` ran
  a single unsalted round of SHA-256 over the passphrase and used the digest
  directly as the AES-GCM key — roughly one hash per brute-force guess, with one
  rainbow table working against every deployment. It is now PBKDF2-HMAC-SHA256 at
  600,000 iterations over a random salt. There is no compatibility path: every
  value held by the kysely, mongodb and redis secret services and the kysely
  credential service becomes undecryptable. They fail loud, naming the key and
  `key_version`, so the app hard-fails on first secret read until each is re-set.

  The KEK salt is scoped to the key version and stored alongside it, rather than
  per secret, so a bulk read costs one derivation instead of N — `getSecrets` over
  50 secrets went from ~2.3s to ~48ms, and rotation from ~4.6s to ~94ms. This adds
  a salt table (kysely), hash field (redis) or collection (mongodb), created
  automatically on first use.

  **Breaking: `PIKKU_REMOTE_SECRET` must be at least 32 characters.** The
  remote-RPC session envelope moved from PBKDF2 to HKDF, which expands
  high-entropy key material rather than stretching a low-entropy passphrase. That
  took a remote hop from ~269ms to ~0.4ms — PBKDF2 was running twice per request —
  but HKDF supplies no brute-force resistance, so the secret must carry the
  entropy itself. A shorter secret now throws `WeakKeyMaterialError` at both ends.
  Generate one with `openssl rand -base64 32` and roll it out to every service in
  the mesh together: existing bearer tokens are format-incompatible, so a partial
  rollout produces 401s until every instance is updated. The Cloudflare, Lambda
  and Azure deployment services each hand-rolled a copy of `buildRemoteHeaders`
  and now call the shared one, which is what keeps the two sides in step.

  **Breaking: previously signed content URLs stop verifying.** `LocalContent`
  signed only `{signedAt, expiresAt, notBefore}`, so a signature proved when a URL
  was issued but never what it was issued for — any valid token was a skeleton
  key, and swapping the pathname from a public thumbnail to a private document
  still verified. The signature now binds the request path. Separately, the
  verifier returned "valid" when no JWT service was wired, which is how
  `pikku serve` ran: a forged `?signedAt=0&expiresAt=99999999999999` was accepted.
  It now rejects with 403, `LocalContent` requires a `JWTService`, and
  `pikku serve`/`pikku dev` mint an ephemeral per-process signing key so local
  development works without shipping a fail-open path. In-flight signed URLs must
  be re-issued.

  **Request body size limits now apply to every adapter.** The `maxBodySize` cap
  existed only in `PikkuFetchHTTPRequest`. The real hole was uWebSockets, which
  drove `res.onData` itself and concatenated every chunk with no bound and nothing
  downstream able to intervene; it now drops chunks past the limit and replies 413
  before routing. Fastify delegates to its native `bodyLimit` (set only when
  `maxBodySize` is configured, so fastify's stricter 1 MB default is never
  loosened), and `PikkuExpressServer` feeds the limit into its body parsers. Two
  paths can only reject rather than prevent, and are documented as such:
  `express-middleware` mounted on your own app receives an already-parsed body, so
  that deployment must bound its own parser; Next server actions bottom out at
  `experimental.serverActions.bodySizeLimit`.

  **Breaking: the console addon's privileged functions are gated by default.**
  `wireAddon` gains a `scopes` option that applies to every function in the
  addon's namespace, and the console scaffold now generates
  `wireAddon({ name: 'console', package: '@pikku/addon-console', scopes: ['admin'] })`.
  Previously the console's entire privileged surface — around 54 functions
  including `credentialGet`, which returns a resolved OAuth token for an arbitrary
  `userId`, `updateFunctionBody`, and `installAddon`, which shells out to a
  package install — was protected only by an optional host-registered
  `addGlobalPermission`. `resolveGlobalPermissions` returns `[]` when none is
  registered and permission checking then no-ops, so an app that never registered
  one served those functions to anyone, and with the template's default
  `scaffold.rpc: "no-auth"` that meant unauthenticated. All of them now return 403
  `MissingScopeError` without an `admin`, `admin:*` or `*` scope. **Regenerating
  is required** — an app holding an old `console.gen.ts` stays open.
  `installAddon` and `installOpenapiAddon` additionally declare their own
  `auth: true, scopes: ['admin']`, and `getAgentThreads` now scopes its listing to
  the session's own threads unless the caller holds admin.

  Addon scopes are enforced in `runPikkuFunc` rather than at the RPC boundary,
  because a wiring can reference an addon function directly — the inspector
  records the addon's `packageName` on HTTP, channel, schedule, queue, CLI,
  trigger, gateway and MCP wirings — and those paths never call `resolveNamespace`.
  Enforcing at the RPC seam would have covered only the `namespace:function` form
  while reading as complete.

  **Breaking: `wireAddon`'s `auth` and `tags` now apply on direct wirings too.**
  Both were read only by `resolveAddonFunction`, so they had exactly the hole
  scopes had: `wireAddon({ name: 'console', package: '@pikku/addon-console', auth:
true, tags: ['admin'] })` gated `rpc('console:credentialGet')` and gated nothing
  at all on an HTTP route wired straight to `credentialGet`. A consumer who
  reached for the documented way to lock an addon down got a control that was
  silently inert on every wiring except one. Both now resolve in `runPikkuFunc`.
  `auth` merges as an OR — `auth: false` from an addon is ignored on a direct
  wiring, because an addon may require a session the wiring did not but must never
  waive one it did. Addon tags resolve to concrete middleware against the **root**
  tag groups before the call rather than being folded into the function's
  inherited middleware: `addTagMiddleware('admin', …)` is written by the consuming
  app and registers under the root package, whereas `combineMiddleware` would look
  the tag up under the addon's own `packageName`, where it does not exist.

  One consequence worth naming: an addon that wires `auth: true` and also runs its
  own sessionless internal work — a scheduled task or queue worker inside the
  addon calling a sibling function — is now gated where it previously was not,
  because a bare `rpc('fn')` from inside the addon reaches `runPikkuFunc` with the
  addon's `packageName` like any other call. This reverses a decision that
  deliberately scoped the gate to the namespaced boundary; that reasoning held
  only while the boundary was real, and a direct wiring can enter an addon without
  crossing it, so "already inside" is not something the runtime can infer. Such an
  addon should carry authorization on the function via
  `pikkuFunc({ permissions })`, which has always been enforced on every path. A
  follow-up will add execution provenance so an intra-addon call can be
  distinguished from an external one and skip the addon-level check; that needs a
  marker no caller outside the process can set, which is its own design problem
  and does not belong in a security fix.

  **Codegen now warns when an exposed function has no gate (PKU574).** The
  generated `POST /rpc/:rpcName` dispatcher forwards to `rpc.exposed`, which
  refuses anything without `expose: true` — but nothing checked whether the
  target was gated, because a dispatcher cannot know what it dispatches to. The
  console shipped ~54 privileged functions through that gap and the toolchain was
  silent. The inspector now reports every function that is exposed, sessionless,
  and carries no `auth`, `scopes` or `permissions` of its own and none from a
  governing `wireAddon`. It is a `warn`, not a critical: `expose: true` on an
  ungated sessionless function is correct for a genuinely public endpoint, so it
  blocks a build only under `--fail-on-warn`.

  Two pieces of metadata were missing for this to be answerable statically, and
  both are now recorded. A `pikkuSessionlessFunc`'s own `auth: true` was read at
  runtime but never written to function meta, so a self-gated function was
  indistinguishable from an ungated one — `sessionless` carries the baseline, and
  `auth` now carries the tightening. And `wireAddon`'s `scopes`, `auth` and `tags`
  were not parsed at all: the inspector recorded the addon's `rpcEndpoint` and its
  secret, variable and credential overrides, and dropped every one of its gates.
  An addon whose gates are not statically knowable is treated as gated, because a
  false positive on a correctly-secured addon costs more than the one case it
  would catch.

  **Breaking: an application's global permissions now apply inside addons.**
  `resolveGlobalPermissions` read only the bucket matching the function's own
  package, but the generated `addGlobalPermission` wrapper takes no package
  argument and always registers under the root. An app-wide rule like "every
  request needs a signed-in user" therefore stopped at the addon boundary, and the
  bucket an addon's functions did read was one no host could write to — which is
  why the console addon's recommended `addGlobalPermission([isAdmin],
'@pikku/addon-console')` was never a gate anybody could actually install. A
  function now resolves the root bucket and its own package's, root first.
  Unioning is safe in a way nothing else here would be: globals AND, so adding the
  root ones can only tighten. Package buckets stay one-way — a package's globals
  never reach root functions, or an installed addon could gate the whole
  application. Apps with both a root global and addon-provided functions will see
  those functions gated where they previously were not.

  **Codegen now records whether each HTTP route requires a session, and warns
  about inert addon tags (PKU575).** Four separate things can demand a session —
  the function's `sessionless`, its own `auth`, the route's (or its group's)
  `auth`, and the addon it belongs to — and answering "which routes are open?"
  meant joining all four by hand and knowing which wins. Each route's meta now
  carries the resolved `requiresSession` alongside the route's own `auth`. Scopes
  count as requiring one, since they are matched against the session's and fail
  closed. Anything not statically knowable resolves to `true`, matching PKU574:
  a route that looks stricter than it is costs less than one that looks open and
  isn't. Separately, `wireAddon({ tags: ['admin'] })` reads like a gate and is
  applied like one right up until no `addTagMiddleware('admin', …)` exists, at
  which point it resolves to an empty list and gates nothing; that now warns.
  Only addon tags are reported — a tag on a function is as likely to be
  organizational, and warning about those would bury the case that matters.

  **Object-shorthand permissions were missing from meta.** The inspector visited
  `ts.PropertyAssignment` but not `ts.ShorthandPropertyAssignment`, so
  `permissions: { canAdminOrg }` — enforced identically to the longhand form at
  runtime, since `verifyPermissions` has a non-array branch — was recorded as _no
  permissions at all_. That is the most dangerous direction for meta to be wrong
  in: an audit reading it sees an open door where one is shut. It cost this review
  a false IDOR report across ~35 billing and org functions before the source
  contradicted the metadata.

  **Functions that authorize in their own body can say so.** A webhook receiver
  verifying a signature, or a handler redeeming a signed invite, is genuinely
  closed while carrying no session, scope or permission — indistinguishable in
  meta from one nobody remembered to gate, and so warned about forever by PKU574.
  `selfAuthenticated: true` on the function config records the claim and silences
  the warning for that function. It is declarative only: nothing at runtime reads
  it and it grants nothing. Detection was rejected deliberately — inferring it
  from the body means a function that _looks_ like it checks something silences
  the warning while checking nothing, and a warning that is usually wrong stops
  being read.

  **Breaking: `scaffold.<feature>` is now `boolean | { auth?, path? }`, and `true`
  means authenticated.** The old `'auth' | 'no-auth' | false` read like a
  starter-file preference while being a live authorization decision, set three
  directories from the functions it governed — the shape the console incident
  took. A surface now becomes public only by writing `{ auth: false }`, so
  omitting a field can never open anything: the failure mode of a forgotten flag
  is a locked door. `{ path }` additionally overrides where the file is
  generated, which previously could only be set for all features at once via
  `pikkuDir`.

  The legacy strings are **refused, not coerced**. `resolveScaffoldFeature` throws
  naming the key and its replacement (`"rpc": "no-auth"` → `"rpc": { "auth":
false }`), and it does so at config load, not downstream. An earlier design used
  a bare `string` for the output path, under which `"no-auth"` would have parsed
  as a file named `no-auth` and every unmigrated config would have silently
  produced nonsense; the object form makes any string invalid, so the failure is
  loud.

  The collapse is deliberately not uniform in effect. For `rpc` the flag was a
  blanket "no anonymous RPC in this app" set on a dispatcher that cannot know what
  it dispatches to; for `userAdmin` it was redundant, since the generated
  functions are already `pikkuFunc` with `scopes: ['admin:users:list']`. But for
  `agent`, `workflow`, `events` and `scenarios` it is the only gate — those
  generate real endpoints the app never authors — so `true` keeps them
  authenticated rather than opening them as a side effect of a config cleanup.
  `webhook` and `remoteRpc` have no auth dimension at all (`serialize-remote-rpc.ts`
  hardcodes `auth: false`), so an `{ auth }` on them is ignored. The three
  configs in this repo are migrated preserving their current behaviour exactly.

  **Queue job identities are signed.** A job carried the producer's `pikkuUserId`
  as a plain string and the worker resolved a session from it with no
  verification, so write access to the queue backend was act-as-any-user. The
  identity is now `pq1.<claim>.<hmac>`, HMAC-SHA256 over the claim and the
  canonicalized job payload, keyed by HKDF expansion of a new
  `PIKKU_QUEUE_IDENTITY_SECRET`. Producers opt in by wrapping their queue service
  with `SignedQueueService`. This fails safe rather than closed: with no secret
  configured the identity is dropped and jobs still process, warning once per
  process, so no existing deployment breaks on upgrade — it simply loses queue
  identity until the secret is set. The payload rather than the job id is bound
  because SQS, Cloudflare Queues, Azure and the in-memory service all mint ids
  after `add` returns.

  **Workflow inline state is read from the run record.** `isInline` consulted a
  process-local `Map`, while `WorkflowRun.inline` is durable. Any instance that
  did not start a run disagreed with the record, so one instance could dispatch a
  queued job for a workflow another was already executing in-process. It is now
  async and resolves through the durable identity, cached only when a context
  already exists so a passive reader allocates nothing. The same `Map` also leaked:
  `nextStepKey` fabricated replay state on every step, and `releaseContext`
  refused to free anything carrying it, so runs whose steps executed outside a
  `beginReplay` bracket — the step-worker queue path — stranded their context and
  step state for the process lifetime. Contexts are now released by an explicit
  execution counter. Step ordinals reset per execution rather than accumulating
  across step-worker invocations in one process, which makes step naming
  independent of how work was distributed.

  **Secret reads fail loud in every store.** `MongoDBSecretService.getSecrets`
  skipped rows that failed to decrypt, and the redis equivalent dropped every
  rejection via `Promise.allSettled`, including the "No KEK available for
  key_version N" configuration error. Both now throw, naming the key and its key
  version, matching the kysely behaviour. This matters most alongside the KEK
  change above: without it, an upgrade surfaces as a partial secrets map and an
  opaque downstream failure instead of an error naming the secret to re-enter.

  **A second middleware registration for a pattern no longer erases the first.**
  `addHTTPMiddleware`, `addTagMiddleware` and `addChannelMiddleware` groups are
  keyed by pattern or tag and held one source file each, so a second file's call
  overwrote the first's. Codegen emits its imports from what is stored, so the
  losing file was never imported and its middleware never registered — the
  runtime composes repeated registrations for a pattern happily, and only codegen
  dropped one. Adding an unrelated `addHTTPMiddleware('*', …)` to an app was
  enough to silently unregister the generated better-auth session bridge, which
  fails open and gives no sign until a request arrives without a session. A group
  now carries every registration made for it, and all of them are imported.

- Updated dependencies [6a307f0]
- Updated dependencies [afef587]
- Updated dependencies [8075f6a]
  - @pikku/core@0.12.74
  - @pikku/kysely@0.13.7

## 0.12.18

### Patch Changes

- ba6cc08: **Breaking:** the Cloudflare worker's dispatch routes now require `PIKKU_DISPATCH_SECRET`, and reject every request when it is unset.

  `POST /__pikku/queue-job` and `POST /__pikku/scheduler-job` are handled ahead of the `includesFetch` gate so a fabric Workers-for-Platforms dispatcher can deliver work to namespace scripts, which cannot bind as CF queue consumers. They had no authentication at all: anyone who could reach the worker URL could run any queue job in the deployment with an attacker-chosen payload, or trigger any scheduled task.

  Both routes now require the shared secret in the `x-pikku-dispatch` header, matching the header and env var `@pikku/node-http-server` already uses for the same contract, so one secret covers worker and container dispatch targets. The comparison is a double-HMAC through WebCrypto, which leaks neither the secret's bytes nor its length through timing. A wrong secret and an unconfigured worker both return the same bare 401.

  **Every deployment that uses these routes must set `PIKKU_DISPATCH_SECRET`** on the worker (`wrangler secret put PIKKU_DISPATCH_SECRET`) to the value its dispatcher sends. Without it the routes fail closed — queue and scheduler delivery stops — and the worker logs which variable to set. This is deliberate: falling back to unauthenticated execution is what the vulnerability was.

- Updated dependencies [c984df6]
- Updated dependencies [63ff32b]
- Updated dependencies [ba6cc08]
- Updated dependencies [d007191]
- Updated dependencies [a7b26c5]
- Updated dependencies [457cb25]
- Updated dependencies [f7567ad]
- Updated dependencies [ba6cc08]
- Updated dependencies [a2e21e5]
- Updated dependencies [457cb25]
- Updated dependencies [86a50b9]
- Updated dependencies [0e0f6eb]
  - @pikku/core@0.12.73

## 0.12.17

### Patch Changes

- c2d4f86: **Breaking:** the Cloudflare worker's dispatch routes now require `PIKKU_DISPATCH_SECRET`, and reject every request when it is unset.

  `POST /__pikku/queue-job` and `POST /__pikku/scheduler-job` are handled ahead of the `includesFetch` gate so a fabric Workers-for-Platforms dispatcher can deliver work to namespace scripts, which cannot bind as CF queue consumers. They had no authentication at all: anyone who could reach the worker URL could run any queue job in the deployment with an attacker-chosen payload, or trigger any scheduled task.

  Both routes now require the shared secret in the `x-pikku-dispatch` header, matching the header and env var `@pikku/node-http-server` already uses for the same contract, so one secret covers worker and container dispatch targets. The comparison is a double-HMAC through WebCrypto, which leaks neither the secret's bytes nor its length through timing. A wrong secret and an unconfigured worker both return the same bare 401.

  **Every deployment that uses these routes must set `PIKKU_DISPATCH_SECRET`** on the worker (`wrangler secret put PIKKU_DISPATCH_SECRET`) to the value its dispatcher sends. Without it the routes fail closed — queue and scheduler delivery stops — and the worker logs which variable to set. This is deliberate: falling back to unauthenticated execution is what the vulnerability was.

- Updated dependencies [384e484]
- Updated dependencies [b5a73fb]
- Updated dependencies [6be5ab0]
  - @pikku/core@0.12.72

## 0.12.16

### Patch Changes

- 8a2c993: Make the workflow service cheaper to run, and fix two ways it lost state.

  The SQL workflow tables had no indexes at all, so every step read, every
  history walk and every orchestrator tick was a sequential scan; five indexes
  now cover the columns the engine actually queries by. A replay used to ask for
  each step's row individually — O(N) reads per replay, O(N^2) over a run — and
  now takes one read of the run's steps and serves the walk from it. A step
  transition wrote the step row and its history row as two separate statements,
  so a crash between them left a step saying `succeeded` whose history still said
  `running`; both halves are now one transaction, and the history row is found by
  attempt number rather than by sorting on `created_at`, which two attempts can
  share. Resolving a dynamic workflow read and parsed every AI-generated workflow
  in the deployment to `.find()` one by name; it is a point lookup now.

  Waiting on a run no longer polls at a fixed interval. `pollIntervalMs` became a
  ceiling rather than a cadence: polling starts at 10ms and widens towards it, so
  a workflow that finishes in milliseconds is no longer held for a full second,
  and a long-running one is not read at full rate for its whole life.

  Two backend-specific defects: Redis kept a run's state as one JSON blob and
  read-modified-wrote it, so parallel branches setting different variables
  overwrote each other — state is a field per variable now, with the old blob
  still read underneath so runs in flight keep what they had. Mongo's
  `setStepScheduled` never wrote history, leaving a queued step reading as never
  dispatched.

  Also: dispatch no longer JSON round-trips every step payload before handing it
  to a queue that serialises it anyway — the in-process dev queue, which is the
  only one that was relying on it, does it itself now.

  Two more defects. A transition whose step had no live attempt wrote its status
  to the step row and silently nothing to history — the exact divergence the
  transaction exists to prevent — and now repairs the step and writes the
  missing row. And resolving a dynamic workflow was non-deterministic on all
  three backends: a name can hold several active versions, and none of them
  ordered the candidates, so which one ran could change between two calls
  reading identical data. The newest version wins, with the graph hash breaking
  a tie.

  The two attempt columns and the five indexes are declared in the workflow
  schema, so a fresh database gets them at boot. An existing one gets them from
  a migration — `pikku db generate` writes the declaration down — rather than
  from DDL issued at boot.

- a261006: **Breaking:** removed dynamic workflows — runtime-defined workflow graphs stored in the database and resolved by name instead of by codegen.

  The feature was already half-gone. Its authoring surface (`createAgentWorkflow`, `saveAgentWorkflow`, `listAgentWorkflows`, `executeAgentWorkflow`, and the AI-agent instruction builder) was deleted in April 2026 along with its entire e2e suite, and nothing has written a dynamic workflow since. What remained could not execute one either: `executeAgentWorkflow` gated on `pikkuState('workflows', 'meta')`, which only codegen ever populates, so a graph that existed solely in the database was never findable. The two backend families had also drifted onto different `source` sentinels (`'ai-agent'` vs `'dynamic-workflow'`), and the two Redis implementations disagreed on key escaping — so at least one of them matched nothing. Rather than keep shipping plumbing for a path no caller could complete, it is removed until it can be reintroduced deliberately.

  Removed:
  - `getAIGeneratedWorkflows` from `WorkflowService` and `WorkflowRunService`, and from every backend (in-memory, Redis, MongoDB, Kysely, and the Cloudflare Durable Object service and client — the last two were already a `return []` stub and a rejection).
  - The database-lookup fallbacks in `startWorkflow` and `runWorkflowJob` that resolved a workflow name against stored graphs when static meta had no match.
  - `'dynamic-workflow'` from the `WorkflowRuntimeMeta['source']` union.
  - `validateWorkflowWiring` and `computeEntryNodeIds` from `@pikku/core/workflow`. These validated AI-authored graphs and had no callers in core; the inspector keeps its own private entry-node computation for static graph wiring, which is unaffected.
  - The `workflow-created` AI stream event and its AG-UI `pikku:workflow-created` custom event. Its only emitter went with the April deletion, so it could never fire.
  - The console's `console:getAIWorkflows` RPC, the `useAIWorkflows` hook, the "Dynamic" workflow filter and badge, and the trigger-schema scraper that derived an input form from a stored graph's `$ref` bindings.

  Kept, because static graph workflows depend on them and this is not a change to versioning:
  - `upsertWorkflowVersion`, `getWorkflowVersion`, `updateWorkflowVersionStatus`, and the `workflowVersions` storage in every backend. These back version-mismatch replay: when a deployed graph's hash changes, in-flight runs continue against the exact graph they started on. No schema migration is needed — the table, its columns, and its `(workflowName, graphHash)` upsert key are unchanged.
  - `generateMermaidDiagram`, which renders any workflow graph and is not specific to dynamic ones.

  Static `pikkuWorkflowGraph` and DSL workflows are entirely unaffected: they resolve from codegen'd meta, which was always the only path that worked.

  To revive this post-MVP, the deleted authoring code is recoverable in full — its prompt engineering (a compact tool table upfront, full schemas with flattened dotted output paths returned only after a validation failure) is worth reading before rewriting:

  ```
  git show f52f3308b^:packages/core/src/wirings/ai-agent/agent-dynamic-workflow.ts
  git show f52f3308b^:packages/core/src/wirings/workflow/graph/graph-validation.ts
  git show f52f3308b --stat   # the April removal, incl. the three e2e feature files
  ```

  Note that reviving it needs more than restoring those files: the queued-step path (`executeWorkflowStep`), `onError` compensation, and sub-workflow resolution all read static meta only and would need a fallback for a graph that exists solely in the database.

- Updated dependencies [8a2c993]
- Updated dependencies [a261006]
- Updated dependencies [09973b9]
  - @pikku/core@0.12.71
  - @pikku/kysely@0.13.6

## 0.12.15

### Patch Changes

- 30e62ee: Add `workflow.approval(reason, { schema, expiry })` — a return-valued, expiring human-in-the-loop gate that stays closed until a decision is recorded (via `workflowService.approveStep` or `POST /workflow/:workflowName/approve/:runId`), unlike the one-shot `workflow.suspend()`.
- Updated dependencies [7ab5287]
- Updated dependencies [e86bc17]
- Updated dependencies [a9b96a0]
- Updated dependencies [3f7fc54]
- Updated dependencies [c478794]
- Updated dependencies [3f04ae4]
- Updated dependencies [90d9f04]
- Updated dependencies [cb079cc]
- Updated dependencies [cb079cc]
- Updated dependencies [0a7db82]
- Updated dependencies [981c4db]
- Updated dependencies [13474a6]
- Updated dependencies [5a2b0d5]
- Updated dependencies [13474a6]
- Updated dependencies [13474a6]
- Updated dependencies [ee040dc]
- Updated dependencies [cb079cc]
- Updated dependencies [13474a6]
- Updated dependencies [9f0d0eb]
- Updated dependencies [13474a6]
- Updated dependencies [70fa400]
- Updated dependencies [7b2ea23]
- Updated dependencies [1dc77d5]
- Updated dependencies [416606c]
- Updated dependencies [d2a6eea]
- Updated dependencies [30e62ee]
  - @pikku/core@0.12.64
  - @pikku/kysely@0.13.1

## 0.12.14

### Patch Changes

- daec082: Drop Node 22 support — the minimum supported runtime is now Node 24 (LTS).

  Node 22 deadlocks `pikku dev` at `loadUserBootstrap` (tsx `register()` + `require(esm)` cycle handling on node 22.12+), and Node 20 is already below our floor. The `engines.node` requirement is raised to `>=24` across all packages, matching `.nvmrc` and the CI test matrix. Closes #751.

- Updated dependencies [7b17b14]
- Updated dependencies [daec082]
- Updated dependencies [e0fd352]
  - @pikku/core@0.12.58

## 0.12.13

### Patch Changes

- Re-release of the changes that were accidentally published as `1.0.0` (a
  changesets peer-dependency auto-major triggered by `@pikku/kysely@0.13.0`).
  `1.0.0` was unpublished; this is the same content on the `0.12.x` line.

- 41ce2cb: Upgrade to TypeScript 6 and raise the minimum Node.js version to 22.

  All packages now build against `typescript@^6.0.3` and declare `engines.node >= 22`. Internal tooling (`ts-json-schema-generator`, `zod-to-ts`) was bumped to TypeScript 6-compatible releases.

- Updated dependencies [241e6cf]
- Updated dependencies [41ce2cb]
  - @pikku/kysely@0.13.0
  - @pikku/core@0.12.44

## 0.12.12

### Patch Changes

- eb0bddb: fix(cloudflare): register the global singleton-services slot in setupServices

  The serverless worker entry (`createCloudflareHandler` → `WorkerEntrypoint.fetch`)
  builds singleton services via `setupServices()`, but that function only cached
  them in a module-local — it never called `setSingletonServices()`. The core
  runners reached by `runFetch`/`runQueueJob`/`runScheduled` (`fetchData` et al.)
  resolve services via the global `getSingletonServices()`, NOT the returned value,
  so every function-bearing worker threw `Error: Singleton services not initialized`
  on the first request — surfacing as a bare Cloudflare 1101 (HTTP 500) on every
  `/api/*` route. `setupServices` now registers the global slot after creating the
  services, matching what the standalone/server-target generated entries already do.

## 0.12.11

### Patch Changes

- 92cd5b1: feat(workflow): workflow-owned step retries + stable invocationId

  The workflow — not the queue — now owns step retry policy, and each step
  invocation gets a stable idempotency key.
  - **Default `retries: 5` with exponential backoff.** A step with no `retries`
    previously inherited the queue's bare default (e.g. pg-boss `retry_limit 2`,
    no backoff) so retries fired instantly and couldn't outlast a transient
    outage. Retries now default to 5 with backoff, resolved at the workflow layer.
  - **`retries: 0` is honored.** Dispatch previously passed `undefined` options
    for `retries: 0`, letting the queue re-run a non-idempotent step up to its own
    default. The resolved policy now always sets `attempts` (`retries: 0` →
    `attempts: 1`), so the queue never second-guesses the workflow. The persisted
    step retries and the dispatched `attempts` are resolved together so
    "retries exhausted" and "no more redeliveries" are the same event.
  - **`workflowStep.invocationId`** — a deterministic, dependency-free
    `uuidv5(runId:stepName)` handed to every step. Unlike `stepId` (minted per
    attempt), it is identical across retries, so a step can dedupe on it
    (`ON CONFLICT (invocationId)`, Stripe idempotency keys, etc.).
  - **queue-bullmq**: `mapPikkuJobToBull` now maps `backoff` (previously dropped,
    so a step's backoff silently never applied on Redis), and `registerQueues`
    throws a clear error when no logger is available (matching queue-pg-boss).
  - **Dispatch failures are recoverable, not fatal.** A step is now marked
    `scheduled` only _after_ it is successfully handed to its transport (queue or
    scheduler) — a failed hand-off leaves it `pending` so a replay re-dispatches
    it, instead of stranding it in `scheduled` (replay would pause forever on a
    job that was never enqueued). A transport outage (e.g. pg-boss momentarily
    down) is surfaced as a new `WorkflowDispatchException`, which the orchestrator
    treats as transient: the run is left running and the orchestrator job is
    rethrown for redelivery (it replays idempotently from the snapshot) rather
    than the whole run being marked `failed`. The orchestrator job now also
    carries its own retry policy, so this holds even when the orchestrator queue
    is configured `retry_limit 0`. A genuine step error still fails the run.
  - **Same step name can be invoked multiple times in one run.** Step rows are now
    keyed per _invocation_: the Nth reach of a step name in a replay resolves to a
    physical key (`name` for the first, `name#N` for repeats), so a literal
    duplicate name no longer clobbers the earlier step's state. The first reach
    keeps the bare name, so existing rows, graph-node matching and `invocationId`s
    are unchanged. Ordinals are derived deterministically from DSL execution order
    and reset each replay.
  - **Step provenance (`fromStepName`) + graph cycles.** Every step now records
    the predecessor it was scheduled from (`fromStepName`; entry steps have none),
    persisted on the step row across all stores (in-memory, kysely, redis,
    mongodb, cloudflare DO) and carried in the queued payload. The DSL wire
    exposes the derived `fromInvocationId` (`uuidv5(runId:fromStepName)`) so
    consumers get the stable predecessor key without a second persisted id —
    `fromStepName` is the source of truth (it is replay-deterministic; `stepId`,
    minted per row, is not). This makes the walked path reconstructable even when
    a node is reached more than once: in `a → b → a → c` the second `a` is a
    distinct ordinal instance (`a#1`) whose `fromStepName` is `b`.
    The graph runner now supports **cycles**: a forward edge into an
    already-started node still collapses to a single run (joins/diamonds are
    unchanged), but a _back-edge_ — one whose target can reach its source — fires
    a fresh ordinal instance, so a node can loop back to itself. Termination is
    the graph's responsibility (branch routing must converge); the engine enforces
    no visit cap.

- Updated dependencies [92cd5b1]
  - @pikku/core@0.12.38
  - @pikku/kysely@0.12.17

## 0.12.10

### Patch Changes

- 34f254e: Bump the `kysely` dependency range to `^0.29.0` so it dedupes onto a single
  copy alongside Better Auth (which bundles kysely 0.29.x), avoiding two
  incompatible `Kysely` classes (the `#private` brand mismatch) when both pikku's
  adapters and Better Auth share a database connection.

  kysely 0.29 is ESM-only, which the unmaintained `kysely-plugin-serialize`
  (no `exports` map, CommonJS build) cannot import. Its `SerializePlugin` is now
  maintained directly in `@pikku/kysely` and re-exported, and the external
  dependency is dropped from `@pikku/kysely`, `@pikku/kysely-sqlite`, and
  `@pikku/cloudflare`.

- Updated dependencies [6565b97]
- Updated dependencies [34f254e]
  - @pikku/kysely@0.12.16

## 0.12.9

### Patch Changes

- 595e54a: fix(cloudflare): log channel connect faults instead of silently swallowing them
- Updated dependencies [cd101a5]
- Updated dependencies [ac16265]
- Updated dependencies [a05e864]
- Updated dependencies [20750fd]
  - @pikku/core@0.12.30

## 0.12.8

### Patch Changes

- 9060165: Workflow steps now support per-step `retries` and `retryDelay` configuration. Cloudflare deployments gain Workflow Durable Object bindings for graph-DSL workflows on Workers-for-Platforms, and the deploy bundle now boots cleanly on the Cloudflare Workers runtime.
- Updated dependencies [9060165]
- Updated dependencies [9060165]
- Updated dependencies [9060165]
  - @pikku/core@0.12.21

## 0.12.7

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

- Updated dependencies [18acebe]
- Updated dependencies [66d1b4f]
- Updated dependencies [3e35b99]
  - @pikku/core@0.12.20

## 0.12.0

## 0.12.6

### Patch Changes

- 311c0c4: Unify session persistence through SessionStore, remove session blob from ChannelStore
  - PikkuSessionService now persists sessions via SessionStore on set()/clear() instead of every function call
  - ChannelStore no longer stores session data — maps channelId to pikkuUserId only
  - ChannelStore API: setUserSession/getChannelAndSession replaced with setPikkuUserId/getChannel
  - Serverless channel runner resolves sessions from SessionStore using pikkuUserId from ChannelStore

- Updated dependencies [311c0c4]
  - @pikku/core@0.12.18
  - @pikku/kysely@0.12.10

## 0.12.5

### Patch Changes

- f90daa4: Replace workspace:_ protocol with explicit npm version ranges in all package.json files. Fixes broken publishes where workspace:_ was included literally in the npm registry.

## 0.12.4

### Patch Changes

- 624097e: Add deploy pipeline with provider-agnostic architecture
  - Add MetaService with explicit typed API, absorb WiringService reads
  - Add deployment service, traceId propagation, scoped logger
  - Rewrite analyzer: one function = one worker, gateways dispatch via RPC
  - Add Cloudflare deploy provider with plan/apply commands
  - Add per-unit filtered codegen for deploy pipeline
  - Skip missing metadata in wiring registration for deploy units
  - Fix schema coercion crash when schema has no properties
  - Fix E2E codegen: double-pass resolves cross-package Zod type imports

- Updated dependencies [9e8605f]
- Updated dependencies [624097e]
- Updated dependencies [7ab3243]
  - @pikku/core@0.12.15
  - @pikku/kysely@0.12.9

## 0.12.3

### Patch Changes

- a2ee6d0: Reject WebSocket connections on auth failure instead of always returning 101. Failed connections now close with code 1008 and return HTTP 403.
- Updated dependencies [e412b4d]
- Updated dependencies [53dc8c8]
- Updated dependencies [0a1cc51]
- Updated dependencies [0a1cc51]
- Updated dependencies [0a1cc51]
- Updated dependencies [0a1cc51]
- Updated dependencies [0a1cc51]
- Updated dependencies [0a1cc51]
- Updated dependencies [0a1cc51]
- Updated dependencies [0a1cc51]
- Updated dependencies [0a1cc51]
- Updated dependencies [8b9b2e9]
- Updated dependencies [8b9b2e9]
- Updated dependencies [b973d44]
- Updated dependencies [8b9b2e9]
- Updated dependencies [8b9b2e9]
  - @pikku/core@0.12.9

## 0.12.2

### Patch Changes

- 3e04565: chore: update dependencies to latest minor/patch versions
- Updated dependencies [cc4c9e9]
- Updated dependencies [3e04565]
  - @pikku/core@0.12.2

## 0.12.1

### Patch Changes

- e04531f: Code quality improvements: resolve oxlint warnings and apply autofixes across the codebase (unused bindings, unnecessary constructors, prefer `const` over `let`, etc.). No behaviour changes.
- Updated dependencies [62a8725]
- Updated dependencies [a3bdb0d]
- Updated dependencies [e0349ff]
- Updated dependencies [62a8725]
- Updated dependencies [e04531f]
- Updated dependencies [62a8725]
- Updated dependencies [a83efb8]
- Updated dependencies [8eed717]
- Updated dependencies [62a8725]
- Updated dependencies [62a8725]
- Updated dependencies [62a8725]
  - @pikku/core@0.12.1

### New Features

- `createWireServices` and `createConfig` are now optional

## 0.11.0

## 0.11.1

### Patch Changes

- 4b811db: chore: updating all dependencies
- 06e1a31: breaking: change session services to wire services
- Updated dependencies [4b811db]
- Updated dependencies [e12a00c]
- Updated dependencies [4579434]
- Updated dependencies [28aeb7f]
- Updated dependencies [ce902b1]
- Updated dependencies [06e1a31]
  - @pikku/core@0.11.1

### Minor Changes

- Workflow support

# @pikku/cloudflare

## 0.10.1

### Patch Changes

- 730adb6: Update runtime adapters for channel middleware support

  **Updates:**
  - Update Cloudflare hibernation WebSocket server for middleware changes
  - Update Fastify response convertor for improved channel handling
  - Update MCP server for channel middleware support
  - Update Next.js runtime adapter for channel improvements

- Updated dependencies [ea652dc]
- Updated dependencies [4349ec5]
- Updated dependencies [44d71a8]
  - @pikku/core@0.10.2

## 0.10.0

This release includes significant improvements across the framework including tree-shaking support, middleware/permission factories, enhanced CLI functionality, improved TypeScript type safety, and comprehensive test strategies.

For complete details, see https://pikku.dev/changelogs/0_10_0.md

## 0.9.3-next.0

### Patch Changes

- Updated dependencies
  - @pikku/core@0.9.12-next.0

## 0.9.2

### Patch Changes

- 906ab7e: feat: giving eventhub service a namespace to allow multiple ones
- a5905a9: chore: updating all dependencies
- Updated dependencies [1256238]
- Updated dependencies [6cf8efd]
- Updated dependencies [d3a9a09]
- Updated dependencies [840e078]
- Updated dependencies [667d23c]
- Updated dependencies [a5905a9]
  - @pikku/core@0.9.2

## 0.9.1

### Patch Changes

- fdb1593: core: bumping everything with a patch to sync up the major release inconsistencies in dependencies
- Updated dependencies [fdb1593]
  - @pikku/core@0.9.1

## 0.9.0

### Breaking Changes

- Normalized all transports to use "wirings" instead of events/routes/transports for consistency across the framework

## 0.8.0

- Updating to match remaining packages

## 0.7.0

- Updating to match remaining packages

## 0.6.7

### Patch Changes

- 60b2265: refactor: supporting request and response objects
- Updated dependencies [60b2265]
  - @pikku/core@0.6.22

## 0.6.6

### Patch Changes

- a234e33: fix: regressions in channels due to user session changes

## 0.6.5

### Patch Changes

- ebc04eb: refactor: move all global state into pikku state
- 8a14f3a: refactor: removing user session from channel object
- Updated dependencies [ebc04eb]
- Updated dependencies [8a14f3a]
- Updated dependencies [2c47386]
  - @pikku/core@0.6.17

## 0.6.4

### Patch Changes

- 1c7dfb6: fix: fixing some import issues
- Updated dependencies [1c7dfb6]
  - @pikku/core@0.6.15

## 0.6.3

### Patch Changes

- ee5c874: feat: moving towards using middleware for http and channels
- Updated dependencies [c1d8381]
- Updated dependencies [ee5c874]
  - @pikku/core@0.6.14

## 0.6.2

### Patch Changes

- 2bc64fd: feat: adding methods to fetch wrapper (and small fixes)
- Updated dependencies [a40a508]
  - @pikku/core@0.6.5

## 0.6.1

### Patch Changes

- 09fc52c: feat: adding cloudflare and lambda websockets
  breaking change: moved subscription from channel to services and renamed to event hub
- adecb52: feat: changes required to get cloudflare functions to work
- Updated dependencies [09fc52c]
- Updated dependencies [adecb52]
  - @pikku/core@0.6.3
