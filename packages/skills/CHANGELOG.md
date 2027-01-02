# @pikku/skills

## 0.12.101

### Patch Changes

- bb2c5d0: A host can inject a `messageDeliveryService`. What the app sends with `messaging`, directly or through a route, then goes to it in place of the provider, so a Studio can show the messages of an app that is being built. Sending with what `wireMessaging` returned instead of with the `messaging` service is reported as `PKU959`.

  `messaging.<name>` is now typed and wired in an app that has no graph or time series too: the pass that writes the types did not look for `wireMessaging`.

## 0.12.100

### Patch Changes

- a4496a7: Limit what an addon's function can run through the workflow that calls it. `workflow.do` and `workflow.waitFor` ran any function of the application. They now run the addon's own functions, those of the addons in its `uses`, and those named in the new `wireAddon({ functionGrants: ['chargeCustomer'] })`. Anything else throws `AddonStepNotGrantedError`.

  `flow:fanout` needs a grant for the function it runs for every item. Set `scaffold.flow` to `{ "functionGrants": ["chargeCustomer"] }` in `pikku.config.json`, or pass `functionGrants` where you wire the addon yourself. `pikku import-n8n` lists the grants an imported workflow needs.

- 97f3cd0: The folder a project keeps its references, plan and page compares in is now `assets/` (was `artifacts/`), and the `artifacts` specialist is now `assets`.
- c384782: Reject raw SQL assets in addons by default. Allow an explicit opt-in for database features outside defineTables and check each statement before export and distribution.
- cb7c9d7: Allow an addon to define a named primitive backed by its own registration service. The compiler discovers exported values and emits lazy imports. Hosts choose trusted provider namespaces per addon instance using wireAddon registrations.
- c384782: Check addon scope, declaration discovery, service construction, database scenarios and lint and format coverage during Pikku reviews.
- f578edf: Breaking change. Every session now requires a non-blank string `userId`, including service accounts. `orgId` remains optional. Update session mappers, middleware, stored sessions and fixtures. Anonymous callers can still use sessionless functions without a session.

## 0.12.99

### Patch Changes

- 7447dd8: Use Unicode letters to select the voice and check the scripts an agent can speak. Punctuation, numbers and symbols leave the fallback voice alone. Letters outside the old block ranges, including supplementary Han characters, now reach the configured voice.
- 7d8808a: An app may build its `messagingHost`, and add its messages to the host's: `messaging: { ...existingServices.messaging!, ...registry }`. Both were `PKU726`, so an app that set up messaging as documented could not be published. Starting such an app no longer warns that it discards what the host passed in.
- c10a8b2: Rate limits on Valkey run as one atomic function, and total the calls they refuse per route or tool and hour. Read the totals with `rateLimitService.refusals({ since })`. `RedisRateLimitService` also takes an ioredis `Cluster`, needs Valkey or Redis 7 with a login that may use `FUNCTION` and `FCALL`, and starts new windows once after the upgrade.

  Atomic functions can write before a refusal returns, expire a key with `store.expire` and read what is left with `store.remaining`. A loop that both checks and writes items no longer compiles, because a later item's refusal kept the earlier items' writes: check in one loop and write in a second.

- ec347c3: A mock frame can ask for answers made up from the output schema alone (`"samples": false`), so two running versions of an app show the same data.
- fb96fd7: Streamed agent reasoning reaches the client with its text; it arrived empty. A remote addon credential that is an object is refused instead of being sent as `[object Object]`. Binary data sent on an event stream is written as its text on every server. The Cloudflare workflow client rejects an unsupported call instead of throwing at once. The flow `groupBy` function accepts values such as `constructor` and tells objects apart. A missing schema validator is reported as an error with a stack. Every line of a text sent on an event stream stays in its one event on Express, Fastify and uws. Output read from a child process keeps letters that arrive in two pieces.
- 18d38f9: A message that did not reach a recipient keeps the reason, as a fixed code in `reason` and in its history, never the provider's own text. A provider that knows nothing was sent throws `MessageNotSentError`: the delivery is then `failed` and can be retried, also where the provider cannot deduplicate.
- b049039: **Breaking:** an email is rendered before it is sent. `messaging.email.send` takes a text or an HTML email; spread what your renderer returns into it: `send({ to, ...renderEmail({ name, data }) })`. Removed: `template` sends, `TemplateEmailService`, `TypedEmailService` and their types, the emails build of `pikku all` and its `.pikku/email` file, the emails watch and re-render of `pikku dev`, and `@pikku/react-email/dev`. The sign-in recipes of `@pikku/code-edit` and the CLI's email examples send plain text and need no emails package. A project that keeps a `packages/emails` builds it with its own script before `pikku all` and `pikku dev`. See "Emails are rendered before they are sent" in `docs/MIGRATION.md`.
- 216799c: An addon says where it has to run: `"addon": { "extension": "embedded" }` inside an app, sharing its database, or `"sealed"` on its own, never inside an app. Left out, whoever installs it decides. `"extension": true` is now `"embedded"`.

  `pikku all` also writes `sealed/` for every addon that is not embedded: all of its code in one file, and what it does and which servers it needs. A host can then run it without a network and without giving it the key. When that is not possible, `pikku-addon-sealed.gen.json` says why. That file is an ordinary request handler, `POST /rpc/<function>`, so the addon behaves as in an app. `content` keeps files at its host, and `rpc.agent.run` works for agents that name a `defineModel`: the host picks the model and pays.

## 0.12.98

### Patch Changes

- 3ae19c3: `pikku-build` now covers building only. Planning with knowledge notes, changeset plans and the changes queue lives in `pikku-knowledge`, `pikku-architect` and `pikku-changes`, and reporting a Pikku bug in `pikku-report`. The skills use `pikku check` as the one check, no longer ask for `pikku bootstrap`, and write every command as plain `pikku`.

## 0.12.97

### Patch Changes

- 3ba23a8: A temporal graph can take a node out of its history: `graph.<name>.anonymise(scope, node)` replaces its ID with a random one and keeps every record, and `graph.<name>.erase(scope, node)` deletes every record to or from it. A custom `TemporalGraphStore` must now implement `anonymise` and `erase`.

## 0.12.96

### Patch Changes

- bc6e2df: Compose addon systems with defineWorldSystems and validate their dependencies at wireWorld. validateWorld checks activation changes against the same graph.

## 0.12.95

### Patch Changes

- 22e2667: `pikku addons add` refuses an add-on when it, or a `@pikku/*` package it brings in, needs a newer Pikku package than the project has. It used to report success and leave an app that failed at its next start with a missing export. The add-on is taken out again, and the message names both versions and what to do first. An add-on made for an older Pikku gets a warning. An add-on that `package.json` already lists is now only wired: its version stays, and backing out no longer removes it.

  `pikku addons add <package> --name <name>` wires a published add-on under a name you choose, also a second time next to the first. Adding one that is already wired without `--name` now fails and says so, where it used to do nothing and exit 0.

- 9f8db8c: Declare a fixed group of systems with `defineWorld`. The inspector records direct systems and ordered world membership alongside addon primitives. Declaring a world never starts work.
- 97ca624: Declare typed addon primitives with `definePrimitive` from `@pikku/core/primitive`. The shared inspector reads static system bindings from installed addon metadata. `pikku all` records domain declarations and their mapped systems without starting agents or workflows.
- 27b14b2: Add `defineTimeSeries` and the injected `timeSeries` service: scoped readings of numbers and text with retry ids, range and aggregate queries, in-memory and Kysely (SQLite, PostgreSQL) providers, and support inside addons. `ColumnType` gains `double`.

  Named graphs now work inside addons too, and a `double` collection column reads as a number.

## 0.12.94

### Patch Changes

- 9f33cfd: An addon is a connection unless its `pikku.config.json` has `"addon": { "extension": true }`. An addon that ships tables, agents, workflows, harnesses or Studio screens without it fails `pikku all` with PKU923, which names what it found. The published addon meta carries the flag as `package.extension`, and `pikku new addon --ui` writes it.
- 7e59d26: The app's own global middleware gets the app's services when it wraps an addon's function, instead of the addon's scoped ones. Middleware that reads the app's variables or secrets no longer fails with `Access denied` on every addon call, and a session middleware registered with `addGlobalMiddleware` now authenticates there. The addon's function and its own middleware stay scoped.
- 2dc011c: Default `pikku binary` and standalone application builds to Bun AOT. Build with Bun 1.5+ on the target platform or set `PIKKU_COMPILE_AOT=0` to use JIT for cross-compilation. Standalone builds preserve public error names when minifying.
- 1ecc75b: Enable native heartbeat on local WebSockets by default. Set heartbeat to false to opt out. Set resume to true for authenticated logins with a stable sessionId and sessionStore. Apply the migration for the existing channels table before upgrading SQL channel stores. The SDK reconnects after transport loss, retains channel state and restores subscriptions that pass authorization again.
- 382dc58: Rename declarative workflows to `pikkuFlow` and expose node state and branching on `wire.flow`. Change `scaffold.graph` to `scaffold.flow`, then run `pikku update --update` and `pikku all`. The built-in functions now use `@pikku/addon-flow` and the `flow:` namespace. Drain runs that still reference `graph:*` before switching.
- 1ff1546: `pikku dev` started with `VIRTUAL_USER_SIGNING_KEY` trusts that key, instead of ignoring it for the one in the project's runtime dir. The CLI already signed with the variable when it was set, so exporting it made every virtual user sign-in to a dev server fail. The private key is blanked from the environment before the app reads it. Without the variable nothing changes.
- 3d3decf: Hosts can supply an `AIGatewayService` for persistent model assignments. `KyselyAIGatewayService` seeds missing aliases, keeps operator edits across restarts and rejects stale revisions. `pikku db generate` includes the assignment and usage tables independently when an app reaches `aiGatewayService` or `aiGatewayUsageService`.
- a46e01a: Hosts can import gateway platform services for Valkey and PostgreSQL. Each provider skips injected services and owns the connections it opens. `PikkuKysely.stop()` closes owned pools and keeps borrowed pools usable after queries.
- 38efe5f: Allow supervisors to assign a fresh HTTP outcome producer per boot. Recorded HTTP roots carry a completion sequence so incident recovery checks can detect dropped exports.

  Allow a Kysely incident store to share its caller’s transaction so a deployment binding and the incident commit together.

- 1106fa4: Persist scoped graph relationships with `KyselyGraphService` on SQLite and PostgreSQL. Local projects requesting `graph` use the open database unless the host supplies a provider. Run `pikku db generate` and `pikku db migrate` to install the edge table.
- 43af444: Add authenticated room membership to local WebSocket channels. Return the configured cache in singleton services. Declare rooms with `defineRoom`, opt in with `wireChannel({ rooms })`, and join from the generated WebSocket client. Membership follows the channel heartbeat and rechecks access on reconnect. Run `pikku all` after upgrading.

  Rooms have their own local EventHub. Keep all members on the same server for a complete initial roster.

- 7d89452: Pikku no longer runs on MySQL or MariaDB. A MySQL database is reached through `@pikku/addon-mysql`, like any other outside database; Pikku's own tables and the `pikku db` commands need Postgres or SQLite. `@pikku/kysely-mysql` is now an empty package. Removed: `@pikku/migrator-sql/mysql`, `mysqlUrl`, `db/mysql`, `db.engine: 'mysql'`, the `mysql` key in per-engine SQL and the MySQL exports of `@pikku/kysely`. A `DATABASE_URL` with a scheme Pikku does not know is now an error instead of being opened as a SQLite file. See "MySQL is an addon, not a database Pikku runs on" in docs/MIGRATION.md.
- 1106fa4: Expose exported graphs and messaging providers as typed named services. Generate provider imports per deployment and report dynamic registry access with PKU958. Use `dynamicServices: ['messaging']` or `dynamicServices: ['graph']` on functions that intentionally select providers at runtime.

  Remove `MessagingRegistry.add`. Register providers through exported `wireMessaging` declarations. Tests can supply providers for one test with `setTestMessagingProviders(t, providers)` from `@pikku/test`.

- 81b4e3a: Node.js 26 is now the minimum. Node 24 and older are no longer supported. Projects and addons that `pikku` creates depend on `@types/node` 26.
- b7795e4: Replace the event hub relay registry and per-topic maps with one optional host `clusterRelay` shared by rooms and application subscriptions. Return a `PgClusterRelay`, `RedisClusterRelay` or `NatsClusterRelay` from the singleton factory to forward live updates across nodes. Remove old relay registrations. Addons retain the application publisher and cannot receive the host relay through service injection.
- d537950: `pikku release prepare --local` releases from the branch that is checked out, for apps with no remote or trunk branch. It counts from the last release committed on that branch.

  The changelog now leads with what people will notice, in plain words taken from conventional commits: `feat:` under New, `fix:` under Fixed, `perf:` and breaking commits under Changed. A `Release-Note` trailer replaces a commit's words. The JSON result carries the same lines as `notes`.

  A new function version next to the old one is a minor release that lists the old version under Deprecated. Removing a version from the source is now always a major release. Before, it was a minor while `versions.pikku.json` still listed the version, although nothing served it. A wiring that moves to a function its callers do not fit is a major release too.

- 7b380c4: `pikku release prepare --local --since <commit>` counts from the commit that is live. A release that was committed but never shipped is replaced, so its version is not skipped and its changes are not lost from the next changelog.
- db3652b: Share a typed, coalesced cursor for each connected room member.
- fe5ce90: Add schema-validated, keyed locations to channel rooms.
- 1ec5dbd: Coordinate room members with renewable, observable locks backed by LeaseService.
- 1106fa4: Declare typed relationships with `defineGraph` from `@pikku/core/graph`. Bind the injected `graph` service to an authorized scope to connect nodes, remove edges and traverse either direction. Local projects requesting the service use process-local memory unless the host supplies a provider.
- b144576: Declare a graph `temporal: true` to keep the history of its edges: write with `{ at }`, and read what was in effect at a moment, as known at a moment, with `at(validAt, { knownAt })`. Providers add it as `GraphService.temporal`; `InMemoryGraphService` and `KyselyGraphService` do. Run `pikku db generate` and `pikku db migrate` to install `pikku_graph_history`. History is stored apart from plain edges and is never erased. Graph walks on SQLite databases without `ANALYZE` no longer read every edge at each step.

## 0.12.93

### Patch Changes

- ee04401: Declare short, typed storage operations with `pikkuAtomicFunc`. Run `pikku all` to compile their checks and writes to Lua. A host can install the generated functions with `createValkeyAtomicStore` and inject `atomicStore` for one server-side call per operation.
- 252e9ba: Declare agent model aliases with `defineModel` and run `pikku all` for autocomplete and capability checks. A host can supply `agentModelResolver` to select the binding on each run and resume. Packages without declarations keep their current model configuration.
- a3be7cb: Expose shared AI gateway storage contracts, a Redis cache adapter with a required per-gateway prefix and a Kysely usage writer that accepts deliveries directly. Compile bounded counter and lease reads, nullable field updates and multi-field audit entries in Pikku atomic functions.
- a816ae7: Expose platform services, shutdown, HTTP dispatch and scheduled task execution through the generated app imports. Add a package-scoped model declaration snapshot and a timing-safe string comparison helper. Update platform service examples.
- 383f70d: Guide applications through Pikku's managed launch and standalone build commands. Direct explicit server integrations to recipes. Review service ownership and real host coverage, and document standalone lifecycle hooks in generated types.

  Require review of service classes, factory placement and per-unit initialization guards. Check that platform modules supply infrastructure in dependency order. Reserve `lib/` for pure functions and flag misplaced declarations, contracts and persistence code during review.

- 3d9fac3: The Slack messaging adapter now ships in `@pikku/addon-slack`. Import `SlackMessagingAdapter` and its helpers from `@pikku/addon-slack/messaging`. `pikku update --update` moves the dependency and the imports from `@pikku/gateway-slack`, and drops the old dependency when the addon is already declared.

## 0.12.92

### Patch Changes

- 64f13c1: The CLI runs on Bun 1.5 or later only. Started on Node it re-runs itself on Bun, and says how to install Bun when there is none. `tsx`, `@jridgewell/trace-mapping`, `@pikku/node-http-server` and the optional `@pikku/ws` and `ws` peers are gone from its dependencies. A project that ran the CLI on Node without setting `deploy.bundler` is now bundled with Bun; set it to `"esbuild"` to keep esbuild. The Pikku libraries still run on Node.

  `pikku dev --coverage` now always uses istanbul. A one-line guard such as `if (!item) throw …` is reported as missed until the `throw` runs, so coverage can go down.

- 677e88e: `pikku validate` requires three more rules from the `@pikku/cli/oxlint` plugin: no bare `Error` thrown from a function (`lint.enforceTypedErrors`), no `ForbiddenError` in a function body instead of `permissions` (`lint.enforcePermissionGate`), and no `if (!session) throw` in a `pikkuFunc`, which always has a session (`lint.enforceNoSessionGuard`). Run `pikku enable oxlint` to add them to an existing app, or set a key to `"off"`.
- 2bc6cac: Order issue and incident pages by latest activity and ID. Pass the opaque next cursor back to the same scoped list to resume from its original boundary.
- 7726ed9: Recheck the responder's current access and group identity before each direct issue or incident write, including retries after a concurrent update.
- 3441484: Allow incident readers to detect recently completed HTTP failures from longer requests. Telemetry stores can apply the new completion interval before limiting root spans. The shared store tests check the interval boundaries.
- 36eb173: Add opt-in incident MCP tools backed by scoped, expiring human confirmations. Public incident RPC now requires `scaffold.incidents.expose`. Direct mutations also require `pikku:incidents:direct`.
- aac5ad9: Allow verified HTTP telemetry to build a per-group seven-day p95 baseline for sustained latency rules. Retain the reference during degradation and support isolated previews.
- a80e79d: Evaluate rate, p95 and sustained incident rules from verified HTTP telemetry. Evaluate equal-time outcomes in a batch together and keep subsequent faults from hiding a proven breach.
- 47a04c6: Recheck the current triage decision before dispatching automatic investigations. A human can still request a review after a rolling threshold expires.
- 5d05e5a: Report individual typed domain findings with durable receipts. Reconcile them against inventory snapshots while preserving tenant boundaries, positive observations and recovery requirements.
- 26d3590: Keep an investigation superseded after issue or incident closure. Match workflow subscriptions to the reported issue type, including fault and latency events within the same group.
- 85ac3ee: Version incident lifecycle events and persist opaque group and causation references, aggregate identity, episode and policy revision with each transition.
- 3cb5bb9: Keep event IDs bound to their terminal operations across redelivery. Reject contradictory outcome batches and invalid durations, and accept terminal reports carrying extra application input.
- e279a57: Recheck the incident and severity before dispatching on-call pages. Skip obsolete alerts and acknowledgements across restarts and reviewed retries while preserving case creation for lifecycle sinks.
- 8651ed6: Recheck current access and tenant identity before returning a list or individual issue or incident from the host.
- 96bd3ca: Verify recovery from scoped, sequenced HTTP outcomes for an independently enrolled set of producers. Keep incidents open when coverage cannot be established.
- a14bcaf: Document incident policy authoring, scope checks, durable delivery and verified recovery.
- 39db7ce: Read scoped HTTP failure evidence from TelemetryStore root spans for deterministic incident detection. Report capped reads and keep recovery disabled for partial coverage.
- f6a3586: Support validated, time-scoped incident threshold revisions with a version on each revised match. Replays use the threshold in effect at the latest eligible observation.
- 8a9046a: Deliver scoped incident workflow assignments independently of provider jobs. Regenerate the incident scaffold, configure a workflow grant on the host and use handoff to start one workflow run per assignment. Internal response jobs can now run from the scheduler without a signed-in user.
- ad6757c: Validate recovery defaults and reject invalid policy fields or rates that round to zero. A malformed recovery condition from an older snapshot leaves the incident open for human review.
- 3ab0235: Require the approved workflow name and graph hash in incident trigger grants. Pending assignments and start retries check that version. Concurrent starts in the in-memory workflow service can no longer overwrite the same run.
- fefd017: When a rebuilt site will take payments with Stripe, the site study asks whose account it starts on: a test sandbox set up for the owner, or their own Stripe account. The plan records the answer.
- e8b208d: A `pikkuListFunc` needs a session, as its types already said. It was registered as sessionless, so an exposed list with no `auth`, `scopes` or `permissions` answered callers who were not signed in. Set `auth: false` on the function to make a list public.
- 14d0ce9: Move the email singleton to messaging.email. Update service declarations, auth callbacks and allowShadowedServices to use messaging. Add typed message definitions and provider-specific renderers.
- ae38dfc: Allow authorized reviewers to record verified outcomes for ambiguous message deliveries without retrying the send.
- 90469f4: Generate scoped messaging operations and a scheduled delivery worker. Offer read-only delivery and catalog tools through opt-in MCP.
- 21909d7: Runtime facts for a Triggers and Chat screen, all additive. `pikku all` now writes `trigger/pikku-trigger-declarations-meta-verbose.gen.json` (`{ disabledTriggers, listenerSources }`, names only; a verbose file that `pikku dist` ships like the others) because the runtime meta leaves out a `disabled` trigger and a `wireTriggerSource` whose function is not a named one; `LocalMetaService.getTriggerDeclarationsMeta()` reads it, and the inspector state now keeps both lists through `serializeInspectorState`. With a `triggerSourceStore`, the trigger runner records each listener's `state`, `startedAt`, `lastFiredAt` and last error, and the messaging runner each registration's `verifiedAt`, `lastMessageAt` and last refusal, through four new optional `TriggerSourceStore` methods (`recordListenerStatus`, `listListenerStatuses`, `recordMessagingStatus`, `listMessagingStatuses`); `lastFiredAt` and `lastMessageAt` are written at most once per 30 seconds, and an app with no store, or a store without the methods, records nothing. `KyselyTriggerSourceStore` keeps them in two new tables (`pikku_listener_status`, `pikku_messaging_status`, schema `runtime-status`: run `pikku db generate`), and keeps working without them until migrated. The admin addon gains `admin:triggerListenerStatus` and `admin:triggerDeclarations` (`admin:triggers:read`) and `admin:messagingStatus` under the new `admin:messaging:read` scope. `admin:triggerSourceList` is unchanged. The messaging runner records a refusal thrown from `verifyWebhook` (a forged Slack POST) as `rejected`, counts a request the adapter let through as verification evidence, debounces refusals, never records a bare GET probe, keeps one write out per source, retries a failed or unanswered one, and gives `flush()` a 2 second deadline; the newest start owns a listener's `state`, so an old process stopping during a rolling restart leaves the new one `running`; the Kysely store only moves its timestamps forward and retries the status-table check instead of switching status off for good. `ADMIN_SCOPE_TREE` in `@pikku/better-auth` now matches `@pikku/addon-admin`'s tree (adds `admin:messaging:read`, `virtualUsers.run` and `virtualUsers.schedule`).
- 66778b7: Teach agents to keep browser-only features local, add a SQLite backend when required and choose sign-in providers explicitly. Explain when to enable analytics and workflow HTTP routes, and how to wire an authorized live stream.
- d7c7784: `pikku validate` requires a new oxlint rule, `pikku/prefer-execute-take-first-or-throw`, from the `@pikku/cli/oxlint` JS plugin: `executeTakeFirst()` followed by `if (!row) throw ...` becomes `executeTakeFirstOrThrow(() => ...)`. Run `pikku enable oxlint` to add it to an existing app, or set `lint.enforceThrowingQueries` to `"off"`.
- f4dcde6: Register outbound providers and conversations with `wireMessaging` from `#pikku/messaging` or `@pikku/core/messaging`. Use `wire.messaging.reply` or return a message to reply in the originating Slack thread. Run `pikku update --update` to migrate legacy imports and recognized handler references, then run `pikku all`. The listener service is now `LocalMessagingService` from `@pikku/core/services/local-messaging`. Studio setup uses `definePlugin({ messaging })` and the admin status query uses `admin:messagingStatus` with `admin:messaging:read`. Review the runtime status table rename in the migration guide before applying schema changes.

  Messaging adapters can specialize the shared input and reply contracts. Use `InboundMessage` and `OutboundMessage` for portable handlers, or the provider’s types for metadata and rich content. `wireMessaging` checks the handler against its adapter.

- 56dcc51: On Bun 1.5 or newer, `pikku validate` lints with `bun lint`, so an app no longer has to install `oxlint` and `oxlint-tsgolint`. It reads the same `.oxlintrc.json` and reports the same finding ids. `pikku enable oxlint` writes `bun lint --type-aware` as the lint script there and installs nothing. On Node both packages are still required.

## 0.12.91

### Patch Changes

- e07d1ba: Discover harnesses by asset media type with `pikku graph asset image/png`. Let a trusted host run a harness against isolated outputs without requiring Git commits. Bind read-only research tools to a harness run and revoke access when it stops.
- 35080ae: Recognize workspace addons and the configured main package during validation. Set `validate.profile` to `"platform"` on infrastructure workspaces and standalone services to check their own service contracts while keeping hosted app conventions on apps. Check dependencies against actual imports and resolve shared translation packages.
- c24062c: Allow schedules to run under a declared service account. Enable service accounts on the Better Auth machine user plugin, migrate the stage, sync its system roles and provision the reviewed accounts before enabling a bound schedule. Regenerate with a matching CLI and inspector. Existing unbound schedules keep their caller semantics.

## 0.12.90

### Patch Changes

- f140cef: `pikku-review` now asks whether code outside a function (a config loader, a CLI command, a service factory) reads `process.env` where it could take the `variables` service, and whether a default is set once where the config is built rather than repeated as `config.x ?? fallback` at every read.
- a87007f: `pikku validate` fails on `setTimeout`, `setInterval` and `node:timers` / `timers/promises` imports in app source (PKU731, error by default; `lint.timers` can be `warn` or `off`), because a serverless function stops after the event that woke it; a timer inside a function declared `deploy: 'server'` is not reported. `pikku deploy plan` and `apply` warn when a project deploying to a serverless target without a long-running trigger worker wires a `wireTriggerSource` that has consumers, since the source never starts. The deploy docs and the trigger, deploy and build skills now say which wiring serverless targets can run.

## 0.12.89

### Patch Changes

- 5f4860c: `pikku scenario run --spawn` accepts `--platform-services <module>` (repeatable, also spelled `--platformServices`, as `pikku dev` does) and passes it to the `pikku dev` it starts. Before, it printed "Warning: Unknown option: --platform-services (ignored)" and the spawned server fell back to its default services, so a project whose variables, secrets, logger or schema live in a `pikkuPlatformServices` module ran its scenarios against different ones. Without `--spawn` the option is refused, since there is no server of the run's own to give it to.

## 0.12.88

### Patch Changes

- e675f77: `pikku validate`'s core-import check now hints a leaf that exports the names it reports: `#pikku/agent` re-exports `runAgent` and `resolveModelAlias`, `#pikku/mcp` re-exports `getMCPToolsMeta`, `runMCPTool` and `MCPError`, `#pikku/scenarios` re-exports `runConversation`, `TargetAgentDriver` and `VirtualUserLLM`, and `#pikku/utils` re-exports `getSchema`. The check also reads `lint.coreImport` from the root `pikku.config.json` when it runs in a main package, whose own config may only hold `"main": true`.
- cc66df8: The db commands (`pikku db migrate`, `generate`, `check`, and the `dbMigrate` stage of `pikku ci`) no longer fail on a fresh copy of a project whose workspace addon has not been built yet. When a wired addon's package is a source directory inside the project and its `.pikku/db/pikku-db-meta.gen.json` does not exist, the CLI writes it from the addon's `db/tables.ts` exactly as the addon's own `pikku all` would (`{}` when it has no tables), then reads it through the same checks as a built addon. An addon installed from a registry or tarball that does not publish the file is still refused.
- 8b09062: `pikku dev` mocks the functions of a remote addon (`wireRemoteAddon`) the way it mocks local and in-process addon ones: listed in `GET /mock` with scenarios from the output schema in the addon's SDK contract, accepted by `PUT /mock/frames/<frame>`, answered in a frame on `POST /rpc/ns:fn` without being forwarded, and recorded in `seen`. Unframed calls still go to the addon's host, and `pikku serve` and production never mock.

## 0.12.87

### Patch Changes

- 9d75346: Move the default addon registry, cloud API and console hosts from the retired `pikkustudio.app` to `appi.studio`
- 757c808: Trace injected cache reads, writes and deletes across providers. Record typed cache hits after schema validation and keep cache keys and values private.
- eeb87ec: Declare read-only computed columns in app tables on SQLite, PostgreSQL and MySQL. PostgreSQL and MySQL also support column and table check predicates with generated migrations.

  For complex formulas, declare `computed: true` and create the generated column in an app migration. SQL collection apps must install `@pikku/kysely` and run `pikku all` after upgrading. The collection SQL helpers moved from `@pikku/core/collections/sql` to `@pikku/kysely/collections`.

- f3e1500: Refresh third-party dependencies across the workspace. The Vite plugins now accept Vite 8, the browser service accepts Puppeteer Core 26.2.0, and React Email accepts Paraglide 3, Magic String 1 and Oxc Parser 0.163 alongside the existing peer versions.
- cb15d73: Standalone servers using the built-in content store now require a dedicated `PIKKU_CONTENT_SIGNING_KEY` at startup. Generate 32 random bytes once per deployment, encode them as base64 and supply the value through platform secrets or the runtime environment. Upgrade core, CLI and the adapter together and rebuild the artifact. Request fresh upload and private download links after upgrading. Public reads and host-provided content services keep their existing behavior.

  `pikku dev`, `pikku serve` and `pikku db seed` no longer make up a signing key. A project that uses built-in content must supply `PIKKU_CONTENT_SIGNING_KEY` as a secret, or the command stops.

  Breaking: `LocalContent` now signs and verifies its own URLs. Its third constructor argument is a signing key instead of a `JWTService`. Servers take `localContent` instead of `contentSigningJWT`, `createLocalContentRequestHandler` takes `getVerifier` instead of `getJWT`, and `verifySignedContentRequest` is replaced by `LocalContent.verifySignedURL`. Previously issued links stop verifying.

- a2982ae: Allow slow server-rendered pages to finish. The Bun server uses `frontendIdleTimeout` while rendering and restores the usual timeout afterwards. The default is the configured `idleTimeout` or 120 seconds.

## 0.12.86

### Patch Changes

- 5c88547: A `pikkuWorkflowFunc` or `pikkuScenario` body can destructure its input (`const { orderId, customer: { id } } = data`, or the same pattern in the input parameter) and an awaited step result (`const { total } = await workflow.do(...)`). A destructured name compiles as the path it names (`data.orderId`, the step result's `total`), and a null or undefined object throws the `TypeError` at the statement, as the body does. Defaults, rest elements, array patterns, `let`/`var`, computed keys, binding `workflow`/`scenario`, destructuring any other value and destructuring inside a parallel body are refused with PKU641.

  `workflow.runId` and `workflow.name` (`scenario.runId`/`scenario.name` in a scenario) can be read in a DSL body; they compile to `["wire","runId"]` and `["wire","name"]`, which every run's wire now exposes without a wire extension, and graph-to-dsl prints them back.

- d654312: More DSL workflow shapes that compiled to a graph that ran differently from the body are now refused with PKU641, or compile exactly.

  - A step result assigned into a property (`data.x = await workflow.do(...)`, `cur.x = await ...`) is refused: bind it to a name, then assign the name.
  - A default on the input parameter is refused.
  - A computed key in step or approval options is refused with PKU641 instead of crashing the Rust inspector or the Go approval reader.
  - A `const` element key (`data.s[k]`) is checked like the name it holds. Off a value typed `any`, only `Object.prototype` members are refused; any other inherited read fails the run.
  - `{ 'retries': 2 }`, `{ retries }` with a const, `compensate: (false)`, a `satisfies` const as the function name and a parenthesised top-level `(data = await ...)` compile; a negative `retries` or `retryDelay` is refused.
  - At run time a string read by a key that is not a canonical index (`'abc'['01']`) is undefined, as in JavaScript.

- 1870ef4: Four DSL workflow shapes compiled to a graph that ran differently from the body; each is now exact or refused with PKU641.

  - Reassigning the input parameter (`data = await workflow.do(...)`) is allowed only as a statement of its own at the top of the body. Inside an `if`, a loop, a `try` or a callback it is refused: copy the input into a `let` and reassign that.
  - A sleep duration that is not a literal (a template, a `let`, a concatenation) compiles to an expression the run evaluates, instead of holding its source text. The function a step calls must be a string literal or a `const` of one.
  - Step options must be inline `key: literal` values (`retries`, `retryDelay`, `description`, `compensate`); a non-literal value, an unknown key, a spread or an options variable is refused instead of dropped. An approval's shorthand option (`{ schema, approvers }`) is read, and the interpreter now passes `compensate: false` to the step.
  - Reading a member a value inherits without calling it (`r.toUpperCase`, `data.toString`, `items.map`), or destructuring one, is refused; the graph reads only own fields. At run time, a read the compiler could not see that reaches an inherited member fails instead of returning `undefined`.

- 853926a: `definePlugin` takes `gateways`, keyed by a `wireGateway`'s `platform`, so a package declares how Studio sets up a chat-app gateway (`keys`, `address`, `check` and `link` steps, whose `title` and `text` are message keys) without any runtime code. A main app now gets the typed `definePlugin` at `#pikku/screens`, as an addon gets `#pikku/addon/screens`. New checks: a `wireGateway` whose platform has no `gateways` entry is a warning, and a failure under `--strict-meta` (PKU372); a second `definePlugin` in one package, which used to replace the first, is a build error naming both files (PKU371). A `keys` step's `secret` in the app's own `definePlugin` must be a declared secret (PKU373, typed in `#pikku/screens`), and `setup: []` is refused (PKU345).
- 88937cb: Translated meta. The text in code stays the base language; `i18n/<locale>.json` (kind → id → property, `{name}` placeholders) overrides it per key. `pikku all` checks each catalog against the generated meta (PKU379 override of nothing, PKU380 placeholder mismatch, PKU382 invalid catalog, PKU381 stale translation, PKU383 add-on not publishing `i18n/`) and writes it to `.pikku/i18n/<locale>.json`. The meta service's text getters take an optional `{ locale }` and overlay it, falling back `de-AT` → `de` → code; with no locale they return exactly what they did before. An app overrides an add-on's text under `addon.<namespace>`. The helpers live under the unpinned `@pikku/core/internal/i18n`; the public change is the optional `{ locale }` on the meta service getters.
- 33728e3: `pikkuWorkflowComplexFunc` is removed. A workflow is a `pikkuWorkflowFunc` (compiled to a graph), a `pikkuWorkflowGraph` or a `pikkuScenario`, and the runtime runs only the compiled graph: a workflow whose meta has no graph fails when it starts, naming the workflow, instead of running its TypeScript body. A call to `pikkuWorkflowComplexFunc` fails `pikku all` with `PKU643`, which used to say complex workflows were not allowed, and `allow.complexWorkflows` is refused in `pikku.config.json`. Also removed: the inline form `workflow.do(name, async () => …)` (move the closure into a pikku function and call it by name), `InlineStepMeta`, the `'inline'` graph flow, the `'complex'` workflow source and the `dsl` field of workflow meta. A harness run is now a compiled workflow: declare it with `pikkuHarnessWorkflowFunc({ harness })`, which compiles to a graph of one `wireCall` to `runHarness`, and host it with `harnessRunExtension(setup)` from `@pikku/harness/engine`, which gives a harness workflow's wire `runHarness` and records each closure as an inline step. See `docs/MIGRATION.md`.

  A workflow's function can no longer be called by name (`rpc.invoke`, RPC, HTTP, a queue): it is started, and a call as a function fails with a `BadRequestError`. A run whose workflow no longer exists is marked `failed` (`WORKFLOW_NOT_FOUND`) instead of staying `running`. `PikkuWorkflowService.addRunExtension` adds a run extension, and a service now holds several (scenarios and harness runs together); `setRunExtension` is deprecated and adds rather than replaces.

- 2a026c9: `pikku scenario run` holds back a scenario whose compiled graph comes from an older inspector (its `given`/`then`/`do` calls are plain RPC nodes, not wire calls) and fails the run with a reason that names the steps and says to regenerate, instead of failing every step with "tried to run '…' as an internal step".
- 417266e: feat: word a trigger on its wireTrigger and declare webhook source setup in definePlugin

  `wireTrigger` takes an optional `title` next to its `description`, both plain English and recorded in the trigger meta. `definePlugin` takes `triggerSources` (keyed by a webhook source's name: the gateway setup steps without `link`, plus a new `manual` step for what only a person can do at the provider's console; a `keys` step names the source's credential). It is typed at `#pikku/screens`, read statically by both inspectors and carried into the screens meta and the host's `installedAddons`. A webhook source's `events` now record each event's schema (`eventSchemas`) in the generated meta.

  New checks: a `wireTrigger` no source fires (PKU374), a source with no trigger (PKU375, a warning only), a wired trigger with no `description` (PKU376), a webhook source with no `triggerSources` entry (PKU377) and a `keys` step naming a secret that is neither a `defineSecret` nor the source's credential (PKU378); all but PKU375 fail under `--strict-meta`.

- cac979e: Reject untranslated workflow syntax during compilation. Preserve pinned workflow step versions across deployments and allow suspended runs to resume after restoring a missing function. Explain when a scenario step is passed to `scenario.do`.
- fddca48: Keep queued workflows resumable through dispatch failures, preserve successful results when a wake fails, and wait for outstanding retries. Cancelled runs skip queued forward work. Compiled workflows honor `compensate: false`, distinguish literal and generated step names, and reject approvals received at or after their deadline. Step errors retain their name, message, code and status on replay.

## 0.12.85

### Patch Changes

- 63a6031: A `pikkuScenario` body now compiles to a graph under the workflow DSL rules, and the runtime runs only that graph. The graph holds each scenario call as one generic `wireCall` node (a wire method name and expression arguments) that core calls without knowing what it does; `@pikku/test` provides the methods, resolves the virtual user a call names, and fails a step whose virtual user the run was not given. Only the scenario API compiles to a `wireCall`, and the scenario's meta lists them as `wireMethods`. `virtualUsers.x` in a guard reads the run's wire. What the compiler cannot convert fails the build with `PKU679`, worded for a scenario author:

  - a scenario takes no services: `{ logger }`, `{ config }` and `logger.*` are refused (`PKU673` now lists every destructured service). Log from a `pikkuScenarioStep`, or assert on a step's result.
  - an inline `scenario.do(name, async () => …)` closure, and a bare `virtualUsers.x.invoke(…)` or `.converse(…)`, are refused. Move the call into a `pikkuScenarioStep`.
  - a virtual user that is computed (`virtualUsers.a ?? virtualUsers.b`, `Object.values(virtualUsers)[0]`), `Date.now()`, `JSON.parse`, a module const that is not a literal and a computed object key are refused. A regular expression in `expectError`'s `matches` is refused too: write the text the message must contain. A `virtualUser` must be `virtualUsers.x` of the scenario's own third parameter, or a `const` name taken from it (a lookalike, a value from `data` or a step result, a destructuring default or a shadowed name is refused), and an `expectEventually` or `waitFor` predicate takes one parameter.

  For every DSL workflow, a `catch (e)` binding now carries `e.status` beside `name`, `message` and `code`, and `Boolean(x)` and `JSON.stringify(x)` (one argument) are allowed in a body. The seven scenario examples the CLI scaffolds from no longer log. See the 0.13 migration guide.

  The compilers also stop reading a literal `0`, `false`, `''` or `null` as absent: an `inputExpr` of `0`/`false`/`null`, and the `times`, `atLeast`, `atMost`, `calledWith`, `within`, `interval`, `matches` and `reference` options of a scenario call, now reach the graph (`times: 0` used to read as "called at least once"), and a `description` on a `workflow.do` call reaches its node. The runtime throws, as the body did, for a node that names a virtual user the run was not given and for a `scenario.context` write through a missing value, and a scenario run whose definition changed fails with `VERSION_CONFLICT` instead of resuming without its scenario wire.

  Core calls a scenario's wire methods only when the graph lists them in its `wireMethods`, the run extension declared them (`decorateWorkflowWire` now returns `{ methods, readable }`) and the wire holds them as its own functions; the `["wire", …]` expression root reads only declared properties and never a function; and each call of a lambda argument gets its own evaluation budget. `runScheduledTask` is a recorded step, a `return await scenario.do(...)` returns the call's result, and `@pikku/knowledge`'s hollow-scenario check, `@pikku/test`'s scenario coverage and `pikku graph` read the scenario's `wireCall` nodes.

## 0.12.84

### Patch Changes

- 9b65367: The `pikku-changes` skill says when to file a project question (only what the capture cannot tell and a person must decide), to always give a recommended answer, to cite the question id in `done --note` when building on one, and that only a person answers.
- 8f4e361: A site capture writes what each page says to `content/` as JSON, then as `seed/` records (`site_page`, `site_block`, pictures), and the clone and planning skills have the app seeded from them with `pikku db seed --from`: no script, never typed in, never a dev seed, each fact in one place.
- f6b3f79: A website clone's plan splits its data work (tables, then the seed) and every page change names the function its words come from. `pikku changes done` refuses a clone whose app files hold the original pages' text.
- ae15060: A collection's refused field input now says which forms `edit` accepts, and the build skill lists them.
- 1bd1a93: `pikku all` now reports PKU726, an error, when an app's `pikkuServices` builds a service behind a `CoreSingletonServices` key (`content`, `queueService`, `cache`, `workflowService`, …). That backend comes from the host's platform services module (`pikkuPlatformServices`). The factory may hand on the host's (`content: existingServices.content`), wrap the host's own service for the key (`new TypedCacheService(existingServices.cache)`), or add services of its own.

  - A fallback is flagged too: `existingServices?.queueService ?? new InMemoryQueueService()` is the app choosing a backend when the host did not.
  - `logger`, `variables`, `secrets` and `schema` are covered too: every runtime now passes them (the generated `pikkuServices` builds defaults). `config` must be the factory's own `config` parameter. Only `jwt` is exempt: its signing keys are the app's.
  - Addon factories (`pikkuAddonServices`) are not checked.

  The `pikku-service-backends` and `pikku-services` skills now show content, queue, workflow and lease backends in a platform services module.

- 88b3e8a: The site capture writes `reference.json` into a reference folder, and only a website reference makes a project a website clone: a Claude artifact's capture or a codebase under `artifacts/references/` no longer holds screen changes to the page compare. A capture without a manifest counts as before.
- 968ded4: fix(workflow): `pikku.config.json` refuses the `workflows` block nothing read, and `workflow.sleep` takes a duration string only (the skill no longer says milliseconds)
- a01b8e6: The pikku-workflow skill describes the compiled workflow DSL: what a `pikkuWorkflowFunc` body may hold, `workflow.waitFor`, `try`/`catch`, declarations inside blocks, parallel bodies, and that an approval schema is an exported const.

## 0.12.83

### Patch Changes

- 1f7bcb9: Attention funcs run as plain function calls instead of persisted workflow runs, so a `1m` schedule no longer creates thousands of workflow runs an hour. A check is stored as its result, or `failed` when it throws or, on the timer, overruns, and no run history is kept.

  **Action needed:** set `scaffold.attention: true` in the app's `pikku.config.json`, or attention funcs never run. It generates one timer (`pikkuAttentionRefresh`, every minute) that checks what is older than each func's `every`, `getAttention` and `refreshAttention` with `widget` typed to the declared ids, and the `ATTENTION_CHECK_TIMEOUT_MS` and `ATTENTION_REFRESH_CONCURRENCY` variables. Registering a func no longer schedules anything.

  `getAttention` and `refreshAttention` are no longer functions of the admin addon: call them without the `admin:` prefix. `refreshAttention` no longer needs the `workflowService` and runs with the app's services. A func can set its own `timeout`.

- 59a6219: Collections: a refused write says which value, a delete says what still uses the record, and images can be public. The schema services (ajv and cfworker) report every problem, not the first, and an `UnprocessableContentError` now carries `payload.fields` with each value's path, the rule it broke and the limit it crossed. Core's `FieldRule` holds only the schema rules and `invalid`; the rules only collections break, and the shape of their `ConflictError` payload, are `CollectionFieldRule`, `CollectionFieldProblem`, `CollectionConflictPayload` and `CollectionLinkCount` in `@pikku/core/collections`. Generated collection writes answer the same way for a link to a record that is gone (`linkGone`), an image that is missing, the wrong type, too big or broken, a patch that changes nothing, and a unique value that is taken (a `ConflictError` naming the field). A required text column refuses the empty and the blank, also when it sets its own `minLength`. The schema services keep a failure no named rule covers (`maxItems`, `not`) as `invalid`, and cfworker reads a limit behind a `$ref`. A delete of a record other tables point at answers `ConflictError` with `payload.linked` (collection, label, field, count; the first two are null where the caller may not read that collection); `describeCollections` adds `linkedFrom` and a `functions.links` read that counts them (only collections the caller may read, so a zero count does not promise the delete). A record that points at itself does not block its own delete. A collection with `publicRead: true` gives its image fields public links that do not expire (an image field may say `public` itself, and it must be true or false; images already stored stay private when a collection switches to public); lists carry `previewUrls`; a replaced or deleted image file is not deleted by the write: its key is recorded in the audit log as `collections.image.released` (when the app has one) for a later sweep to re-check and remove, because checking that no row names a key and deleting it cannot be one step, and a write that attaches the key in between would lose its file (the sweep itself is not built yet); and `pikku dev` and `pikku serve` raise the upload size limit to the largest image `maxBytes`. A relation, money or image field with no label of its own drops the ending that says how it is stored (`pageId` is Page, `amountMinor` is Amount, `imageUrl` is Image), so an existing app's generated labels change when it regenerates.
- 16809b6: Collections: a reader can look up a linked record's title. `describeCollections` now offers a relation's `searchCollection<Collection><Field>Options` to any caller who reads both collections, not only to writers, and a column a collection reads (list, detail, title, badge or submitted) that references another of the app's collections by its primary key is a relation for reading, with the same options function even on a read-only collection. A collection that writes gets one too for a reference it reads and does not edit, so an existing app gains new exposed read-only `searchCollection…Options` functions when it regenerates. A read relation whose options name another function already has stays a plain value, so no read column fails a build.
- e212b3e: Collections: a list filters and sorts by the type of each column. New filter operators `contains` (text, email, url; at most 200 characters, with `%`, `_` and the escape character taken as plain text), `startsWith` (text), `isEmpty` (a missing value, and an empty text), `between` (inclusive, either order), `not` and `notIn` (both keep a row with no value); `in` and `notIn` take up to 100 values and a sort up to 2 columns. `list.filter` and `list.sort` are `true` (or left out) for every readable column that has behaviour (never a `pii`, secret, hashed, sealed or json column, which also fail the build when named; a long text, rich text and a picture only filter by `isEmpty`, rich text and a picture do not sort), or a list of columns, which is then all that may be filtered or sorted. `false` is refused with a message pointing to `true` or a list (a build that said `false` now fails; say `true` or name the columns). A relation column sorts by the title of the record it links, so it is left out of the default sort when that title is `pii` or secret, and naming it in `list.sort` or `list.initialSort` fails the build. `list.search` refuses a `pii` column. New `list.initialSort`: the order a list opens in when a request gives no sort, up to 2 entries, each a column or `{ column, direction: 'asc' | 'desc' }` and each allowed by `list.sort` (a request that sends `sort: []` gets primary-key order). An addon's own collection is not defaulted: it must name its columns (`true` fails the build there) and refuses `list.initialSort`; an addon's handlers keep the operators they know. `list.filter` and `list.sort` may name any column a row holds, not only those in `list.columns`.

  Migration: a collection that said `filter: false` or `sort: false` now fails the build; say `filter: []` / `sort: []` to allow none, or leave it out for every column.

  The `filter` of a list request is one object over the collection's own columns, and `and`, `or` and `not` nest it: `{ or: [{ and: [{ price: { gt: 50 } }, { bounceRate: { gt: 40 } }] }, { and: [{ price: { lt: 50 } }, { bounceRate: { gt: 20 } }] }] }`. An object of columns holds every condition in it; a group is never mixed with a column key and never empty; a bare array is not a filter. A filter nests groups up to 3 deep and holds 20 conditions, 100 values and text of 200 characters. A column named `and`, `or` or `not` fails the build when it is filterable. `not` is the complement: a row with no value is one it brings back. An addon's handler gets the tree as `query.filter` (the former `query.conditions` list is gone). The generated client type of a filter is a named recursive alias (`CollectionItemFilter`), and the request's JSON schema refers to it with `$ref`; `zodToTypeText` in `@pikku/inspector-go` prints a zod schema that refers to itself and has an `id` (`.meta({ id })`) as a type of that name rather than `any`, and prints a strict object without the `[key: string]: never` that forbade its keys.

  A list row carries every readable, non-secret, non-`pii` column, so an existing app's list responses and generated list schemas gain fields; `list.columns` stays the set shown by default. `describeCollections` is additive: `list.available`, `list.initialSort`, per field `filterable` (operator names) and `sortable`, and `system` (the primary key as 'Reference number' and `createdAt` / `updatedAt` columns of a timestamp type).

  Text sorts without regard to case, with numbers inside it by value ("Lesson 2" before "Lesson 10"), a number or time by value, a missing value last in both directions, a relation by the title of the record it links, and the primary key last. SQLite builds the key with a recursive query, Postgres with a regular expression (no ICU collation needed), other engines by length then text.

  The generated list functions also answer `totalCount` (the rows matching the filter and search, whatever the page), so their output is the shape of `ListOutput` that the generated infinite-query hook detects. `nextCursor` stays an offset into the same query. An addon's list may leave `totalCount` out.

  The filter, sort and page logic is no longer written into each project's `collection-runtime.gen.ts`: `@pikku/core/collections` now exports `collectionFilterTree`, `collectionFilterOperators`, `collectionListDefaults`, `collectionPage` and the other helpers, and the new `@pikku/core/collections/sql` entry exports the Kysely SQL for a filter and a sort (`collectionWhere`, `collectionSort`). `kysely` is an optional peer dependency of `@pikku/core`, needed only for that entry. The generated runtime re-exports them, so generated functions are unchanged.

  On MySQL, the text sort and the `contains`, `startsWith` and `isEmpty` filters cast to `CHAR`, the one string type MySQL accepts; Postgres and SQLite keep `TEXT`. A column named in a collection's `pii` that `list.columns` does not show is no longer added to the rows a list reads, and a reference to a column that is not another collection's primary key is a plain value, so a personal title behind it does not refuse its sort.

  `AjvSchemaService` compiles a schema that declares JSON Schema 2020-12, which is every schema made from zod, with Ajv's 2020-12 validator, and the draft-07 schemas made from TypeScript types with the draft-07 one as before. A zod input schema used to fail to compile under it (the 2020-12 `$schema` and `prefixItems` were refused).

- 5eb6060: Collections: every collection always has a created date and an updated date. Breaking: a column an app-owned collection table already has as `createdAt` or `updatedAt` (under any casing) must now be a timestamp, or text of at least 24 characters, and `pikku db generate` and the collections build refuse it otherwise; a `declareOnly` table whose column cannot hold a date simply has no system date. `pikku db generate` adds `createdAt` and `updatedAt` columns (timestamp, not null, database default now) to each table that backs a collection, reusing a column the table already declares under any casing instead of adding a duplicate. An existing table gets an additive migration, and its rows are backfilled with the time the migration was generated. The generated create sets both, the generated update sets the updated date, and neither is in a collection's inputs. `describeCollections` offers them as read-only system fields (`system`, labelled "Created date" and "Updated date", plus a `timestamps` map on the collection), and every row carries them, so a list always filters and sorts by them: with `list.sort` or `list.filter` left out or `true` like any readable column, and with an explicit list they are added to it (`list.initialSort` may name them too). Only `[]` means none, dates included. An addon's collections are unchanged. A `declareOnly` table and an addon's collections are not changed. On SQLite a new collection table's dates default to ISO 8601 text, with the same expression in the update trigger, so every stored value sorts as text; and since it refuses a non-constant default on `ADD COLUMN`, `generate` now writes the migration time as a literal default for a column with a `now` default added to a table that exists (an insert that omits the column keeps that literal), where it used to write SQL that failed to apply. A column a SQLite table already declares with `default: { now: true }` or `onUpdate: { now: true }` also takes the ISO expression, so rows it fills from now on are ISO text; rows already stored keep their old `YYYY-MM-DD HH:MM:SS` format, which every reader accepts. `pikku db generate` stops with a clear error when `db/collections.ts` does not load. Adding the columns, recognising a date column and stamping it are all build work in the CLI: the generated writes set the dates inline as ISO 8601 UTC text and call nothing in `@pikku/core` for them. On MySQL the generated writes stamp the dates with the database clock (`utc_timestamp(3)`), not ISO text ending in `Z`, which MySQL does not document; that choice lives in `utils/db/mysql/collection-stamp.ts`, not in the generator.
- 067d877: `db/tables.ts` imports `defineTables`, `ColumnAnnotation`, `TableAnnotations` and the declaration types from the generated `#pikku/db` leaf (`#pikku/addon/db` in an addon) instead of `@pikku/core/db`. The CLI writes `.pikku/db/index.ts`, a forwarder of `@pikku/core/db`, in `pikku all` and before every command that loads `db/tables.ts` (`db generate`, `db codegen`, `db migrate`, `db export`, `meta db`), so it exists on a fresh clone with no `.pikku`. `pikku validate`'s `core-import` check now says `Import the same names from '#pikku/db'` (`'#pikku/addon/db'` in an addon) for the old import. See docs/MIGRATION.md.
- 920e3db: The `pikku-meta` and `pikku-emails` skills no longer describe the removed email metadata, or promise ready-made emails
  a project may not have.
- 5612afc: `@pikku/core/services` has `TemplateEmailService`, the typed email service every project that sends templated emails used to copy: it renders a template reference with the built emails module it is given (core reads no file and knows no renderer) and sends through the transport; `TypedEmailService<Ref>` types a project's `emailService`. `LocalEmailService` can carry a `renderTemplate`, which `pikku dev` sets from `@pikku/react-email/dev` so an edited email shows on the next send without a restart. `@pikku/react-email` is build-only and ships the rest of what projects copied: `emailsViteConfig({ theme })` from `/vite`, and `pikku-react-email build | compile | watch`.
- 05e8160: `pikku-react-email` says deploy bundles carry the built emails and none of react-email's tooling, and what to check when a deploy ships a `node_modules` that holds it.
- d290fa8: Breaking: the HTML email templates are gone. Emails are React components in a `packages/emails` package built with `@pikku/react-email`, and the project's email service renders them when it sends.

  Removed: `pikku emails generate`, `init`, `catalog` and `add`, `pikku meta emails`, the `layout-emails-in-package` finding, `renderEmail` and its types, `MetaService.getEmailMeta` and `getEmailTemplateAssets`, `emailsMeta` and the email count in `WiringService.readAllMeta`, `@pikku/code-edit/emails`, `CodeEditService.updateEmailTemplate` and the re-branding of `emails/theme.json` when a theme is applied. A `pikku.config.json` that sets `emailTemplatesDir` is refused with what to do instead. The `placeholder-brand-email` check now reads `packages/emails/src/brand.ts`.

- 12d4c83: `@pikku/react-email` is the one package an email needs, and a project lists it as a dev dependency. Its root entry re-exports the `react-email` content components by name and adds `toText(html)`; it depends on `react-email`, `@react-email/render` (both pinned) and `html-to-text`, and `react` and `react-dom` are its peers. The project's emails build bundles those into `dist`, so a running backend installs only `react` and `react-dom`, and none of `react-email`'s CLI, `esbuild`, `socket.io` or `tailwindcss`. `oxc-parser` and `magic-string` are optional peers loaded only by `@pikku/react-email/vite`, which names a missing one. Under `pikku dev` the app renders the built `dist/index.js` and imports it again when the watch build changed it, so an edit shows on the next send and dev is exactly what ships; there is no dev loader. The `pikku examples` emails import from `@pikku/react-email`. The components are the package's own API: `emailStyles` fails the build, with file and line, on a project file that imports `react-email` or `@react-email/*`.
- acccccf: `pikku-emails`: a `packages/emails` package exports `samples`, made-up data for each email that previews list and render the emails with, and its build keeps the last output while it runs (`emptyOutDir: false`), so the backend's types do not disappear during a rebuild.
- eee9de1: `pikku-emails` is split in two. `pikku-emails` keeps what does not depend on the renderer: what an email is in a Pikku app, sending through the email service and a provider, per-language wording and sample data. The new `pikku-react-email` holds the React part: the `packages/emails` package, writing an email with the components of `@pikku/react-email`, styles and the build plugin, the import contract, dev rendering and the samples file.
- 96bcdaf: `pikku all` builds a project's `packages/emails` with the package's own `build` script, renders every email with its `samples` in every language (a failure names the email and the language) and writes `.pikku/email/pikku-emails-meta.gen.json`: the emails, the keys of their sample data and the subject in each language. `pikku dev` runs the package's `watch` script beside the app, and `@pikku/react-email` ships `pikku-react-email watch` for it, so a project needs no dev or prebuild script of its own. The `pikku examples` emails register a sample.
- 32bc486: Add opt-in deterministic scrubbing, tool-free review, and agent middleware for untrusted text, HTML, and JSON. These filters reduce exposure to prompt injection; they do not replace permissions or approvals.
- 203e23c: Standalone deploys a server-rendered frontend. A `kind: "ssr"` frontend that sets `serve` is compiled into the binary: `dist/client/` is embedded, and every request no asset or wired route claims goes to the `fetch(request)` of the default export of `dist/server/server.js`, as TanStack Start builds it. `/api/*` stays the backend's, and a path not wired under `/api` is dispatched without the prefix. `PikkuBunServer` takes the handler as `frontendFetch`. Such a frontend can ship in a native app with `bundleServer`. Its `serve.urlPrefix` must be `/`, and `bundleServer` without `serve` is refused. A standalone redeploy no longer builds from the previous run's `-dist` output.

  `frontends.<name>.serve` also takes `true`, the same as `{}`.

- a1d8689: `pikku validate` now requires three more oxlint rules at `error` in every project, not only with `lint.strict`: `typescript/ban-ts-comment` (no `@ts-ignore` / `@ts-nocheck`, and `@ts-expect-error` only with a reason), `typescript/no-explicit-any`, and `unicorn/no-abusive-eslint-disable` (no `eslint-disable` / `oxlint-disable` comment that names no rule). A config without them reports `oxlint-rule-missing`, as does one that keeps a rule on with an option that lets the case through (`ts-ignore`/`ts-nocheck` other than `true`, `ts-expect-error: false`, `ignoreRestArgs: true`), an `overrides` entry that lowers one for any files (tests included), or a `plugins` list without `unicorn` (setting `plugins` replaces oxlint's defaults, and the rule silently drops out). Each use in the source is reported as `oxlint-typescript-ban-ts-comment`, `oxlint-typescript-no-explicit-any` or `oxlint-unicorn-no-abusive-eslint-disable`; generated output stays excluded. `pikku enable oxlint` and `create-pikku` write the rules and the plugin and remove the defeating options. The strict preset's `typescript/no-explicit-any` moves from `warn` to `error`. Existing apps: run `pikku enable oxlint`, then fix what `pikku validate` lists.

## 0.12.82

### Patch Changes

- 85c3ea6: Virtual users can be run from the admin addon, and a run now does what the person came to do.

  - `admin:runVirtualUser` and `admin:setVirtualUserSchedule` (scopes `admin:virtualUsers:run` and `admin:virtualUsers:schedule`) start and schedule runs with nothing generated: the declarations and environments are read from meta (`resolveDeclaredVirtualUsers`, `MetaService.getVirtualUserEnvironmentsMeta`). Production stays refused.
  - A run's goals are the virtual user's declared `goals` plus any given for that run. Goals are no longer derived from scenarios: `deriveIntents` and `intentsForVirtualUser` are removed.
  - Approval-gated functions are offered to a virtual user like any other. `--allow-approval` is removed from `pikku virtual-user run`.
  - The model is shown a whole response, up to 20,000 characters, instead of the record's 600-character excerpt.
  - Only `expose: true` agents are offered to a virtual user.
  - An addon always runs under the app's tracer, so a call into an addon stays in the caller's trace. The generated `pikkuAddonServices` forwards `tracer`.
  - A singleton-only function with no audit config still gets an `auditLog`.
  - `pikku dev` creates the virtual-user run and schedule stores whenever a database is configured.
  - A scenario step's `{ virtualUser: dana }` is read when `dana` was destructured from `virtualUsers` (`const { dana } = virtualUsers`), in both inspectors. It was read as naming nobody, so the scenario recorded no cast.

- d285dfc: The site capture lists a page that is only linked through another host of the
  site which moves to it.
- d285dfc: The site capture no longer lists a host that lands back on the captured site as
  one of the site's other apps.
- d285dfc: The site capture waits and asks again when a site answers 429 or 503, and keeps
  a sitemap page that stays refused, so a rate limit no longer drops pages.
- d285dfc: The site capture no longer reads an address a page's script puts together as a
  link.
- d285dfc: The site capture reads the parts of a sitemap index that are named with a query,
  as a Shopify shop's are, so their pages are no longer missing from the capture.
- 960c49a: The inspector records in each function's meta `throws`: every `new X(...)` of a `PikkuError` subclass in its own body, including one built in a factory such as `executeTakeFirstOrThrow(() => new X())`, with the status and message of its `addError` when the class is in the project. `errorsOfFunction` merges these with the declared `errors` and the 401 and 403 a session and permissions imply, so mocks can give one error example per class.
- 960c49a: `pikku dev` serves `/mock/<function>?scenario=&seed=&delay=`: a fake answer built from the function's output schema with json-schema-faker and faker (loaded on the first request, never in a production process or an app bundle). Scenarios are `healthy`, `empty`, `many`, one per error class the function can answer with, `error`, and any `.mocks/<function>/<name>.json`, which replaces the generated answer of that name. `delay` waits up to 60000 ms before any scenario.

  In a Vite dev build the generated `PikkuFetch` adds `window.name` to every call as `x-pikku-frame` when it is non-empty. `pikku dev` keeps a situation per frame (`PUT|GET|DELETE /mock/frames/<frame>`, `{ scenarios, delays }`, forgotten an hour after last use) and answers a `POST /rpc/<function>` that carries the header from the generator, before auth and the real function, when the frame's situation names the function or the function is declared `mock: true`. In `empty`, a count, total or size is 0.

  It is on by default and writes no file into the project: `pikku dev` registers the routes and the generated fetch client sends the frame header in a Vite dev build. `scaffold: { mock: false }` in `pikku.config.json` turns both off. `pikku serve` and a production process never register the routes either way.

  `GET /mock` on `pikku dev` lists the functions that have an output schema with their scenarios (kind, and status and message for each error class), for a canvas to build its picker from. The dev server also remembers which `/rpc/<name>` functions each frame has called (header present, mocked or real): `GET /mock/frames/<frame>` now returns `{ scenarios, delays, seen }`, `PUT` keeps `seen`, `DELETE` clears it.

  The generated `PikkuFetch` sends the frame header only for a window name the server accepts. The frame middleware and catalog only touch exposed functions (never `constructor` and the like), `PUT /mock/frames/<frame>` validates functions and scenarios (400), `GET` of an unknown frame answers 200 with empty fields, frames are evicted by last use, and parsed meta is cached by mtime. Generated arrays keep the schema's `minItems` and `maxItems`, `many` applies to the outermost array only, and the request echo fills top-level fields only.

  Addon functions are mocked like the project's own, under their rpc name (`studio:account`): listed in `GET /mock`, accepted by `PUT /mock/frames/<frame>` with their scenarios, answered on `/mock/<ns:fn>` and on a framed `/rpc/<ns:fn>` (`mock: true` ones with no situation entry), and recorded in `seen`. The addon and the `wireAddon` `expose` must both expose the function, and a `remote` addon still runs for real.

  A framed call through the function's own HTTP route (`GET /orders/42`, which is how the generated react-query hooks call it) is answered the same way as `/rpc/<name>`: the route is resolved with the real router to its function, the situation, `mock: true`, delay, `seen` and exposure rule apply, and the route params, query and body are the input. Streams, `returnsJSON: false`, XML routes, upgrades and event-stream requests are never mocked. A route that references an addon function (`ref('studio:account')`) is answered under `ns:fn`.

  Generated answers are built from the real one when `pikku dev` has seen it: a 2xx JSON body of an exposed function (framed or not, `/rpc` or its HTTP route, never a mocked answer) is kept in memory only (at most 200 KB each, 300 functions). `healthy` is that answer, `many` grows its lists to 50 items with distinct ids and names and the same enums and booleans, `empty` empties every list; a function not seen yet, or a real list that was empty, is generated from the schema as before. `GET /mock` adds `source: 'sample' | 'generated'` per function.

  A hand-written mock is now one file: `.mocks/<function>/<scenario>.json` is `{ state, default, status, delayMs, label, description, data }` with the answer in `data`, replacing the `<scenario>.json` and `<scenario>.meta.json` pair. `pikku mocks add`, `diff`, `sync`, the generated React Query mock client and the stub hooks read and write the single file; an old pair is no longer read.

  Mocks are for developer machines: `pikku dev` leaves them off when `PIKKU_ENV` names anything but a local environment, such as `staging`.

- d285dfc: The experimental harness declarations moved from `@pikku/core/harness` to a new
  package, `@pikku/harness` (AGPL-3.0-only). Change the import to
  `@pikku/harness` and install it as a dev dependency. `@pikku/core` no longer
  exports `./harness`, and its function meta type no longer declares `harness`,
  `failOn` or `writes`: read them through `HarnessFunctionMeta`.
- d285dfc: A site plan includes the pages and emails an addon's flow needs from the app.
- d285dfc: A site plan decides on an addon from its description and never plans a
  hand-written fallback beside it.
- d285dfc: A planned addon covers the owner's side too: no owner task is left to its Studio
  screen.
- d285dfc: A site plan searches the addon registry for features only, not for pages,
  content, forms or spam protection.
- d285dfc: A plan for an existing site searches the addon registry for each thing the site
  does that would need a backend of its own, and wires an addon that covers it.
- d285dfc: A planned addon is wired once, in the data change, with no stand-in functions
  for what it covers.
- d285dfc: The site study asks the owner only once `behaviour.json` is written.
- d285dfc: The site study asks which payment provider the owner uses when the site sells
  through its site builder's own checkout, even if the capture lists no provider.
- d285dfc: A plan for an existing site rebuilds a hosted form that collects the owner's own
  answers, whatever its answers hold, instead of leaving it as a link.
- d285dfc: A plan for an existing site keeps a linked document or spreadsheet as a link and
  asks about bringing it in, instead of building from contents it did not capture.
- d285dfc: A plan gives a list inside a record, such as price tiers, a table of its own:
  the CRUD backend has no JSON columns.
- d285dfc: A plan for an existing site asks about a password-protected page it could not
  see instead of promising to keep the old site's gate working.
- d285dfc: A plan never picks the database: the project already has one.
- d285dfc: `pikku changes file` refuses a site plan that lists the same page in two
  changes: neither could pass its page compare alone.
- d285dfc: A plan for an existing site builds nothing for a CMS's untouched sample content.
  It asks whether to keep it.
- d285dfc: A site plan asks where the content of a sampled template's other pages comes
  from.
- 0683677: Add `pikku scenario mutate`: mutation-tests a scenario suite by generating mutants with StrykerJS's instrumenter and running each one through codegen, tsc and the named scenarios.

  The compiled `pikku` binary now runs it, and the commands that start the CLI again (`pikku all` for a project with backends, `scenario run --spawn`, `pikku dev` with several backends) start the binary itself, not `process.argv[1]` or `npx pikku`. The binary can import the project it is run in.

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

- d285dfc: The site capture no longer opens a shop's bare cart page (`/cart`, `/basket`,
  `/warenkorb`, `/kasse`) or captures it as a page.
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

## 0.12.81

### Patch Changes

- c0af0b7: The planning and build skills say that records the owner or staff edit use the
  collection backend (`db/collections.ts`), what it cannot do, and that the app's `/admin`
  pages are still built by hand.

## 0.12.80

### Patch Changes

- 6f7b3a1: `pikkuAttentionFunc({ widget, every, func })` declares in a `*.attention.ts` file whether a widget of an addon's arranged screens needs a look. It runs as the workflow `attention.<widget>` (a retried get step, then a store step), stores every run per project and widget with `updatedAt`, and refreshes on its `every` schedule and on demand. `@pikku/core/attention-func` exports it with `getAttention` and `refreshAttention`; `@pikku/addon-admin` exposes both as `getAttention` and `refreshAttention` functions. `pikku all` refuses a `widget` that is not a slot of the plugin's own arranged screens, naming the plugin.
- ba070f5: The changes commands. `pikku changes next --merge-one` merges one finished changeset per call, so a merge lane can check the main branch after each merge. `pikku changes done` recognises the migrations of every Pikku project in the checkout (each `pikku.config.json` and its `rootDir`), not only a root `db/` folder. `pikku changes done --waive` is removed: whoever runs `done` (a builder too) could waive a phone width, so every width must now pass. `@pikku/cli/addon-support/changes` exposes what a build harness outside the CLI builds on: the local changes queue, the page reference and change plan helpers, the migration files, the tool runner (`runCli`, its process groups and locks, redaction, `HarnessInfraError`) and the runner's worktree, queue and merge pieces. The pikku-site-clone skill no longer offers `--waive`.
- 7f3f36d: The changes skill says that planning a brief which names an existing site includes the site study in the same turn: its capture and notes come before the one `pikku changes file`.
- 34929df: Experimental harness declarations: `pikkuHarness`, `pikkuHarnessGate` and `pikkuHarnessGateAgent` in `@pikku/core/harness`. Both inspector engines read them; `pikku all` writes `.pikku/harness/pikku-harness-meta.gen.json` and the `HarnessGateName` union, and refuses a harness that lists an undeclared gate (PKU157). Gates carry `harness: true`, `failOn` and `writes` in their function meta and are left out of the app's registrations, schema register and every deployment unit. Nothing runs a harness yet.
- d340ea3: Harness gates are declared. A `pikkuHarnessGate` gets `wire.gate` (`worktree`, `base`, `attempt`, `changeId`, the run's `input`, `scratch`, `signal`, `tool(name)` for a binary pinned for the run, and `runCli`) and may list the rules a person can waive (`waivable`). A gate that writes nothing keeps `writes: []` in its meta. PKU644 no longer reports a complex workflow, whose inline steps (a harness run's) are not in its graph. `pikku changes done` runs its check and page compare with the running CLI, asynchronously, and no environment variable turns them off (`PIKKU_CHANGES_CHECK_GATE`, `PIKKU_COMPARE_GATE` are gone). `pikku changes next` takes `--merge-one`, and `--no-merge` replaces `PIKKU_CHANGES_NO_MERGE`. The changes addon's source may not import `spawnSync`, `execSync` or `execFileSync` (oxlint).
- deeba40: Site archaeology: the study of a site lists every outside service it relies on with a decision to replace or keep it, and the content the owner changes over time. A clone's plan keeps that content in tables the data change creates, adds an owner area at `/admin` in the same app, and handles every outside service by a change.
- e8833c9: The site capture opens the first step of each flow a page starts (Book, Enroll, Get Tickets, Buy, Apply, Log In, Subscribe), read-only with every non-GET request held back, and records where it lands and what it asks for under `actions`; a page builder's form beside a real form is no longer missed, and a form every page shares is listed once with its pages. A site plan evidences a flow's first step, or a member area, by `behaviour:actions`.
- bc00784: `pikku ui pages capture` first records what every page relies on and does, once per page at 1440 px: outside hosts and what each loads, redirects, response headers, console messages and script errors, cookies by name and storage keys, loaded fonts and media, the accessibility tree, every form with its field types, options and the controls beside them, an empty submit held back so nothing is sent, and hover, focus, open and scroll states before and after with transitions and animations. It writes `<id>.behaviour.json` per page, opener pictures under `interactions/`, and `behaviour.json`, the site's summary with robots.txt. Site archaeology reads it into `forms.md`, `interactions.md` and `outside-services.md`, and a clone's plan carries the behaviour and the form fields into its changes.
- 7fb00af: The site capture reads a site's links eight at a time, so its page list is written in about a minute rather than several, and site archaeology says to run the capture in the background as written.
- c8c689b: The site capture opens a flow step a link leads to (a hosted form such as Google Forms) in the site's own language, from the page's `lang`, so its questions are recorded as the site's visitors read them.
- f551400: The site capture opens each embedded frame of a page where it is, read-only, and records under `frames` its title, text and choices, its forms and fields with an empty submit held back, and the hosts it loads from. A site plan evidences a form or flow inside an embedded service by `behaviour:frames`, not by a page fetched with curl.
- 5ab4a2b: A Google Form a page links to is captured in the site's own language: Google Forms picks its language from where the request comes from rather than Accept-Language, so the capture asks for it with `hl`.
- 46f1d45: The site capture lists a site's pages on the host its address lands on, so a bare domain that moves to `www` is no longer captured as a site with no pages, and the address it was given is always on the list.
- b05ea50: A flow step the site capture opens from a link loads as a visitor's page does, its own requests not held back (a hosted form or booking widget reads through POST requests), and is read once the document is in rather than after every request ends, so a Google Form that keeps a connection open is recorded with its fields.
- 1423c3d: The site capture never opens a link that would change a shop on the live site: cart and checkout paths and queries that add to or remove from a cart or wishlist (WooCommerce `?add-to-cart=`, `?remove_item=` and their kind) are recorded under `actions` as not opened, and are never captured as pages or opened as a sibling app.
- 502f4b0: The site capture's page list keeps only what answers with HTML on the site, so feeds, API answers and downloads are not captured as pages, and `behaviour.json` lists the files the pages link to for download.
- f3ec79d: The site capture's `payments` no longer counts a link to a provider's legal pages (a privacy policy or its terms) as a payment the site takes.
- 58f713a: The site capture lists the payment providers the site's own pages use under `payments` in `behaviour.json` (their links, and scripts or requests from the page itself, not from another provider's embedded frame), and keeps a CMS's own machinery (`/wp-json`, `/wp-content`, feeds) and files such as fonts and audio out of the page list.
- 6146371: A form field with no label of its own takes the question its group's heading asks (as in Google Forms), not its placeholder.
- 2a59ec4: The site capture reads a flow's first step, and each embedded frame, once it has settled (the network quiet, then its text and fields unchanged across two polls, at most ten seconds), so a booking step that loads its fields late is recorded with them; a link to a hosted form (Google Forms, Typeform, Tally, Jotform, Microsoft Forms) starts a flow whatever its words say.
- 80b0072: The site capture records the site's own other hosts it links to (an `app.` or `info.` sub-domain) under `siblings`, each with its first page opened once, read-only and without signing in; it never lists or opens a shop's cart and checkout links (`/buy/…`, `/checkout…`, `/cart/add…`); a template is a group of twenty or more alike pages and never a language version or a CMS's own pages; German flow words (Buchen, Anmelden, Bewerben…) start a flow; and a hosted form that reads its fields with a POST is recorded with them.
- db65b4c: `pikku ui pages capture` keeps every page in `pages.txt` but captures a template of many alike pages (every event, post or profile under one path) through three of them, listed in `templates.json`, so a site with hundreds of event pages is captured in minutes; a site plan names such a template by its pattern and count.
- bbd1c55: The site capture says how each form's empty submit was validated: in the page, by the server (not observable without sending the request it holds back), or not at all. A site plan's evidence for a route, form field, table, outside-service decision or interaction names a captured page, a `behaviour.json` key or a captured URL; a site note is context, never the only source.
- 6a1449a: `pikku changes file --plan` checks a site plan's evidence against the capture: every `page:`, `behaviour:` and `note:` citation must exist, no line rests on a note alone, every outside host and sibling app is named by a change, and no change captures the original again. The first failure refuses the filing with the exact list; a second is filed with what is still wrong as an open question in the first change. Before filing, site archaeology asks the person one question about the site's own other apps (default: out of scope, kept as links); the intake prompt allows that one question.
- 95e3680: A site plan keeps a checkout, booking or payment the original runs on a hosted service in place, linked from the rebuilt pages, until the person confirms what replaces it; no change removes a working purchase path before that.
- abcaf3c: A site plan names every captured page by its path in some change, language versions and template routes included, so its coverage of the original can be checked.
- cd12ad2: Planning from a site's notes: the rebuilt site does what the original does, so what only a policy text or a service's name suggests is an open question, not a change, route, table or email; every outside service and every outside host the capture saw is named by a change with a replace or keep decision; the domain move is an open question in the data change; and no capture change is filed when the capture is already there.

  Every change of a site's plan ends with an `Evidence:` list naming, per feature, the captured page, `behaviour.json` key, site note or captured URL it rests on; a feature with no source is an open question.

- 02890dd: When the capture shows the site takes payments, the site study asks which payment provider the owner uses, in the same single question as the site's other apps. Stripe is planned on `@pikku/addon-commerce-stripe`, another provider on an existing addon or one generated from its OpenAPI document, and no answer keeps the existing checkout; in every case the existing checkout stays until the owner confirms its replacement.
- b804b71: A site plan for a site that itself sells through Stripe wires `@pikku/addon-commerce-stripe` for one-off purchases instead of designing its own cart, orders and checkout, keeps the existing checkout until the owner has connected Stripe, and depends on a release of the addon that declares its tables in `db/tables.ts`; Stripe seen only inside another provider's embed keeps that provider, and recurring payments are an open question naming better-auth's Stripe plugin.
- fdca6f2: `pikku db generate` renames a table the way it renames a column. Declare the table under its new name with `renamedFrom: 'old_name'` and `generate` writes the engine's table rename instead of a create and an approved drop, so the rows stay. The indexes, keys and `onUpdate` triggers the engine names after the table are renamed with it, and a foreign key in another table follows the new name. It refuses, naming the table, when the migrations hold neither the old table nor the new one, when they hold both, on a `declareOnly` table, and when two tables are renamed from one name.
- aaad408: Contributors are removed, with `@pikku/core/contributors`, `wireAddon({ contributors })`, the contributors command and config keys, and a deploy provider's `contributorSupport`. Services are ordinary code in three layers: a host's platform services (`createPlatformServices`, named by a deploy provider's `platformServicesModule(ctx)` or by `--platform-services`), `pikkuServices` and `pikkuWireServices`. Only the platform layer receives the raw environment. A `kysely` the platform module returns gets the app's column coercion map. See docs/MIGRATION.md.

## 0.12.79

### Patch Changes

- dd0a6f0: An addon declares its tables with `defineTables` in its own `db/tables.ts`, and `pikku db export` publishes the declaration as JSON instead of SQL per dialect (no database or `db.mysqlUrl` needed). The app's `pikku db generate` merges each wired addon's declaration with `db/tables.ts` and plans it once, so addon tables get derived SQL, annotations, constraints and approval-gated drops and renames. Table names need the addon's wired prefix, a name declared twice is refused, and an old SQL-per-dialect artifact is refused with "rebuild or upgrade the addon". `db migrate`, `check`, `codegen` and `reset` now read the wired addons through the inspector. See docs/MIGRATION.md.
- 153bfcd: `pikku addons search` (registry and OpenAPI catalogue), `pikku import n8n --setup`, wired addons and agents in `pikku meta`, a clearer `workflow.do` type-error hint, openapi addon generation fixes, and the skills and guides that go with them.
- f6b1b1f: `pikku changes file --plan <file.json>` (or `--plan -` for stdin) files a whole plan in one call: an array of `{ ref, title, body, specialist, dependsOn }`. The plan is checked whole and refused with every problem named (unknown or duplicate refs, cycles, a missing specialist, a body with no "done when"/"you can" outcome, a first change that is not the data change every other one depends on, frontend changes with no `mock: true` functions or reason for none, any other field such as a question), or filed whole, each `dependsOn` ref becoming the real id. The intake route of `pikku changes next --prompt` and the pikku-changes skill now file with `--plan` and no longer tell the intake agent to `ask`.
- ac8a106: `pikku changes done` refuses a change that touched pages of a site rebuilt from a reference. When the project has `artifacts/references/<site>/` screenshots and the change set (diffed against the nearest branch point) touched route files of reference pages, `done` needs `<outDir>/pages/compare/<app>/report.json` taken at HEAD with no uncommitted frontend changes, covering every touched page at every reference width, none MISSING, each within `pagesCompare.threshold` in pikku.config.json (default 40%). The refusal names the worst pages and widths with their numbers, the diff images, the widths with no report entry and the `pikku ui pages compare --page <ids>` to run. `--waive "<reason>"` (at least 10 characters) finishes anyway and puts the reason in the done note; `PIKKU_COMPARE_GATE=off` turns the gate off. `report.json` now carries `gitSha`, `dirty` and `generatedAt`, and its default directory is `<outDir>/pages/compare/<app>` (it was joined under the project root twice). `pikku ui pages compare` no longer needs `--baseUrl`: it uses the frontend's dev server from `frontends.<name>.dev`, starting it from the app directory when nothing answers on its port and stopping only what it started; the API is not started, and the output says when it did not answer. `@pikku/cli/addon-support/pages` exposes route discovery and reference reading to addons. The pikku-site-clone and pikku-changes skills say a page change is done only when the compare passes, how to read the diff, and when to waive.
- d50b032: The clone and site-conversion workflow (planning a clone, new pages, pages that share a template, the page done-gate) moves from the pikku-changes skill into pikku-site-clone, so pikku-changes stays generic.
- 5bee160: Add `addGlobalRateLimiter({ limit, windowMs, ipHeader?, onStoreError? })` to `@pikku/core/middleware`, which limits every external HTTP route and MCP tool per caller. A function's own `rateLimit` replaces the global limit, `rateLimit: false` exempts it, and a `wireHTTP` route can carry its own, which wins. `trustedProxies` says how many entries of a forwarded list your proxies appended; the list is read from the right. The generated unit-to-unit routes (`/mesh/rpc/:rpcName`, `/__pikku/queue-job`, `/__pikku/scheduler-job`) are exempt. Internal rpc, queue and workflow calls are never counted. The check runs before auth and validation and answers 429 with `Retry-After`; a limit with no `rateLimitService` answers 500, and a failing store answers 503 unless `onStoreError` is `'allow'`. `TooManyRequestsError` carries an MCP error code. The skills no longer document a `rateLimit` middleware that never existed.
- b3147f3: `pikku ui pages compare` compares style as well as pixels: where the reference has `<id>-<width>.style.json` (written by the pikku-site-clone capture), it reads the same summary from our page (page background, header height and background, h1/h2/h3, first paragraph and primary button: size, weight, colour, alignment, font, background; text column width) and prints up to six differences that matter per page, worst first, in plain words (`h1: original 56px 700 #a3132f center; yours 40px 300 #111111 left`), also in report.json rows as `styles`. Reference ids `home` and `index` map to `/`, and the default output directory is `artifacts/compare/<app>`. The capture dismisses cookie/consent banners, loads lazy sections by scrolling slowly and forcing lazy pictures, and photographs phone widths with an iPhone Safari user agent (isMobile, hasTouch), zoomed to the phone width when the mobile page lays itself out narrower. `pikku changes done` accepts `--waive` only for phone widths (under 1000 px) with a reason of 30+ characters; a desktop width over the threshold is refused with its numbers and style differences. The gate reads the report from `artifacts/compare/<app>` and still from `.pikku/pages/compare/<app>`. The pikku-site-clone and pikku-changes skills say to fix the style lines first, open the diff of the worst page, and waive only phone widths.
- 0ba69e8: `pikku ui pages compare --reference <dir> --baseUrl <url>` compares a frontend's pages with reference screenshots named `<id>-<width>.jpg|png` (a pikku-site-clone capture): each page is photographed at each width found in the reference (or `--widths`), both images are scaled to one width and aligned at the top, and `<id>-<width>.diff.png` (reference | changed pixels in red | ours) and `report.json` are written to `--out` (default `<outDir>/pages/compare/<app>`). It reports the changed-pixel share, the page heights and their difference, and, where the reference has a `<id>-<width>.layout.json`, the capture script's section differences, worst first. A reference page with no route (index is `/`, `<id>` is `/<id>`, or `map.json`/`--map`) or a 404 is MISSING. `--threshold <percent>` exits non-zero when a page is over it or missing. Images are decoded with `pngjs` and `jpeg-js`. `screenshotPages` takes a `width` and an `inspect(page)` hook. The pikku-site-clone skill keeps its capture in `artifacts/references/<site>/` (site = the host name) and compares after every page with `pikku ui pages compare`.
- a6bddc8: New `pikku-addon-screens` skill: building an addon that ships a Studio screen, with a copy-ready addon template and a reference for how the Studio host mounts screens.

## 0.12.78

### Patch Changes

- dd0a6f0: An addon declares its tables with `defineTables` in its own `db/tables.ts`, and `pikku db export` publishes the declaration as JSON instead of SQL per dialect (no database or `db.mysqlUrl` needed). The app's `pikku db generate` merges each wired addon's declaration with `db/tables.ts` and plans it once, so addon tables get derived SQL, annotations, constraints and approval-gated drops and renames. Table names need the addon's wired prefix, a name declared twice is refused, and an old SQL-per-dialect artifact is refused with "rebuild or upgrade the addon". `db migrate`, `check`, `codegen` and `reset` now read the wired addons through the inspector. See docs/MIGRATION.md.
- bdf19ed: Document `wireContributors` and `platform.provider` in the pikku-addon and pikku-build skills.
- f6753b2: A Pikku `wire*` call (`wireHTTP`, `wireChannel`, `wireContributors`, `wireAddon`, `wireRemoteAddon` and the rest) inside a function is now a critical diagnostic, PKU367. Calls at the top level of a file are unchanged. Move the call out of the function; a wiring that depends on a name only a function knows has to be declared once per name instead.

## 0.12.77

### Patch Changes

- ab60937: Add an optional `AuditService.verify()` for tamper evidence, and surface it as an optional `intact` field on `admin:getAudits`. Absent when the sink does not implement `verify`.
- 04a22b1: `authBearer` accepts an optional `verify(token, services)` hook for opaque, hashed or revocable tokens. A `null` result or a throw answers 401 (fail closed). Existing JWT and static-token modes are unchanged.
- 353bc05: Column constraints in `db/tables.ts` are real. `enum`, `min`, `max`, `minLength` and `maxLength` always reach the generated zod schema, the generated union types and `pikku meta db` / the console schema, and `pattern` reaches zod only. On Postgres and MySQL they also become named inline `CHECK`s on new tables, new columns and existing columns, and the introspectors read checks back on postgres, sqlite and MySQL. Check names are `<table>_<column>_<hash>_<kind>_check`, the hash being of the table and column pair so two tables never collide (MySQL keeps check names schema-wide); a name too long for the engine has its readable front cut and keeps the hash and the ending. The scheme is unreleased, so no deployed names change. MySQL checks are read back as a real MySQL 8.4 stores them (introducers, escapes), a `NOT ENFORCED` check is read as not enforcing, and MariaDB is refused before anything runs against it.

  SQLite gets no generated `CHECK`: it cannot change one without rebuilding the table, so the constraints there are validation only. `pikku db generate` and `pikku db check` print one notice listing each declared constraint with the `CHECK` to add in a hand-written migration, suppressible with `validate.rules["db-sqlite-unenforced-constraints"] = "off"`. A `CHECK` written by hand in a sqlite migration is left alone and still types the column, and the notice leaves out any constraint such a check already enforces.

  Adding, changing or removing a constraint on an existing Postgres or MySQL column is written instead of refused: `ADD`/`DROP CONSTRAINT` on postgres and `ADD CONSTRAINT`/`DROP CHECK` on MySQL 8.0.16+ (older servers, MariaDB and Aurora 2.x are refused up front; Aurora 3.x is accepted), each added check carrying a `-- pikku:check-probe` line that `migrate` runs against the live rows first, through `checkProbeHook` (the MySQL probe is bounded by `max_execution_time`). `migrate` now refuses a pending migration marked `-- pikku:destructive` unless `allowDestructive` is given (`pikku db migrate --allowDestructive`, the standalone bundle's `db migrate --allow-destructive`); `pikku ci` passes it only when its worktree's database is its own (a SQLite file or embedded Postgres inside the worktree) or when `pikku ci --allowDestructive` says so; a worktree that points at a local server does not get it. A generated check the declaration no longer wants is recognised by its name shape (`<...>_<8hex>_<kind>_check`) and dropped even after a hand rename of its table or column, and `db check` reports it as stale; check names are cut by code point to fit the engine. The probe scan also detects `REPLACE`, `CALL`, `COPY ... FROM`, `DO` blocks and `EXPLAIN ANALYZE` of a data change. On bun, `exec` now runs each sqlite statement on its own with a sqlite-specific splitter, because bun:sqlite drops a statement's error whenever anything follows it, which let a failed migration be recorded as applied.

  A declared constraint is enforced at runtime only where a function uses the generated zod (`<Table>InsertZ`, `PatchZ`, `Z`) as its `input`; a Kysely write that skips such a function is guarded only by the DB `CHECK`s on Postgres and MySQL, and on SQLite not at all. Whole-number columns (`integer`, `bigint`, `smallint`, `serial`) are now generated as `z.number().int()`. When a declared `enum` differs from the enum the database holds, the generated union follows the declaration and codegen warns once per column (`PKU488`; on SQLite the advice is to add the `CHECK` by hand, since generate writes none there). A declaration that has both an `enum` and a `pattern`, or a numeric or text `default` its own min/max/length bounds reject, is refused when the file loads; this replaces the database silently winning.

- 17d754e: `pikku db generate` writes a `DROP COLUMN` or `DROP TABLE` for a column or recorded table that left `db/tables.ts`, once a person approves: on a terminal it lists each drop and asks, anywhere else it refuses until `--allowDestructive` is given. Every drop is marked `-- pikku:destructive` and written in its own file after the additions, so `pikku db migrate` stops on it again until it is given `--allowDestructive`. A drop is rehearsed first and never `CASCADE`: one the engine refuses (a column a sqlite `UNIQUE` key holds, a table another table references) is refused with the engine's reason. `renamedFrom: 'old_name'` on a column writes `RENAME COLUMN` and keeps the rows, with no approval; delete it once applied. On Postgres and MySQL a renamed column's generated checks are dropped before the rename and re-added in the next file, because MySQL refuses to rename a column a `CHECK` uses. `renamedFrom` is refused on a column in a key, an index or a reference. A table rename is not supported, and a changed column type or `NOT NULL` on an existing column is still refused. Breaking behaviour is documented in `docs/MIGRATION.md`.
- 9eb082a: Review follow-ups for the plain table declaration: `compileTables` no longer emits `declareOnly` tables, the type check no longer lets `timestamp[]` pass as `timestamp` or `interval` as an integer, a non-boolean `declareOnly` is refused, `pikku db generate` writes nothing when `db/annotations.ts` still exists, and the MIGRATION guide and build skill snippets are corrected.
- 83e1d1f: `VIRTUAL_USER_VERIFY_KEY` accepts a single key (unchanged) or a JSON list of `{ kid, publicKey }`, so a stage can hold more than one virtual user statement key. `pikkuVirtualUser({ verifyKey })` and `JoseVirtualUserStatementVerifier` take the same union; a statement naming a `kid` is checked against that key only (unknown `kid` rejected), one without a `kid` is tried against each key. New statements carry a `kid` (the RFC 7638 thumbprint, `okpThumbprint` in `@pikku/core/services`). A malformed verify key now stops the app at start-up rather than failing each sign-in. `signVirtualUserStatement` takes an optional precomputed `kid`; `resolveStatementMint` computes it. `rsaThumbprint` is exported too.

## 0.12.76

### Patch Changes

- 9ab1468: Better Auth's tables and the runtime's secret columns now carry built-in column annotations, so `pikku db migrate` brands them without a `db/tables.ts` entry: `user.email` is `pii` with `format: 'email'`, `session.token`, `account.access_token`, `refresh_token`, `id_token` and `verification.value` are `secret` with `form: 'plain'`, `account.password` is `secret` with `form: 'hashed'`, `session.ip_address` is `pii`, and the `secrets` and `credentials` ciphertext columns are `secret` with `form: 'plain'`. A project's own annotation on a column replaces the built-in one. See docs/MIGRATION.md for what apps see.
- 5679af0: Breaking: `db/annotations.ts` is removed. Column annotations (`security`, `form`, `keyId`, `classification`, `kind`, `tsType`, `format`, `description`) are declared only on the columns in `db/tables.ts`; a table the migrations create is declared `declareOnly: true`. `pikku db migrate`, `generate`, `check` and `pikku validate` refuse a project that still has `db/annotations.ts`, pointing at docs/MIGRATION.md. `pikku db annotate`, `.pikku/db/classification-map.gen.d.ts` and `DbClassificationMap` are gone. `db/annotations.gen.json` is still written, now from the declaration alone, and removed when there is no `db/tables.ts`. The PKU910 hint, error messages, docs and skills name the column in `db/tables.ts`.

## 0.12.75

### Patch Changes

- 5181138: Agent approvals expire. A run suspended for an approval or a credential stamps `expiresAt` on each `PendingApproval`, from the agent's new `approvalTtlMs` (a finite number above zero; `addAgent` refuses anything else) or `DEFAULT_AGENT_APPROVAL_TTL_MS`, 10 minutes. `resumeAgent`, `resumeAgentSync` and `approveAgent` refuse an expired approval with a `GoneError` (410) before claiming it or calling the tool or the model, and fail the run with `errorMessage: 'approval expired'`; a delegating parent run fails with its sub-agent. Every store also refuses an expired approval in `resolveApproval`. An approval with no expiry, including any saved before this release, is refused.

  `@pikku/kysely`: `agentToolCall` gains a nullable `approvalExpiresAt bigint` column; run `pikku db generate` then `pikku db migrate`. `KyselyAgentRunStateService` now reads its JSON columns through a serializing plugin (SQLite, D1), compares its claim as text so the compare-and-swap matches there, and creates run ids that fit the `varchar(36)` column on Postgres.

- b8f3da8: `safeFetch` no longer lets an `allowedHosts` match skip its private-address and DNS checks: they run on every hop unless the host matches the new `privateHosts` option, so an allowlisted name resolving to `10.0.0.1` or `169.254.169.254` is refused. `allowedHosts` and secret `allowedHosts` share a new matcher (`hostMatches`, `validateHostPattern` in `@pikku/core/safe-fetch`) with `host:port` and a single leading `*.` wildcard (at least two labels, never over an IP). New `safeFetch` options `fetch` (injected transport), `allowHttp` (which hosts may use plain `http:`) and `caller` (named in refusals). Refusals throw `NetworkHostNotAllowedError` (`host`, `reason`: `not-declared` | `private-address` | `scheme` | `redirect`), whose message names hosts only. `config.webhook.privateHosts` lets webhook delivery reach an internal receiver.

  Breaking: a private host listed only in `allowedHosts` (webhook config, `voiceInput` `allowedAudioHosts`, `safeDownload`) is now refused; invalid `allowedHosts` entries throw. See docs/MIGRATION.md.

- b829a15: `definePlugin` takes optional `widgets`, `things` and `arrangedScreens`: an addon's own widgets, cards it can open beside a screen, and screens Studio lays out from widgets fed by a `source` function. A `source` or action `run` names a function of the addon or a project RPC (`'console:listAgents'`). Sources return data only (`variant`, `values`); the words are message keys declared per variant in `copy`. Actions take `label`, `confirm` and `destructive` (which requires `confirm`); arranged screens take `redirect` and `poll`. `pikku all` writes `#pikku/addon/screens` for an addon: `definePlugin` typed against its functions and `messages/en.json` keys, so a wrong `source`, `from`, variant or key fails tsc; core widgets are typed through `WidgetRegistry`, an empty interface Studio fills by augmentation. The inspectors read the new fields statically (PKU345, PKU357, PKU358 cover them), the screens meta and the host's installed addons carry them, and `ui: true` accepts an addon declaring only these. Copy entries nest (numeric names place list items), a value naming a variant is worded by its `$`, and a head's or slot's `figures` are worded by `{ label, note?, value? }`; an action's `run` may be `go:/<path>`. The inspectors follow same-file top-level `const`s and their spreads (not calls or imports), and PKU358 checks nested, `$` and figure keys. The host's `installedAddons` carries widgets, things, arranged screens and their actions as records keyed by id. Nothing existing changes; see docs/MIGRATION.md.

## 0.12.74

### Patch Changes

- de7d8cf: Adds a `Tracer` service and one span per function invocation; removes the `telemetryOuter` and `telemetryInner` middleware.

  `singletonServices.tracer` (optional, `Tracer` from `@pikku/core/trace`) receives a span for every invocation, opened by the function runner from the ids already on `wire.trace` and ended in the runner's `finally` with the outcome. Attributes are a fixed allow-list of framework facts; errors are redacted to class and message with no stack; a tracer that throws is disabled for the process and never changes the function's result or error. With no tracer nothing is recorded (`NOOP_TRACER`). `@pikku/core/testing` gains `RecordingTracer`.

  `telemetryOuter` and `telemetryInner` (and the `__pikku_telemetry` log lines they wrote) are removed from `@pikku/core/middleware`; see `docs/MIGRATION.md`.

## 0.12.73

### Patch Changes

- aec7907: The skills name the per-backend SDK (`@sdk/<backend>` over `.pikku/sdk/<backend>/exposed/`) instead of the removed `clientFiles` paths, and show `environments` as backends and frontends. Breaking changes are in docs/MIGRATION.md.
- 7ff1d77: Delete everything deprecated, with no shims: the `@pikku/ai-voice` and `@pikku/openapi-to-zod-schema` packages (use `@pikku/core/agent` and `@pikku/openapi-parser`), the `pikkuStudio` alias (use `definePlugin`), the `PikkuTaskScheduler` alias (use `InMemorySchedulerService`), the `pikku semver` command (use `pikku release diff` / `pikku release snapshot`), the unprefixed local-content read fallback (files must live under `private/` or `public/`; `resolveContentRequestTarget` drops its `mode` argument), the legacy `security: 'encrypted'` column annotation (use `security: 'secret'` with `form: 'wrapped'`), and the validator checks for the removed `ban()`/`virtualUser()` aliases and the dead Next.js client.
- a028d3e: `pikku validate` requires two more code-policy rules in the app's oxlint, and `lint.enforceVariablesService` moves to a stricter rule. `lint.enforceSupervisor` (default `error`) forbids `child_process`, `execa`, `cross-spawn`, `shelljs` and `Bun.spawn` / `Bun.spawnSync` / `Bun.$`. `lint.enforceCliCommands` (default `error`) forbids `process.argv`, `Bun.argv`, `Deno.args`, `commander`, `yargs`, `minimist` and `parseArgs` from `node:util`. `lint.enforceContentService` also covers `fs-extra` and `graceful-fs`. `lint.enforceVariablesService` now requires `no-restricted-properties` on `process.env` instead of `node/no-process-env`, so `{ ...process.env }`, `const { env } = process` and `globalThis.process.env` (also through `global` and `self`, and for `Bun` and `Deno`) are reported; a config that only has the node rule fails with `oxlint-enforce-variables-service`. Run `pikku enable oxlint` to add the entries; it also writes an `overrides` entry that turns the rules off for `start.ts`, `server.ts`, `bin/`, `scripts/` and tests, and `create-pikku` writes the same config. One line is exempted with `// oxlint-disable-next-line <rule> -- reason`. The keys apply to apps and addons, not library packages. See `docs/MIGRATION.md`.
- 70e4eee: Add an opt-in strict oxlint preset and `mapConcurrent`. `pikku enable oxlint --strict` merges the preset (built-in oxlint rules: `typescript/no-floating-promises`, `await-thenable`, `only-throw-error`, `eqeqeq`, `import/no-cycle` and others at `error`; `no-await-in-loop`, `no-console`, `no-explicit-any` and others at `warn`) and sets `lint.strict` in `pikku.config.json`; while it is true `pikku validate` reports `oxlint-strict` when the config lacks it. It adds overrides that turn `no-await-in-loop` off in `**/*.workflow.ts` and `typescript/no-floating-promises` off in `*.assert.ts`, `*.verify.ts`, `*.test.*` and `*.spec.*`. `@pikku/core/utils` exports `mapConcurrent(items, fn, { concurrency, signal? })` (in input order, fails fast, abortable); do not use it inside a `pikkuWorkflowFunc` body. Nothing changes unless `lint.strict` is set. See `docs/MIGRATION.md`.
- 7763691: A `pikkuWorkflowFunc` body that uses a construct the workflow graph cannot show now fails with `PKU641` instead of being dropped from the graph while still running on replay. Newly rejected: `forEach`, `reduce` and a bare `map` that wraps workflow calls or stands as a statement, ternary expressions (use `if`/`else`), a `Promise.all(x.map(...))` that does not match the parallel fanout shape (the message says which part did not), and what replay would repeat: `Date.now()`, `new Date()`, `Math.random()`, `crypto.randomUUID()` and `await` of a call that is not a workflow step. `for..of` and `Promise.all(items.map(...))` stay valid, and `pikkuWorkflowComplexFunc` and scenarios are unchanged. The `online-shop` checkout and the field-service quote approval and a few verifier workflows were rewritten to match. See `docs/MIGRATION.md`.

## 0.12.72

### Patch Changes

- be90d6c: `pikku doc content` prints one whole upload from a compiled app, and a new `pikku-content` skill holds the rules around it. `content.getUploadURL` now returns `fileKey`, relative to the bucket, instead of `assetKey`. `uploadFile` on the fetch client takes and returns `fileKey`, resolves a relative `uploadUrl` against the server URL and uses the configured `fetch`. See `docs/MIGRATION.md`.
- 502ad55: A `pikkuPermission` that never uses its `data` argument is now reported as PKU586, because it should have been a `pikkuAuth`. It is a warning, and a critical under `pikku all --strict-meta` and `pikku validate --strict --codegen`, which now runs codegen with `--strict-meta`. The inspector reads these cases, and anything that cannot be determined is left alone. `pikku doc PKU586` explains it. `pikku new permission` now scaffolds a `pikkuAuth`. See docs/MIGRATION.md.
- 54173f6: `pikkuPermission` now refuses a call with no session without running the check, like `pikkuAuth`, so `session` is always defined inside a check. `skipWithoutSession: true` on either makes the check pass with no session instead, and the function decides what that caller may see. A check without it on a sessionless function, directly or as a global permission, is now the error PKU587. `pikku doc PKU587` explains it. See docs/MIGRATION.md.
- 81ff938: Add `pikku graph <functionId>`, which joins the generated meta for one function: the routes, channels, schedulers, queues, triggers, MCP and CLI wirings, workflow steps, agent tools and functions that call it, what it invokes or starts, and the permissions and middleware that gate it. Add `--json` for the full record. The output has no `unresolved` section: the build refuses what would hide an edge, and the command prints nothing but the graph on stdout (no banner). An unknown id lists near matches.

  The inspectors (Go and Rust) now fail the build on four code gaps, all critical with no opt-out. `PKU941`: `rpc.invoke`, `rpc.mesh` and `rpc.startWorkflow` with a computed name (it was a warning; a `const` string literal is accepted). `PKU942`: handing the wire itself (`wire`, `rpc`, `http`, `channel`, `queue` and the other capability members, matched by symbol) to a function declared outside the handler, as an argument to a call or `new`. Closures that only call the wire, functions declared inside the handler, data read from a wire, and callees declared in a `@pikku/*` package are allowed. `PKU943`: a computed rpc name in `workflow.do` or `workflow.expectEventually`. `PKU944`: an `invokes` or `startsWorkflows` name that is not a function, workflow or wired addon function. See `docs/MIGRATION.md`.

## 0.12.71

### Patch Changes

- 8b261d4: An app can declare its tables and their annotations in `db/tables.ts` with `defineTables`, and `pikku db generate` writes the SQL. It adds new tables, columns and indexes, adopts tables the migrations already create, and refuses a drop, a rename or a changed column with the reason, writing nothing. `pikku db migrate` and `pikku db check` stop when the declaration is ahead of the migrations. New `pikku meta db`, and a `db` block in `pikku meta context`, say where tables are declared. Opt-in by the presence of the file; an app with hand-written migrations is unchanged. See docs/db-tables.md and docs/MIGRATION.md.
- 2a90c35: `pikku doc` answers error codes (`pikku doc PKU641`), and documents answering and listing workflow approvals and how `workflow.do` is typed. `#pikku/workflow` re-exports `WorkflowService` and `WorkflowRunService`.
- d961a19: Skills cut calls the build agent wastes: `pikku-meta` says never to run bare `pikku meta` and how to read `pikku meta context --json` with `jq`, names which `meta` subcommands exist in the current release, `pikku-build` says to write early, run `pikku validate` once and filter it to the files touched, and `pikku-agent` says `usePikkuAgent` needs no proof from `node_modules`.
- b7aecf3: `pikku-meta` and `pikku-build` start from `pikku meta context` (a short map) and `pikku meta grep`, and name `screens`, `services`, `emails` and `db <table>` now that the CLI has them; bare `pikku meta` only lists the subcommands. `pikku-i18n` points at `pikku i18n key` and triggers when rewording a label.

## 0.12.70

### Patch Changes

- da0e253: Adds `pikku-analytics` and `pikku-flags`, for what `pikku doc` cannot say: measure outcomes where the result is known, keep identity out of props, put the real flag check on the server, and what "turn X off for now" means.
- da1267e: Skill descriptions are now one or two plain lines, because a harness puts every description in every system prompt: 34 skills went from 20,594 to about 6,460 characters. The `pikku-agent`, `pikku-workflow`, `pikku-emails`, `pikku-list-query`, `pikku-permissions`, `pikku-build` and `pikku-i18n` bodies are shorter with their rules kept; approval-gate enforcement detail for `pikku-workflow` moved to `references/workflow-reference.md`. `pikku-agent` gains a rule: never call a model or model SDK directly, all AI goes through `pikkuAgent` and its runner so the console can show it, and an owner who asks to skip that hears what they lose and confirms first.

  Skills now read as design guidelines: what to reach for, the rules, one `pikku doc a b c` line for how to call it, and a short "Not in `pikku doc` yet" list for what the doc does not print. `pikku-workflow`, `pikku-addon`, `pikku-middleware`, `pikku-scenario` and `pikku-list-query` lost the code samples and option lists `pikku doc` already prints, with every rule, failure mode and security point kept. `pikku-permissions`, `pikku-wiring`, `pikku-concepts`, `pikku-auth`, `pikku-agent` and `pikku-services` gain exact `pikku doc` lines.

- 9fa3c58: Adds the `pikku-content` skill: how a file reaches storage and comes back, with what the browser sends, why the key is saved rather than the URL, and why the function handing out a read URL carries the permission. Work that mentions uploads, files, photos, documents, attachments or PDFs now predicts it.
- 3739928: `pikku dev` without `--port` now listens on the port in the local environment's `apiUrl` (the non-production loopback environment, `local` preferred), falling back to 3000; an explicit `--port` still wins and a non-numeric one is refused. The `pikku` bin re-runs itself on bun when Node is older than 24 (which has no `node:sqlite`), and exits with a message naming both fixes when bun is not installed, so `bunx --bun` is no longer needed. The starter's `scripts/dev.mjs` is gone: its `dev` script is plain `pikku dev`, which already loads `.env`, generates the local secrets and starts every frontend. Behaviour change for a project whose local `apiUrl` names a port other than 3000 and that ran `pikku dev` without `--port`: it now binds the apiUrl's port.
- df5ed76: Add pikku-review: a per-function adversarial review with gold, fix or bug verdicts, a question list per kind of bug, and a way to test a reviewer.
- 09e3943: Skills drop syntax `pikku doc` now prints and point at the exact one-call `pikku doc` line, keeping the rules and failure modes. `pikku-emails` now sends through `emailService`, the real service name.
- a0534a8: The `pikku-workflow` skill now says anything started by a trigger (a schedule, an event, a webhook, a form submit that kicks off background work) is a workflow, even with a single step. The trigger starts it and the work is its steps. On-screen request/response functions stay plain functions, and a workflow is never moved to a queue worker without the owner deciding. This replaces the old "one durable step is a queue worker" rule.

## 0.12.69

### Patch Changes

- dc39996: Add `pikku app build`, which runs each deployed frontend's own `build` script in its directory, side by side, and exits non-zero if any app fails.
- 23de209: `pikku audit` gains `--fail-on <severity>` and `--baseline <audit.json>`. With `--fail-on`, an advisory at or above that severity that the baseline does not list fails the run, and so does an audit that could not produce a report.
- 67c83ff: Add `pikku ci`: bootstrap, local `db migrate`, `emails generate`, `all`, `validate` beside `audit --failOn high`, tests and app builds as one non-interactive workflow that stops at the first failed step. `-p <provider>` runs it in a throwaway git worktree of the commit, removes the console scaffold and produces a deploy plan; `--deploy` applies that plan; on Cloudflare it first needs `--secretsSet` and `--migrationsApplied` to confirm what the adapter cannot do itself. With `--json`, CLI workflows stream `workflow.step.*` events.
- c9850cc: `pikku dev` without `--port` now listens on the port in the local environment's `apiUrl` (the non-production loopback environment, `local` preferred), falling back to 3000; an explicit `--port` still wins and a non-numeric one is refused. The `pikku` bin re-runs itself on bun when Node is older than 24 (which has no `node:sqlite`), and exits with a message naming both fixes when bun is not installed, so `bunx --bun` is no longer needed. The starter's `scripts/dev.mjs` is gone: its `dev` script is plain `pikku dev`, which already loads `.env`, generates the local secrets and starts every frontend. Behaviour change for a project whose local `apiUrl` names a port other than 3000 and that ran `pikku dev` without `--port`: it now binds the apiUrl's port.
- a679e5d: `pikku verify` is merged into `pikku validate`, which now runs the type-check and correctness checks, skips codegen unless `--codegen` is passed, and exits non-zero on any error. The `pikku verify` command is gone; `runVerify`, `VerifyService` and the recorded results stay. See MIGRATION.md.

## 0.12.68

### Patch Changes

- d7b030d: Fix the generated client's `agent.stream`, which parsed the event stream as JSON and resolved `undefined` once the run ended. It is now an async iterable of the run's AG-UI events, read by `CorePikkuFetch.agentStream`, and a `RUN_ERROR` throws a `PikkuAgentStreamError` instead of vanishing. `subscribeToSSE` shares the same frame reader (`readServerEvents`). `agent.run` and `agent.approve` are typed per agent and resolve to `status: 'suspended'` with `pendingApprovals` when a tool needs approval. `usePikkuAgent` passes all three through, typed; the generated React Query file registers the app's agents, so an unknown agent name is a type error. Breaking: `usePikkuAgent` no longer takes an `RPC` type argument — see docs/MIGRATION.md.

## 0.12.67

### Patch Changes

- 5d48c4a: A screen can also set `defaultChat: false` to hide Studio's general Chat tab beside its agent tab (with no `agent`, the screen has no chat). It defaults to `true`, must be a boolean literal (PKU345 otherwise), and is recorded only when declared.

  The agent and its skills ship in the addon's package: `pikku new addon <name> --ui` now puts `agents` and `skills` in `package.json` `files`, and writes the `studio` block Studio links an addon by, `"studio": { "addon": "<name>", "ui": "./src", "messages": "./messages/{locale}.json" }`. `pikku all` fails with PKU366 when a `files` list leaves out `agents/` while a screen names a valid agent the addon ships (one that is already PKU365 gets that error alone), or leaves out `skills/` while the addon has a `skills/<name>/SKILL.md`. A package with no `files` field is not checked.

- 539c25d: Trace every wire

  Channels, agent tools and tool workflows, MCP, CLI, triggers, webhook sources, gateways and Cloudflare `runRpc` now carry `traceparent`. A wire with no trace becomes the root of one, and `scheduleRPC` and `webhookService.send` called from a function are stamped with its trace.

  Channel RPC frames take `traceparent` instead of `traceId`, and a responder ignores it unless `trustInboundTraceparent` is set. See `docs/MIGRATION.md`.

- 593a855: Keep the trace when something fails

  A local RPC now runs as a span of its own under its caller. Errors logged by MCP, channels, triggers, agent tools, remote addon calls and inline workflows now carry the trace, and MCP errors and channel error frames return `errorId`, as HTTP does. A job whose data looks like the trace envelope now reaches its worker unchanged.

- 8bad71e: Keep one trace through jobs, scheduled tasks and workflow runs

  A function's `queueService.add` stamps the caller's `traceparent` on the job, and a workflow run stores its trace on `run.wire.traceparent`, so every step, retry, sleep, resume, child workflow and recovery stays on it. Every queue adapter carries `traceparent`, and queue and scheduler wires always have `wire.trace`.

  The `q-<id>` and `cron-<id>` trace ids are gone. `runQueueJob` no longer takes `traceId`, and remote job bodies take `traceparent`. Breaking: see docs/MIGRATION.md.

- ceedd4b: Trace with W3C `traceparent`, and remove `x-request-id`

  `wire.traceId` on an HTTP request is now 32 lowercase hex and `wire.trace` adds its span id, parent span and sampled flag. Mesh and remote addon calls send `traceparent`; `x-request-id` is no longer read or sent, `CF-Ray` no longer sets the trace, and `generateRequestId` is gone.

  Public HTTP ignores an inbound `traceparent` unless `trustInboundTraceparent` is set. `pikkuMeshAuthMiddleware` continues a caller's trace once its token has verified. Breaking: see docs/MIGRATION.md.

- 4263e9d: Workflows survive a restart

  `pikku dev` and `pikku serve` now recover runs after a crash or deploy. Sleeps are re-armed from when they were scheduled, in-flight steps retry as a counted attempt with the same `invocationId`, and a sweep skips any run another live instance holds the lease on. Other hosts call `workflowService.recoverWorkflows()` from a scheduled task, and `workflow.recovery: false` turns it off. See `docs/MIGRATION.md`.

## 0.12.66

### Patch Changes

- 3d06dfa: An addon's Studio screen can name an `agent` in `definePlugin`: the agent that answers in Studio's chat panel, in a second tab beside the general chat, while that screen is open. It resolves to `agents/<name>.md` in the addon package, which holds the agent's instructions and names the skills it follows (plain `skills/<name>/SKILL.md` folders, found by convention). `agent: 'studio:<name>'` instead picks an agent Studio ships; `pikku all` only checks the format, looks up no file and records no title or description. The file starts with frontmatter whose `title` and `description` are message keys in the addon's `messages/en.json`. `pikku all` reads `agent` as a string literal and records it, with `agentTitle` and `agentDescription`, on the screen in the generated addon metadata. It fails with PKU365 when the value is neither a name `/^[a-z][a-z0-9-]*$/` nor `studio:<name>`, or a name, the file is missing or empty, or the frontmatter lacks a `title` or `description`; a key missing from `messages/en.json` is PKU358, as for screen titles.

## 0.12.65

### Patch Changes

- c169417: `pikku addons add amazonaws.com:applicationcostprofiler` installs an addon generated from an OpenAPI in the registry catalogue, naming it after the entry and taking `--auth` from what the registry records (OAuth is always per user). `pikku new addon <name> --openapi` takes a catalogue name too. `--registry` points either at another registry.

## 0.12.64

### Patch Changes

- b86450a: The pikku-react skill now documents the generated client files (`typesFile`, `envFile`, `rpcFile`, `authClientFile`), `pikkuVite()`, and what `pikku dev` runs and generates.
- 5ea2815: The middleware examples import `cors`, `authBearer`, `pikkuChannelMiddleware` and `addGlobalMiddleware` from `#pikku/middleware` instead of `@pikku/core/middleware`: app code reaches Pikku through the generated alias, and `pikku validate` reports the other form as an error.

## 0.12.63

### Patch Changes

- d9be115: `pikku mocks add <rpc>` writes a mock in one step: it checks the RPC is a function of the project, writes `.mocks/<rpc.name>/<state>.json` and `<state>.meta.json` in the format `mocks diff`, `sync` and `check` read, keeps exactly one default, checks the body against the function's output, can declare the `--flag` in the project's flags file, and prints the stub hook call to use. It never overwrites a mock without `--force`.
- edd7abf: Platform-service contributors are plain objects an addon registers with `defineContributors` (new `@pikku/core/contributors`) and a project opts in to by name with `wireAddon({ contributors })`. `dev.contributors`, `deploy.contributors`, addon `pikku.contributors`, the string-emitting `PlatformServiceContributor` API and its helpers, the adapter `contributors` option and the `devPlatformServicesFile` config output are removed, and a leftover one is a hard error: the CLI refuses the config keys by name and the inspector reports an addon `package.json` with `pikku.contributors` as PKU364 (see `docs/MIGRATION.md`). Contributors can declare `onServerStart` / `onServerStop`, run around the app's server lifecycle in `pikku dev`, `pikku serve`, the generic server entry, standalone and the Cloudflare container entry (which now runs the app's own `serverLifecycle`); on a Worker `onServerStart` is a build error. `ProviderAdapter.contributorSupport` gains a required `runsServerLifecycle`. `@pikku/core` is a new peer dependency of the deploy packages and `@pikku/kysely` of `@pikku/deploy-cloudflare`. The names in `wireAddon({ contributors })` are typed from the addon's published contributors meta, so a name the addon does not register fails `tsc` and completes in the editor. A project gets a generated `#pikku/contributor` (`defineContributors` and `Contributor` typed against its own singleton services, type-only apart from core's helper); addons keep using `@pikku/core/contributors`.
- 8a4233a: Breaking: `pikkuStudio` is now `definePlugin`. An addon declares the screens and nav it brings to Studio with `definePlugin({ title, screens })` from `@pikku/core/addon`. The manifest shape is unchanged; rename the import and the call. `pikku new addon-ui` scaffolds the new name.
- 4af4a6d: `pikku ui theme apply --mode dark` derives every token for a dark design: `--page`/`--ink` are the dark ground and its text, and card, muted, border, input, the `-foreground` tokens and ring are derived for it, written to both `:root` and `.dark` with `color-scheme: dark`. Derived foregrounds are now contrast-checked against their fill on the light path too (no more white on a light primary), and apply prints a contrast report. Default light output is unchanged.

## 0.12.62

### Patch Changes

- e26796f: An addon can call another addon with full types. It declares the dependency in its package.json as `"pikku": { "uses": { "stripe": "@pikkustudio/addon-stripe@^0.12.0" } }` and calls `rpc.invoke('stripe:charge', ...)`, `rpc.startWorkflow('stripe:...')` or an agent with no cast. `pikku all` in the addon types `stripe:*` from the dependency's SDK: a workspace package's own `.pikku/sdk`, or a registry SDK pinned in `pikku-addons.lock`.

  The app maps the alias with `wireAddon({ ..., uses: { stripe: '<wired name>' } })`, whether the target is wired with `wireAddon` or `wireRemoteAddon`. New codes: PKU354 (the wired instance's version is outside the declared range), PKU355 (`uses` maps a name the addon did not declare), PKU356 (a malformed `pikku.uses` entry). PKU347 and PKU348 now also cover the alias form.

  Breaking (fail-closed): for an addon that declares `pikku.uses`, a `wireAddon` `uses` key it did not declare is now an error (PKU355). Agent `run`/`stream` from an addon now go through `uses` like invoke and workflows, so an unmapped agent call throws `AddonNotUsedError`. See docs/MIGRATION.md.

- 2fdd2d2: A service factory export wrapped in a cast now fails the build with `PKU564` (`FACTORY_NOT_A_DIRECT_CALL`, critical), in both inspectors. That covers `as`, `<T>`, `satisfies`, a non-null assertion and parentheses around `pikkuServices`, `pikkuAddonServices`, `pikkuWireServices`, `pikkuAddonWireServices`, `pikkuConfig`, `pikkuAddonConfig` or `pikkuServerLifecycle`. Before, the inspector skipped the factory without a word: an addon written as `pikkuAddonServices(...) as unknown as CreateSingletonServices<...>` generated no `pikku-package.gen.ts`, and its workflows failed at runtime with `WorkflowNotFoundError`. The message names the export, its file and line, and asks for the cast to be removed and the type it hid to be fixed.

  Core's package factory slots (`PikkuPackageState['package']['factories']`, which every generated `pikku-package.gen.ts` assigns) are now typed `CreateConfig<any>`, `CreateSingletonServices<any, any>` and `CreateWireServices<any, any, any>`. Typed against `CoreConfig` / `CoreSingletonServices`, they refused an addon whose `Config` has required fields of its own or whose services narrow a core one, which is what pushed addons into the cast. Such an addon's factory now type-checks as written.

- fd0c346: Functions take `disabled: true | 'reason'`. A disabled function is left out of the build entirely (meta, RPC maps, clients, addon SDKs, MCP, CLI, HTTP and every wiring) and `addFunction` refuses it at run time. Anything that still references one — a wiring, `rpc.invoke('name')`, a workflow step, an agent tool, or an inline definition inside a wiring — fails the build with `PKU562`, naming both sides. `pikku all` lists the disabled functions once, with file and reason.

  `pikku verify` now fails on an app function that is not wired, exposed or called by name (`PKU563`, an `error` diagnostic that `pikku all` prints but does not fail on). Addon functions are never checked; workflows are, and count as used when started by a literal name (`rpc.startWorkflow`, `workflowService.startWorkflow` / `runToCompletion`, `rpc.invoke`, a workflow step). Use the function or mark it `disabled`.

  References in generated files (`*.gen.ts` / `*.gen.js`) do not count for `PKU562`, so disabling a function no longer fails the next `pikku all` on the previous run's output. Functions in generated scaffolds are never `PKU563`.

  An inline `defineChannelRoutes({...})` inside `wireChannel`'s `onMessageWiring` is now read, so its message routes reach the channel meta.

- 28a0d77: An addon declares its Pikku Studio screens with `pikkuStudio({ title, screens })` from `@pikku/core/addon`. Each screen has a `path`, a `title` (a message key in the addon's `messages/{locale}.json`, also the nav label), a lazy `component` or an `app`, and a `scope`: `'studio'` (`/<path>`), `'team'` (`/<team>/<path>`) or `'project'` (`/<team>/<project>[/<target>]/<path>`). Optional: `nav: { area: 'rail' | 'team' | 'project' | 'account', icon, order, badge? }` where `badge` names a function of the addon returning a count, `replaces`, `needsApp` (project screens only, default false), `layout: 'bare'` and `scopes` (hide the screen; not access control). Both inspectors emit the screens in the `studio` metadata, and `pikku new addon-ui` scaffolds the new form with a `messages/en.json`.

  New codes: PKU357 (two screens of an addon use the same path), PKU358 (a title key missing from the addon's `messages/en.json`), PKU359 (a `nav.badge` naming no function of the addon). A non-literal field is PKU345, and a key missing from another locale is a warning.

  Breaking: `defineScreens` and its types (`ScreensManifest`, `AddonScreen`, `AddonComponentScreen`, `AddonAppScreen`) are removed with no alias, the manifest's top-level `icon` is gone, and `nav` is an object instead of a boolean. The serialized inspector state's `screensManifest`/`addonScreens` are now `studio`/`addonStudio`. See docs/MIGRATION.md.

- 576f2f2: PKU564 now fails only on a real cast around a service factory: `as`, `<T>` or a non-null assertion (`!`). `satisfies` and parentheses leave the factory's type as written, so the inspector reads through them: `pikkuConfig(...) satisfies CreateConfig<Config>` or `(pikkuWireServices(...))` registers exactly like a direct call, addon contract included. A cast with `satisfies` or parentheses between it and the call is still PKU564, and the message names the outermost cast.

## 0.12.61

### Patch Changes

- c416188: `wireRemoteAddon({ package: '@scope/name@^1.4.0' })` pins a remote addon by version range instead of a devDependency. The first step of `pikku all` resolves the range against the addon registry (`registry` in `pikku.config.json`, default `https://registry.pikkustudio.app`), verifies the SDK's sha512, extracts it to `.pikku/remote/<name>@<version>` and records it in the committed `pikku-addons.lock`. Codegen imports the remote addon's RPC, workflow and agent maps from the SDK, PKU338 checks the SDK against the lock, and `pikku update` reports versioned addons with the exact hand edit (file:line, old and new literal); it never rewrites source, and `--update` only touches package.json. New codes: PKU350 (package not a literal), PKU351 (SDK built for another @pikku/core), PKU352 (integrity mismatch), PKU353 (invalid package spec).
- c2314ca: Separate the mesh from remote addons, make addon `expose` opt-in, and stop passing remote addon errors through.

  **Breaking — the mesh is renamed.** `PIKKU_REMOTE_SECRET` → `PIKKU_MESH_SECRET`, `POST /remote/rpc/:rpcName` → `POST /mesh/rpc/:rpcName`, `rpc.remote()` → `rpc.mesh()`, `pikkuRemoteAuthMiddleware` → `pikkuMeshAuthMiddleware`, `@pikku/core/remote` (`buildRemoteHeaders`) → `@pikku/core/mesh` (`buildMeshHeaders`), `pikku enable remote-rpc` / `scaffold.remoteRpc` → `pikku enable mesh-rpc` / `scaffold.meshRpc`, and the queue `pikku-remote-internal-rpc` → `pikku-mesh-rpc`. Mesh tokens now use audience `pikku-mesh` and HKDF info `pikku:mesh-session`, so every unit of a split deploy must be released together. `remote: true` on a function is unchanged.

  **Breaking — `wireAddon({ expose })` is opt-in.** Installing an addon no longer puts its `expose: true` functions on `POST /rpc`. `expose: true` on the wiring opens them, a list opens the named ones, and a list can no longer open a function the addon did not declare `expose: true` (PKU343). The "exposed function has no gate" warning moves from the addon's own build to the app that opts in. OpenAPI-generated addons now declare every operation `expose: true`, so their install-time lists keep working.

  **Breaking — `wireRemoteAddon` uses the host's public RPC route.** Calls go to `{serverUrl}/rpc/<fn>` with `{ rpcName, data }` and `x-pikku-remote-contract: 1`; a host answers such a call only for functions that are `expose: true` and `remote: true`. `wireRemoteAddon` gains `expose` (forwarded from `rpc.exposed`, after the caller's `addonMayReach` check), `timeoutMs` (default 30s) and a `headers` hook. `RemoteAddonRequestError` is removed: a registered `PikkuError` named by a 4xx is rebuilt with its status and message, any other 4xx becomes the standard error for its status without the body, and a 5xx, network failure or unreadable body becomes `RemoteAddonFailedError` (502) and is logged on the consumer. A timeout is `RemoteAddonTimeoutError` (504).

## 0.12.60

### Patch Changes

- 7b1d0e6: A pikku config that `extends` another now merges into it instead of replacing whole fields: objects merge key by key, `srcDirectories` appends the child's entries to the parent's (duplicates dropped), any other array or value the child sets replaces the parent's, and `null` removes a parent value. Paths are resolved relative to the file that declares them, output files are derived from the merged `outDir`, and an `extends` cycle is refused instead of recursing forever.
- a9318bd: Platform service contributors declare `needs` and `provides` and run in the order those require; an unmet need, a key provided twice or a cycle fails codegen by name. Generated `createPlatformServices(env, runtime)` receives the services the entry already built (`runtime.kysely` on standalone, after the database opens). Addons ship contributors in their package.json under `pikku.contributors`, picked up by `pikku dev` codegen and by `pikku deploy plan` / `apply`, which now also pass `deploy.contributors` from `pikku.config.json` to the adapter.

## 0.12.59

### Patch Changes

- dc952a8: An agent's structured output is now validated (#1823).

  **Breaking:** a `pikkuAgent` with an `output` schema fails its run with the new `AgentOutputValidationError` (502; `issues` lists what did not match) when the model's object does not match, instead of returning the malformed object. This applies to `rpc.agent.run`, `rpc.agent.approve` and sub-agent calls, and uses the app's `SchemaService`, like function input validation. The run is marked `failed` and `onError` agent middleware runs, as for any other agent failure; nothing is retried. A `null` the model sends for an optional field — which `@pikku/ai-vercel` invites by making optional properties nullable for OpenAI strict mode — is now dropped, so the field comes back absent rather than `null`.

  A streamed run (`streamAgent`) is not validated: its answer reaches the client as it is generated, before there is a complete object to check. A direct `agentRunner.run` call has no agent, so no declared `output`, and is not validated either.

- 8c85de6: `pikku-software-archaeology` now has per-framework guides for Rails, Laravel, NestJS and Express (`references/sources/`), read once the framework is detected. A new `references/tests-to-scenarios.md` covers triaging a legacy test suite and translating it to `pikkuScenario` / `pikkuFeature`. The skill's Pikku mapping no longer points at `pikkuUserFlow`, which was renamed to scenario.
- c702ed6: Harden `@pikku/better-auth` for 0.13.

  **Breaking:**

  - `SessionStore` and `InMemorySessionStore` are renamed to `AuthSessionStorage` and `InMemoryAuthSessionStorage`, so they no longer clash with `@pikku/core`'s unrelated `SessionStore`. The interface is now better-auth 1.7's `SecondaryStorage` contract and adds `getAndDelete` and `increment`, so a custom implementation must provide both. `inMemorySessionStore()` and `prefixedSessionStore()` keep their names, and the in-memory store can be passed directly as `secondaryStorage`.
  - `pikkuDelegatedAuth` no longer links an upstream identity to an existing local user with the same email unless you set `linkExistingUsersByEmail`. With `'non-admins'` it refuses anyone holding an `admin` or `pikku:console` scope, and links nobody when there is no ScopeService. With `'all'` it links anyone.

  **Fixes:**

  - The package no longer imports `@better-auth/core` or `@better-auth/utils`, which were only devDependencies. Under pnpm, isolated bun or Yarn PnP, `import '@pikku/better-auth'` used to fail at load time.
  - The tarball ships only `dist`, `README.md` and `LICENSE`. The build clears `dist` and the tsbuildinfo first, so modules that were removed (fabric and the old virtual-user modules) can no longer ship. Adds a `types` export condition.
  - `betterAuthStoreSession` now shares its session handling with the other two middlewares. It never overwrites a session that an earlier middleware set. It stands down when an addon's scope withholds the auth secret. It reads relayed cross-site cookies and reports an impersonation header that nothing is configured to honour. It also accepts storages that return parsed objects, treats a malformed `expiresAt` as expired, and takes a `cookiePrefix`.
  - `betterAuthStatelessSession` recognises `jwe` and `jwt` cookie-cache strategies from the cookie's shape, and takes `cookiePrefix` and `cookieCache: { strategy, version, jwt }`. `pikkuBetterAuth` logs an error at startup when these disagree with the auth config.
  - `PIKKU_DEV_VIRTUAL_USER_SIGN_IN` is ignored under `NODE_ENV=production`.
  - The singleton-credential platform user is now found by its reserved email (`PLATFORM_USER_EMAIL`, `findPlatformUserId`). Under `generateId: 'uuid' | 'serial'`, every link used to create another Platform user.
  - `findPlatformUserId` no longer accepts whoever holds `platform@pikku.internal`. The platform user is created on first link, so until then anyone could sign up with that address by email and password and would have owned every singleton credential. A user with a password account there now throws the new `ReservedPlatformEmailError`, the link endpoint answers `409 PLATFORM_USER_RESERVED`, and `findPlatformUserId` needs `findAccounts` on the adapter it is given (better-auth's `internalAdapter` has it).
  - `betterAuthStatelessSession` also reports a `cookieCache.version` that differs from the auth config's, which used to reject every cookie without a log line.
  - `getAuthSession(factory, …)` builds the singleton services and the auth instance once, not once per call. The cache is weak at every level, so builders the caller drops are not kept alive.
  - The option types that appear in public signatures are now exported. Unneeded `as any` casts are removed, and TSDoc is added to every export.

- ca35477: The test project `pikku new addon` scaffolds imports its application types from `@pikku/core/types`, like the addon itself, instead of the package root, which no longer exports them. Four skill references (`pikku-middleware`, `pikku-services`, `pikku-wiring` channels, `pikku-deploy` ws) import `addGlobalMiddleware`, `pikkuServerLifecycle`, `pikkuChannelMiddleware` and `stopSingletonServices` from the subpaths that export them. The CLI tarball no longer ships `dist/bin/pikku-bin.mjs`, the entry the native binaries are compiled from, nor the bootstrap leaf index `dist/.pikku/node/index.js` whose source the build regenerates away.
- a0ae9bb: The generated `betterAuthStatelessSession` now reads the session cookie the way the auth config writes it. The inspector reads `advanced.cookiePrefix`, `session.cookieCache.strategy` and `session.cookieCache.version` from the `betterAuth({...})` call when they are string literals, and the CLI passes them through. Before this, an app with a custom cookie prefix was anonymous on every request, and bumping the cookie version invalidated nothing.

  If one of these options is set but isn't a string literal (an environment variable, for example), or a later spread in the same object can replace it (`{ version: '2', ...override }`), the inspector warns about it and does not pass the value on. A spread written before the option is fine, because the option wins. In that case, register `betterAuthStatelessSession({ cookiePrefix, cookieCache })` yourself with `addGlobalMiddleware`. Your registration runs before the generated one, and the generated one then does nothing. `cookieCache.jwt` is never passed through and needs that same manual registration.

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

- 674af8a: Bump every external dependency to its latest minor or patch release.
- 135811c: Move @types/node to 26.
- 54b8891: `pikku dev` takes the same platform-service contributors a deploy does. List modules exporting a `PlatformServiceContributor` under `dev.contributors` in `pikku.config.json`; `pikku all` writes `.pikku/pikku-dev-platform-services.gen.ts` from them (nothing when none are configured), and `pikku dev` merges its `createPlatformServices(env)` over the local services before `createSingletonServices`, so a host can inject an `emailService` into a running project. `pikku serve` never loads it (dev only) and `NODE_ENV=production` ignores it. A contributor import given as a `file://` URL or absolute path is emitted as the package export that resolves to it, or relative to `.pikku/`, so the generated file typechecks.
- 19895c4: Every publishable package now ships only what it needs,, as `@pikku/core` does:

  - A `files` allow-list: `dist` (and `@pikku/aws-services`' `scripts`), plus the `README.md`, `LICENSE` and `package.json` npm always includes. Tarballs no longer carry `knowledge/`, `run-tests.sh`, test fixtures, stray `src/` files, the CHANGELOG or `tsconfig.tsbuildinfo`.
  - `build` deletes `dist/` and `tsconfig.tsbuildinfo` first (`bun run clean`), so a local publish can no longer ship modules whose sources were deleted.
  - `./package.json` is exported, so `import pkg from '@pikku/<name>/package.json'` resolves under an `exports` map.

- afe6fe4: Split the pikku-build app reference by phase: `references/app.md` is now a short index and the rules that hold throughout, and each phase has its own file (`phase-1-what-it-is`, `phase-2-people-and-apps`, `phase-3-plan`, `phase-4-build`, `phase-5-prove-and-ship`). Section numbers are unchanged, and sections that restated the scenarios, theming, design and ship references now point at them.
- 40855aa: Remove dev quick login. The `${basePath}/dev/quick-login` route, the `PIKKU_DEV_QUICK_LOGIN` flag that `pikku dev` and `pikku serve` set by default, and the `admin@pikku.dev` account it created are gone, and `createAuthHandler` now forwards every request to better-auth. Nothing in this repository called the route. Sign in through your normal sign-in, or `virtualUser()` under `pikku dev`. An `admin@pikku.dev` user already in a dev database is left as it is.
- a88391a: **Breaking:** `setSession` now means the same in middleware as in a function body (#1451). It marks the session changed — so `authCookie` re-issues the cookie on the way out — and writes the session store under the session's `userId`. Until now a middleware's `setSession` only set the session for the request, under the same name and type.

  Middleware that works out who the caller is from a credential it was handed (a cookie, a bearer token, an API key) should call the new `setInitialSession` instead. It sets the session the function sees without marking it changed or writing anything:

  ```diff
  -const apiKeyAuth = pikkuMiddleware(async ({ db }, { http, setSession, session }, next) => {
  +const apiKeyAuth = pikkuMiddleware(async ({ db }, { http, setInitialSession, session }, next) => {
     if (session) return next()
     const row = await db.findKey(http?.request?.header('x-api-key'))
  -  if (row) await setSession?.({ userId: row.userId })
  +  if (row) setInitialSession?.({ userId: row.userId })
     return next()
   })
  ```

  Left on `setSession`, such a middleware re-issues the auth cookie and writes the session store on every request. Middleware that genuinely signs someone in keeps `setSession`, and now persists. `clearSession` is on the middleware wire too.

  `authCookie`, `authBearer`, `authAPIKey`, `pikkuRemoteAuthMiddleware`, `addonScopeCap`, the better-auth session middleware and the CLI's studio and virtual-user sessions all use `setInitialSession`. `SessionService.set` stores a session under its own `userId` when no user was resolved yet, so a sign-in is persisted rather than dropped, and the function runner reads a middleware-set session from the session service explicitly rather than through the order `freezeInitial` happens to run in.

- bec7622: Tighten every skill description (about 24% fewer characters, same TRIGGER and DO NOT TRIGGER conditions) so less sits in context on every task, and correct the runtime package names in `pikku-concepts` (`@pikku/express`, `@pikku/fastify`, `@pikku/lambda`, `@pikku/uws`, not the directory names).

  Remove the deleted Console from the skills (no console links, deep-link tables or console-inspection steps; progress is reported in plain words with the app and API links `bun run dev` prints), and split `pikku-concepts` so its look-up material (CLI commands, functions, schemas, testing) lives in references and `SKILL.md` drops from about 23 KB to 9 KB.

- 3df9013: A trigger source can now say which user an event belongs to (#1618): `trigger.invoke(data, { pikkuUserId })`. The target RPC or workflow runs as that user, the way a queue job or workflow run carrying a `pikkuUserId` does — its `type: 'wire'` credentials and stored session resolve for them, and a started workflow records the id on the run. Without the option nothing changes: the target runs as nobody.

  The user is a separate argument so nothing in the event data can choose it; a source should pass only a user it established itself, such as the one whose credential it polled with. A `pikkuUserId` that is not a non-empty string drops the event with an error log.

  `PikkuTrigger` and the new `TriggerInvokeOptions` are exported from `@pikku/core/trigger`. A custom `PikkuTriggerService` subclass must pass the new optional `options` argument of the `onTrigger` callback through to `onTriggerFire`, or the user never reaches the target.

## 0.12.58

### Patch Changes

- de9af6a: RPCs for Pikku Studio's migrated screens. Runtime state that must be visible on a deployed app lives in `@pikku/addon-admin`; local-copy tools stay in `@pikku/addon-console`.

  `@pikku/addon-admin`:

  - `admin:getSchedulerHistory` returns each scheduled task's last run, next run and recent runs, from a new `SchedulerService.getTaskRuns()` (empty by default). `InMemorySchedulerService` records the last 50 runs per cron task with status, duration and error. Scope `admin:schedules:read`.
  - `admin:getQueueHistory({ queueNames?, limit? })` returns live counts and recent jobs per queue, from a new optional `QueueService.inspect(queueName, { limit })`, implemented by `InMemoryQueueService` and `BullQueueService` and forwarded by `SignedQueueService`. Scope `admin:queues:read`.
  - `admin:listIncomingWebhookReceipts` / `admin:getIncomingWebhookReceipt` expose received webhooks, backed by a new `IncomingWebhookService.getReceipt(receiptId)` (null by default; implemented by `KyselyIncomingWebhookService`). Scope `admin:webhooks:read`.

  `@pikku/addon-console`:

  - `console:variableGet` / `console:variableSet` read and write a project variable, gated on `pikku:console:variables:read` / `:write`.
  - `console:runScenarios({ names?, environment? })` starts `pikku scenario run` as a detached child process and returns `{ runId }` to follow through `listScenarioRuns` / `getScenarioRun`, gated on the new `pikku:console:scenarios:run` scope. `pikku scenario run` takes `--run-id <id>` to record under a caller-chosen id.

## 0.12.57

### Patch Changes

- ef62615: `pikku update` now moves `@pikku/*` entries in `overrides` and `resolutions` along with the dependency fields. Before, a root override such as `"@pikku/core": "0.12.139"` kept the old version installed after `pikku update --update` had rewritten every range. Nested overrides (objects) are left alone.

## 0.12.56

### Patch Changes

- 57a1194: `pikku changes` is a board. Each change has one status, its column: backlog, ready, in progress, needs answer, done. `start <id...>` moves a ready change to in progress, `backlog <id...>` shelves it and `ready <id...>` brings it back; `file --backlog` files straight into the backlog. A claim lives on the changeset's lease, not on the change, so a change left in progress after its lease lapses is picked up again by `next`. `claim`, `wait` and `next` skip the backlog. `ask` and `shot` park a change as needs answer and record whether it needs a question or a visual answer. `list` shows the columns with counts and badges for claimed and abandoned work. Stores written by older versions are migrated on read.

## 0.12.55

### Patch Changes

- fdcc821: Fabric is gone from the open toolchain. The previous names are removed with no aliases.

  The CLI group is `pikku cloud …` and the export is `@pikku/cli/cloud`. The project link is the `cloud` key of `pikku.config.json` (`cloud.projectId`), the CLI keeps its local state in `~/.pikkustudio` (run `pikku cloud login` again), and the project config file is `pikkustudio.config.json`.

  Every environment variable drops the `FABRIC_` prefix for `PIKKUSTUDIO_` with the same suffix: `PIKKUSTUDIO_API_URL`, `PIKKUSTUDIO_PROJECT_ID`, `PIKKUSTUDIO_TOKEN`, `PIKKUSTUDIO_OPERATOR_TOKEN`, `PIKKUSTUDIO_AUTH_PUBLIC_KEY`, `PIKKUSTUDIO_STAGE_ID` and the rest. Rename them wherever you set them.

  Wire ids: the operator sign-in route is `/sign-in/cloud`, the plugin and mode literal is `'cloud'`, the Better Auth plugin is `pikkuCloud`, its session field is `pikkustudioadmin`, and the signature header is `x-cloud-sig`. The cloud API calls are `getCloudLogs`, `getCloudLogsByStageKind`, `cloudCliProjects`, `cloudCliDeployments`, `providedByCloud` and `recordCloudAnalyticsEvents`. Addon packages are `@pikkustudio/*`, scaffolded files live under `scaffold/cloud` and `__cloud_*__`, and the API hosts are the `pikkustudio.app` and `pikkustudio.dev` domains.

  `pikku skills install --fabric` is `--cloud`, the install group is `cloud`, and the skills are `pikku-cloud`, `pikku-cloud-debug`, `pikku-admin-to-cloud` and `pikku-blueprint-to-cloud`.

  The stale analytics forwarder copies are removed from the online-shop example and the starter template.

  The sealed-box salt stays `pikkufabric/sealed-box/v1`: it is a cryptographic constant that already-sealed secrets depend on.

- 88c7d37: The Pikku Studio Cloud skills (`pikku-cloud`, `pikku-blueprint-to-cloud`, `pikku-admin-to-cloud`) and the `cloud` install group are removed from the OSS skills corpus, along with the `--cloud` flag of `pikku skills install`. The `pikku cloud` command group is unchanged.
- 6a0d4d3: `@pikku/cucumber` is removed from the repo; deprecating it on npm is a manual follow-up after this release. Its final release (0.12.18) was already an empty stub; nothing in Pikku depends on it. Pikku end-to-end tests are written with `pikkuFeature` / `pikkuScenario` and `pikkuScenarioStep`, which are typed Pikku functions run by `pikku scenario run`; there is no Gherkin, step-definition registry or World. The scenario skill, knowledge decisions and `create-pikku` starter description no longer mention Cucumber.
- 6cfe3b1: `pikku cloud validate` is merged into `pikku validate`, which gains `--skip-typecheck`, `--skip-deploy-checks` and `--migrations-base`. The deploy-readiness checks run as a `project-checks` entry in the validate registry; the checks that need a Pikku Studio Cloud project (migration drift against the deployed stages, and the project-link findings) are passed in as a `projectChecks` hook, and a hook that throws becomes a `project-checks-skipped` finding — an info for `pikku validate`, an error for a deploy. The skills and knowledge notes now say `pikku validate`.
- 33b102d: Virtual users now have one name everywhere. The id column of `virtual_user_run` and `virtual_user_schedule` is `virtual_user_id` (a migration renames it in place), the CLI group is `pikku virtual-user …`, and the declarations and imports live under `@pikku/core/virtual-user`. The previous names are removed with no aliases.

  The default virtual user email domain is now `virtualuser.invalid`: apps that rely on the default domain get new accounts at the next provisioning (`pikku virtual-user sync`, deploy, or `pikku dev` start), and the old rows stay unused.

  The sign-in surface carries the same name. The route is `/sign-in/virtual-user`, the environment variables are `PIKKU_ALLOW_VIRTUAL_USER_SIGN_IN` and the `PIKKU_DEV_VIRTUAL_USER_SIGN_IN` / `VITE_*` equivalents, the Better Auth plugin is `pikkuVirtualUser`, the scenario step option and wire member are `virtualUser` and `virtualUsers`, and the Better Auth user flag column is `virtual_user`. Rename the environment variables wherever you set them, and add a migration that renames the flag column on the `user` table. Nothing is aliased.

  The conversation runner is now `@pikku/core/virtual-user/conversation`, replacing the old `-flow` subpath. Update the import; the old subpath is gone.

## 0.12.54

### Patch Changes

- e71857d: `@pikku/mantine` and the `pikku-mantine` skill are removed. Theming guidance, the accessibility, i18n and RTL rules, and the blueprint rebuild values now describe Tailwind and shadcn, `pikku validate` checks the `packages/theme` contract instead of the Mantine theme package, and `create-pikku` defaults to the starter template's `app` frontend. `@pikku/react-layout-panel` is removed; its shell and dock live in the pikkujs/shadcn-registry repo as a shadcn item.
- 176ce98: New skills `pikku-ui` (screens are designed by a subagent with the project's design rules and impeccable), `pikku-convert-screen` and `pikku-theme` (documents `pikku ui theme list|apply`), and a mocks reference under `pikku-build`.

## 0.12.53

### Patch Changes

- 39dc189: Breaking: `pikkuFabric` and its `FabricPluginOptions` type are removed from `@pikku/better-auth`, along with the deprecated `fabric` registry entry. An app whose `auth.ts` still imports `pikkuFabric` fails to build on this version; remove the plugin, `FABRIC_AUTH_PUBLIC_KEY` and `FABRIC_STAGE_ID` from it, since Fabric now serves the operator sign-in route itself. The default impersonation gate admits only callers holding `admin:impersonate`, and `pikkuDelegatedAuth` refuses only actor rows. Added: `provisionPersonas` and its option, result and services types are exported, and its services need only an auth getter resolving `$context`. `@pikku/addon-admin` treats any truthy `fabric` marker as a non-person. The auth skill drops the `pikkuFabric` documentation.
- 11f06d2: New `pikku-tailwind` skill for Tailwind v4 and shadcn/ui apps. The starter template is now a Tailwind and shadcn app with a `packages/theme` built from presets in `packages/theme/themes`.

## 0.12.52

### Patch Changes

- 2481774: `pikku changes` keeps its list in one place, chosen by the project. A project not linked to Fabric uses the local file, as before. A project linked to Fabric (`FABRIC_PROJECT_ID`, or `fabric.projectId` in `pikku.config.json`) uses the Fabric API only: no local copy, so a re-clone or a sleeping sandbox cannot lose the list. A linked project that is signed out or offline fails with a clear message and changes nothing; an offline queue is postponed. The CLI reads its token from `FABRIC_TOKEN` before `~/.fabric/auth.json`, and `PIKKU_CHANGES_DIR` moves the local file for a host that owns the location. The old write-through (local first, then register) is gone.

## 0.12.51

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

- f24ee99: pikku-services: document that `TemporaryFileService` is a wire service and that `node:os` must not be used for scratch files (it is missing from Cloudflare Workers).

## 0.12.50

### Patch Changes

- 0c865d9: Changes and changesets replace milestones. The changes commands run on a local queue when the checkout has no fabric project; `pikku changes next` routes to a changes, upgrade or knowledge agent and merges finished changesets. A changeset that creates or alters a table, or has 6 or more changes, needs a plan at `knowledge/plans/<changeset>.plan.json` (anything else goes to an optional judge at `PIKKU_PLAN_JUDGE_URL`), and `changes done` holds it to that plan. `pikku knowledge gaps` replaces `knowledge next`/`reconcile`, and also reports code a merged plan built that is gone and notes that were deleted.

## 0.12.49

### Patch Changes

- d6d2450: `pikku fabric stage link <access|changes>` prints the link that opens a private stage, turning the changes panel on when asked for a changes link, and `pikku fabric stage visibility <public|private>` makes a stage public or private.

## 0.12.48

### Patch Changes

- 80c94f9: MySQL is a third dialect for the `pikku db` commands, beside sqlite and postgres.

  Set `mysqlUrl` in `createConfig` and `db migrate`, `generate`, `check`, `baseline`, `reset`, `codegen` and the dev seed behave as they do elsewhere, with migrations in `db/mysql/` and the seed in `db/mysql-dev-seed.sql`. MySQL has no embedded engine, so a command that needs a throwaway database creates and drops a `pikku_scratch_<hex>` one on your server — the account needs `CREATE` and `DROP`. DDL is not transactional there, so a migration that fails halfway is replayed from the top. `db.schema` is refused, because a MySQL schema is a database.

  `@pikku/migrator-sql` gains `@pikku/migrator-sql/mysql`. The runtime schemas in `@pikku/kysely` now compile for MySQL without changing what sqlite and postgres get: keys are `varchar(255)`, free text is `longtext`, literal text defaults are expressions, and foreign keys are table-level constraints, because MySQL parses an inline `REFERENCES` and silently drops it. A foreign key onto a column another source owns takes that column's full type (`varchar(36)`), not the bare `varchar` the introspector reports.

  An addon that ships `db/mysql` migrations needs `db.mysqlUrl` in its `pikku.config.json` for `pikku all` to publish them. The standalone bundle does not support MySQL yet and refuses a MySQL project by name.

## 0.12.47

### Patch Changes

- ce3e5f5: Saga compensation for workflows. A function declares `compensate` inline; when a workflow step fails, completed steps are undone newest-first as durable `<step>:compensate` steps. New run statuses `compensating`, `compensated` and `compensation_failed`, `workflow.milestone(name)` to bound the unwind, `{ compensate: false }` to opt a call out, nested-workflow unwinding, and `PikkuWorkflowService.cancelRun` which unwinds too. Graph nodes replace `onError` with `recover` (`nodeId`, `nodeId[]` or `'ignore'`), exposing the error as `wire.graph.recoveringFrom`. **Breaking:** the DSL `onError` step option and the graph `onError` node field are removed; `getRunSteps` is now abstract on `PikkuWorkflowService`.
- fb36c37: Remove `WebhookSigningSecret` from `@pikku/core/hmac`: declare `verify` on `wireTriggerWebhookSource` instead, or use `hmacDigest`, `verifyHmacSignature`, `verifyPublicKeySignature` and `timingSafeStringEqual` directly. The trigger skill and the online-shop snippet now teach declarative `verify`, and the `verify` JSDoc describes bodiless requests correctly.

## 0.12.46

### Patch Changes

- 5a7443e: `pikku fabric deploy apply --reset` wipes a disposable stage's database and rebuilds it from the migrations and the dev seed as part of the deploy. It refuses production/`main` and `--deployment-id`, asks first (naming the app, the stage and that all data is wiped; `-y` skips the prompt but still prints it), and fails without wiping anything when the fabric server does not report the reset.
- 3da0f0b: `pikku fabric validate` now errors (`migration-modified-after-base-*`) when a migration file that exists on the base ref (default `origin/main`, `--migrations-base` / `PIKKU_MIGRATIONS_BASE`) is modified, deleted or renamed. `pikku fabric deploy apply` runs the migration-history checks first and refuses to create a deployment while they fail, checking the stage being deployed, the production stage and the base ref. There is no override, and a check it cannot run (ledger unreadable, base ref unresolved, not a git repository) refuses rather than being skipped. The pikku-fabric skill documents the forward-only migration rule.
- a16b0ba: Persistent workflow services take a required `leaseService` (`WorkflowServiceOptions`) and lock runs and steps on it. The Postgres advisory and MySQL `GET_LOCK` step locks, and Redis's own `SET NX` run and step locks, are removed; `RedisWorkflowService` now takes `(connection, { leaseService, keyPrefix? })`.

## 0.12.45

### Patch Changes

- 211c5e1: `pikku fabric changes reply <id> --message "…" [--image path]` posts on an item's thread without asking (which parks it) or closing it (`done --note`) — for "not doing this, because…" or "blocked on X". `next` is now woken by fabric's `changes:<projectId>` events, re-reading the list on each one, with a three-minute safety poll while subscribed and the `--interval` poll with backoff when the stream is down; it sleeps exactly until the soonest held item becomes claimable. `list`, `show` and a refused `claim` print when a held or leased item is claimable. Short ids are looked up by fabric instead of by listing the project's oldest 200 items. Needs the matching fabric-api release.

  `reply`, `ask` (question and each `--option`) and `file --title` now refuse blank text and send it trimmed. Their `.trim().min(1)` input schemas never ran: the CLI enforces no input schema at runtime, so `ask --question "   "` posted an empty question.

- 0c88361: `pikku fabric config key=value` sets a project's Fabric settings: the showcase card, the guide build and the scenario-only environment. With no arguments, it now also shows them. A frontend in `pikku.config.json` can declare `routeParams`.

## 0.12.44

### Patch Changes

- 698c7af: The "Sign in as …" switcher no longer puts a credential in the frontend bundle. It lists personas from `GET /auth/sign-in/personas` and signs in by persona id through `POST /auth/sign-in/persona`; `pikkuActor({ personaSignIn })` serves both, so the app writes no listing function.

  **Breaking (`@pikku/react`, `@pikku/mantine`):** `useDevActors` and `<DevActorSwitcher>` now take `{ apiUrl, app?, onSignedIn }`. The `actors` and `secrets` props are gone, and so are `parseDevActors`, `parseDevActorSecrets`, `signInAsActor` and `DevActorSecrets`. Actors are keyed by `id`, so `signInAs` takes an id and `pendingEmail` is now `pendingId`. `signInAsPersona({ apiUrl, id })` replaces `signInAsActor`, and `listDevActors({ apiUrl, app })` fetches the list, for callers outside React.

  `@pikku/better-auth`: `personaSignIn` now also serves `GET /sign-in/personas?app=`, listing exactly the personas `/sign-in/persona` accepts (narrowed to `app` when it declares its own), or none when the gate is shut. `allowed` is now optional: pass `personaSignIn: { personas, featureFlags }` and both endpoints are open under `pikku dev`, and on a deployed stage only with `allowSignIn` opted in and the `devSwitcher` flag on. `devSwitcherOn(featureFlags, optIn)` exports that same check.

  `pikku dev` no longer mints `VITE_DEV_ACTOR_SECRETS`. The `app-missing-actor-quick-login-*` hint from `pikku fabric validate` now describes the persona-endpoint setup, and the check also accepts `signInAsPersona(` and `/auth/sign-in/persona`.

- 4e3af11: `pikku-build` says to run the whole scenario suite rather than the milestone's
  own — the regression lives in someone else's scenario — and to restart the
  server after adding a function rather than editing one while a run is in flight.

## 0.12.43

### Patch Changes

- 88683e2: `pikku fabric changes next` blocks until the changes queue has work — an item past its grace window, or an answer to a question the `--claimed-by` claimant asked — prints it and exits, so a coding agent runs it in the background instead of polling. `--claim` takes what it found as one group, `--stage` narrows to a stage by branch, URL or id, and `--timeout`/`--once` exit 2 when nothing turns up; a refused session exits 3. `list` also takes `--stage`, `show 2`/`show #2` and short ids everywhere a change is named now resolve, and a 409 from `claim` says per item why it could not be taken. The `pikku-changes` skill is rewritten around that loop.

## 0.12.42

### Patch Changes

- 3ff2b0c: Report the builder's own log when a fabric deploy fails. A failed deployment has
  an empty manifest and plan, `statusReason` is null for anything that is not a
  gate, and `fabric logs` serves the running stage rather than the build — so the
  CLI said `failed in 248s` and nothing else, which reads as "your project is
  broken" even when the build host was simply unreachable.
- 974ced9: Add `pikku fabric user add <email>`, the CLI form of the console's Add user, so
  a user can be created on a deployed stage without opening the console.
- ff38f13: A guide marker can name one scenario — `<!-- pikku:guide feature=F scenario=S -->` — so each section of a page shows its own figures instead of every scenario's landing in one block. Showcase shots now lead a scenario's figures, and a recording is captioned with its actor only when there are several.

  The pikku-guide skill now plans pages from the suite, puts one `scenario=` marker under each section, gives every cited scenario a closing still, and treats captions and seed data on camera as copy.

- a377523: `pikku validate` reports app code importing `@pikku/core`

  `#pikku` is the app's API and `@pikku/core` is the ecosystem's, so a name taken
  from core is the untyped copy of one the alias hands over already typed against
  the project. The new `coreImport` lint rule reports it, naming the `#pikku` leaf
  that carries the name. `@pikku/core/services` stays exempt — the service
  implementations bootstrap picks are a choice, not a wiring — as does
  `application-types.d.ts`, which is codegen's input. Set
  `"lint": { "coreImport": "off" | "warn" }` to lower or silence it.

## 0.12.41

### Patch Changes

- a45bdaa: Add `pikku release`: versioned releases from the API surface. `release prepare` diffs the surface against the committed `surface.pikku.json`, bumps `package.json`, prepends a `CHANGELOG.md` section listing the API changes and any `Release-Note:` commit trailers, and records the result in `release.gen.json`. It never commits, tags or pushes — the caller does, with plain git or a platform. The bump comes from the surface diff alone; below 1.0 a breaking change is a minor, and `--go-live` cuts 1.0.0. `release diff` and `release snapshot` replace `pikku semver`, which stays as a deprecated alias. Surface wirings no longer carry `sourceFile`, so a baseline from another checkout no longer reports every route as modified.

## 0.12.40

### Patch Changes

- bc488cf: fix(inspector): an explicit `auth: false` declares an exposed sessionless function public, so PKU574 no longer warns about it

  A genuinely public endpoint — a published programme, a health check — had no
  honest way to quiet PKU574: the only options were an always-true permission or
  `permissionsInBody: true`, both of which claim a gate that does not exist. The
  inspector now records `auth` on function meta exactly as written instead of
  dropping `false`, and the check treats an explicit `auth: false` as the author
  declaring the function public on purpose. A sessionless function that leaves
  `auth` out still warns.

- 3276942: `pikku fabric report` no longer needs a sign-in. A finding is filed the moment something goes wrong and held on the machine, tied to the build by a run id made for the checkout. At hand-over, `pikku fabric report` with no finding lists what is held and asks: yes or no for these, or always or never, which is saved (`~/.fabric/report-consent.json`, or `PIKKU_REPORT`) so the question is not asked again. Always sends each finding as it is filed; never keeps nothing. The `--run` flag and `pikku fabric findings list|flush|clear` are gone.
- 1ac09c7: The `pikku-workflow` skill now documents sub-workflows: `workflow.do` with a workflow name runs it as a child run, graph nodes may name a workflow, and inline vs queued children differ on retries.

## 0.12.39

### Patch Changes

- b35d3d4: Fix `pikku-knowledge` teaching a section and a status that nothing reads.

  The skill described the work-note section as `slices/` with `type: slice`.
  `@pikku/knowledge` has no such concept: `MILESTONES_DIR` is
  `knowledge/milestones`, `MILESTONE_TYPE` is the literal `'milestone'`, and
  `readMilestones` filters on both. A note written the way the skill described
  is invisible to `pikku knowledge next`, to the milestone gate and to
  reconcile — the knowledge base looks empty rather than wrong, which is the
  expensive way to fail. The type-table row also claimed `validate` accepts
  both spellings; it does not.

  It also documented `status: designing` as the step before `proposed`.
  `MILESTONE_STATUSES` is `['proposed', 'dispatched', 'built']`, so that note
  fails `validate`. The paragraph now says a profile may add a status of its
  own ahead of `proposed` and that validating it is the profile's job, which
  is what a downstream base actually does.

- b35d3d4: Add `pikku new app` and the registry's discovery half.

  **`pikku new app <slug> --serves <group> --personas <ids>`** adds a frontend,
  scaffolded from `pikkujs/starter-template`'s `apps/app`. It re-points the copy's
  `package.json` at its own name, dev/preview port and `--tsBuildInfoFile`, stamps
  `app: '<slug>'` onto each named persona, writes the `frontends` entry and
  re-runs the install. `pikku-build`'s `multi-app.md` described all of that as
  five files to edit by hand, including the build-cache path whose absence
  produces type errors that vanish on a clean build.

  It scaffolds from the template rather than copying the app already in the
  project: a copy drags the first app's screens, routes and nav into an audience
  that never asked for them. `--template <source>` takes any giget source, or a
  path inside the repo for an offline or vendored copy.

  The refusals matter more than the scaffolding, because the scaffolding is five
  edits and a wrong audience is a whole second app nobody needed: a `--serves`
  that names a surface rather than people, an audience that already has an app,
  a persona who already signs into another one, a slug the plan already uses for
  an existing app, and a persona no `definePersonas({…})` declares. It repairs
  its own half-states too — the directory is written before the config entry,
  and neither half survives alone.

  It stops after the install; serving the app belongs to whatever hosts it.

  **`pikku fabric addon search|get`** fill in the registry's read half, next to
  the `verify`/`publish`/`add` that were already there. Both catalogues are
  public GETs, so discovery needs no login — the question "is there already an
  addon for this?" comes up before adopting one, not after. `search` prints
  published addons ahead of OpenAPI entries, because one is built and typed
  while the other still costs a codegen round that can fail on a bad spec.
  `get` accepts every spelling in the wild — `gmail`, `addon-gmail` and
  `@pikku/addon-gmail` all reach `pikku-addon-gmail`, including the ones
  `search` itself printed.

## 0.12.38

### Patch Changes

- b31675a: pikku-scenario: how a custom dev runner bakes the actor switcher's env, and why SCENARIO_ACTOR_SECRET must be set rather than minted
- 237c061: pikku-build: link the console at the person's technical level (local console until deploy, then the Fabric stage's) and offer a picture of the main screens
- 0672bdd: pikku-build: print the app, API and console links whenever the dev stack comes up and at every hand-over
- b3e5443: OpenAPI onboarding in the skills: pikku-build picks the auth mode and documents the auth-config format and the matching sign-in or connect screen, and keeps a BUILD-REPORT.md sent with the user's okay; pikku-addon's OpenAPI reference follows the one-command install; pikku-auth documents login/username delegated sign-in.

## 0.12.37

### Patch Changes

- 46f99b2: The pikku-guide skill's capture-step example is now compiled from `examples/online-shop`, and uses named schemas. The inline `z.object` it showed before is rejected by pikku (PKU489).
- 17d8746: An addon generated with `pikku new addon --openapi` never built. Every function file declared its zod schemas next to an import of `#pikku/function`, and `pikku all` loads the file that declares a schema to convert it. At runtime `#pikku` resolves through the addon's `imports` into `dist/`, which the first build has not written yet, so every schema failed with `Could not convert Zod schema … Cannot find module …/dist/.pikku/function/index.js` and the build stopped there. Each operation's schemas now go in a sibling `<operation>.schemas.ts` that imports only zod, and the function file imports them from it.

  The generated imports also named the wrong tree. An addon's generated code lives under `.pikku/addon/`, so `#pikku/function` and `#pikku/variables/…` pointed at leaves that do not exist, and `tsc` failed even once codegen had run. They are now `#pikku/addon/function` and `#pikku/addon/variables/…`, as the hand-written addon scaffold already had them.

  `pikku validate` now reports an installed Pikku package that resolves a different copy of a type-identity package (`zod`, `kysely`, `@pikku/core`, `better-auth`) than the project as an error, `skewed-type-identity-…`, and the codegen preflight warns about it as `PKU719`. Under bun's isolated layout `@pikku/cli` can carry its own `zod` beside it in the store. Codegen then reads the app's schemas with a different zod than wrote them, and correct schemas fail to convert. The existing check only looked at dependencies linked from outside the project, so it never saw this case.

  The `pikku-build` skill now recognises an OpenAPI spec or an n8n export handed over with the request, says so, converts it first, then carries on building the app. `pikku-addon` gains an OpenAPI reference and corrects its addon import paths and build steps. `pikku-n8n-import` joins the `core` install group.

- 33b1d5a: New `pikku-report` skill for `pikku fabric report`.

  A finding is about pikku rather than about the app, and the corpus had no skill
  for filing one: the material lived inside `pikku-build/references/feature.md`
  and was reachable only in the "feature added to an existing app" mode. The new
  skill owns the workaround-first ladder, the product-vs-harness kinds, the
  strict validation rules (a resolved finding needs a workaround or a proposal; an
  unresolved one needs `--tried`), the JSON-on-stdin form, and the local spool
  (`pikku fabric findings list|flush|clear`). `pikku-build`'s reference now points
  at it instead of carrying a copy. `installGroups: [core]`.

- 0602266: New `pikku-guide` skill: how `pikku scenario guide` compiles a user guide from the scenario suite — that the run supplies only the figures and the page supplies every word, what a page must carry to teach the task, page markers, the capture step, `.guide.lock` staleness, `document: false`, and the traps that make a block come out empty or a run refused.

  `pikku-build` now sets both local secrets (`BETTER_AUTH_SECRET`, `SCENARIO_ACTOR_SECRET`) in `.env` before the first run, and says why the stack must start through `bun run dev`: a frontend launched on its own has no persona list, so the "Sign in as …" switcher silently disappears, and its dev proxy defaults to `:3000`, so beside another project's server sign-ins reach the wrong API. It also covers `pikkuSessionlessFunc` for public reads, domain tables that collide with Better Auth's `session`, and mounting the switcher on a public homepage. `pikku-scenario` lists the three silent causes of a missing switcher.

- 33b1d5a: Truth pass over the corpus and snippet-backed code fences.

  Phantom names removed: `pikku-verify` (16 hits across 10 skills — no such
  command; the real check is `pikku all`), `pikku-workflow-view`,
  `pikku-queue`/`pikku-schedule` in routing prose, and the `pikku-meta`/`pikku-db`
  tool spellings in `pikku-fabric`. Stale facts corrected in `pikku-scenario`
  (personas live in `definePersonas`, not `pikku.config.json`; `--no-browser` does
  not exist), `pikku-workflow` (generated HTTP routes, not `workflowStart`),
  `pikku-realtime` (`pikku enable events` is required), and `pikku-fabric`
  (`pikkufabric.config.json`, `-y` does not approve destructive migrations).

  Code fences can now be generated from compiled code: a fence marked
  ` ```ts snippet:<region> ` is expanded at embed time from the
  `// @snippet start <region>` regions in `examples/online-shop`, the same source
  the website's code blocks use. `SKILL_SNIPPETS` ships with the package so a
  filesystem read (`pikku skills install` from a checkout) expands the same way.
  The corpus suite fails on a fence naming a region that does not exist, a CLI
  suite fails when the embedded snippets drift from the example, and a ratchet
  pins the number of TypeScript fences still unbacked (`73`). `pikku-scenario`'s
  persona declaration is the first converted block.

## 0.12.36

### Patch Changes

- bc29716: Add `pikku-changes`, the skill for working a project's changes queue — the todo list someone files by walking a deployed stage. It covers the `pikku fabric changes list|claim|show|ask|shot|done` loop, how to read an item (their words first, then the screenshot, then the circled elements, and the source anchor only as a starting point), when a question is worth their context switch and when it is not, offering visual answers as `--kind option` attachments shot in one pass at one width, and the one-item-one-commit rule with the `Change-Id:` trailer that makes a single item revertable.

  It lived only in Fabric's own repo, so the agents that had it were the ones working inside Fabric. The queue is driven by `pikku fabric changes`, which every OSS client already has, so the skill ships with the CLI in the `fabric` install group.

- cb239e2: `pikku-scenario` and `pikku-concepts` load lean: their long sections move into references (`steps`, `personas`, `browser`, `coverage`; `bootstrap`, `language`) that the skill body links to, and the long references in `pikku-auth`, `pikku-build`, `pikku-concepts` and `pikku-react` open with a table of contents.

## 0.12.35

### Patch Changes

- 38edd34: Project the pipeline skills into verified subagents.

  A skill declares `agent:` in its frontmatter — tools, timeout, and the
  `acceptance` block a host acts on — and `pikku skills install --agent pi`
  writes one agent per skill that has it. `--agent-extensions` passes the
  host's own extensions through, for a host that fences its writers or
  routes their model.

  `pikku knowledge next` gains `--require`, naming the action kinds that
  count as done. Without it the exit code is always 0, because "there is
  work left" is the normal answer — so a post-condition pointed at a bare
  `next` asserts nothing.

- 38edd34: Drop `pikku knowledge next --require idle` from the build agent's acceptance. After a milestone is built, `next` moves on to the next unbuilt one, so the gate could only pass on a project with exactly one milestone — on any other it failed a build that had succeeded. Nothing `next` returns can assert that a particular build worked, because every kind it can return afterwards is legitimate.
- d4c0908: Add a `pikku-mantine` skill covering the three Mantine-on-Pikku rules that were only written down downstream: formatting dates the generated clients hand back, flow-relative spacing for RTL locales, and colour-scheme branching without hardcoded shades.

  The date rule is the one that earns the skill. `transformDates` revives fully-zoned ISO-8601 instants into `Date` objects and leaves every other date-shaped string alone, so a column's runtime type follows the value rather than the schema. Both ways of getting that wrong compile: a string method on a revived `Date` throws, and a raw `Date` in JSX throws `Objects are not valid as a React child` and drops the route into its error boundary. It is the most common white screen in a generated frontend and nothing in the type system catches it.

## 0.12.34

### Patch Changes

- 2f1ad31: pikku-build / pikku-architect: the plan is an order (plan, then build, never edit), not a separate seat — an unattended build no longer stops at the second milestone waiting for another agent to plan it
- 2f1ad31: knowledge plan set: refuse a milestone that already holds a readable plan. The plan is fixed once written; `plan defer` is the only way down.

## 0.12.33

### Patch Changes

- c7ea0a3: Name the neutrals, the attractors, and what the seed has to show.

  Three gaps found by building an app through this skill and then holding it
  against the design it was meant to be.

  The neutrals are never chosen. The theme JSON carries `brand` and `structure`
  and no neutral field, so every app runs its accent on Mantine's grey ramp, which
  is blue-biased. If the accent is not itself blue the mismatch lands on every
  screen at once — warm content ruled off in cold lines — and it survives a
  critique because no single screen is broken. `theming.md` now says to bias the
  whole ramp, keeping Mantine's lightness steps so contrast behaviour is
  unchanged. That file's own example was part of the problem: it set the hairline
  to `var(--mantine-color-gray-2)`, the exact cool grey the new section warns
  about.

  Mantine's `cssVariablesResolver` injects its own `:root` block at runtime, after
  the app's stylesheet, and wins on source order. A plain `:root` override is
  silently reverted: the file reads correct, the app renders the defaults, nothing
  errors. Documented, with the tripled selector that beats it.

  "Be ambitious" is encouragement, not a constraint, so `design.md` names the
  attractors instead — stock Mantine first, since untouched defaults do not look
  broken, they look finished, and an app can be entirely default without tripping
  a single symptom.

  And the gate needs something to look at: a screenshot is only evidence if the
  screen has data on it, and anything derived from today is seeded as an interval
  from `now` rather than a fixed date that decays.

- c7ea0a3: Make design something the build loop runs, not something it agrees with.

  The design guidance was sound and got skipped, for three structural reasons that are now fixed.

  `references/app.md` gains a seventh step in the milestone loop: screenshot the screens this milestone touched and look at the images, as a gate alongside the scenario. Milestones closed on green scenarios, and scenarios say nothing about how anything looks, so the one instruction that mattered lived outside the only loop that runs.

  `references/design.md` carries a working way to take that screenshot — headless Chrome over CDP, signing in through the dev actor switcher — because an instruction with no mechanism behind it is one that gets skipped. It also says the component kit is a floor and not a ceiling: an app has to grow the component that draws the thing it is actually about, and the furniture eight pages would otherwise copy-paste, or every screen comes out as `Card` + `Stack` + `Text`.

  `references/theming.md` gives the colours `brand` has no field for a home — `covered`, `open`, a recessed surface, a hairline — as named custom properties in both colour schemes. Without one, "don't hardcode colours per component" is broken by the agent that just wrote it down, because the value has nowhere else to go.

- c7ea0a3: Offer to mock the screens before building them

  `pikku-build` now asks, in §1's single question round, whether the user wants
  the main screens drawn as one self-contained HTML page before any milestone is
  built. The theme is authored first and the mock drawn from its values, so
  approving the mock approves what actually ships; the page then becomes source of
  truth for the screens and the milestones are read off it.

## 0.12.32

### Patch Changes

- 828b5b5: `pikku-knowledge` now says that a milestone which has reached `built` is closed: neither its note nor its plan is edited again. The rule was implied by everything around it and written down nowhere, so an agent tidying a finished milestone was doing something the skill never told it not to.

  The reasoning is in the skill: `progress` fails when what shipped contradicts the plan, which is not a check at all if the losing side may be rewritten, and `attempts:` brakes a note nothing can satisfy by watching its content change. Both only hold while a finished plan stays still. What to do instead — a new milestone, a reconciliation, or a decision note that supersedes it — is spelled out per case, along with the one exception, the `statusAt:` / `attempts:` bookkeeping the loop owns at any status.

## 0.12.31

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

## 0.12.30

### Patch Changes

- 9c5aa96: dev/serve: always inject the local content service

  `pikku dev` and `pikku serve` only built `LocalContent` when `pikku.config.json`
  declared a `content` block, so a project without one type-checks, renders and
  starts clean and then throws the first time anything uploads a file. Every field
  already had a default, so the block was gating a service that needed no
  configuration. It is now always constructed; the `content` block still overrides
  the storage path, URL prefixes and size limit.

  Also documents it in the `pikku-services` skill: these singletons arrive as
  `existingServices` and are never named in `services.ts`, so their absence there
  is not evidence they are off — which is what makes the `if (!content) throw`
  guard the skill already forbids look justified.

- 5e2a579: pikku-wiring: document how an MCP tool is actually reached

  `references/mcp.md` ended with a standalone `PikkuMCPServer` bootstrap — a
  `start.ts` that builds services, loads `mcp.gen.json` and calls `connectStdio()`.
  Nothing in a `pikku dev` / `pikku serve` / deployed app does that: the runtime
  mounts the MCP server itself at `/mcp` (`mcpPath` to move it) whenever
  `mcp.gen.json` has at least one entry. An agent following the old section wrote a
  server process nobody runs, and then could not tell the person who asked for the
  tool where to point their assistant.

  Replaces it with the reachable URL, the two things that read as breakage — the
  mount is skipped while there is nothing to serve, and correct MCP wiring has no
  `wires/mcp` directory and no `mcp` config block — and the instruction to hand over
  the URL. Swaps the stdio-logger red flag for a `/mcp` 404 one.

## 0.12.29

### Patch Changes

- 96b65ae: Document how an addon ships database tables: `pikku db export`, the artifact the
  consumer resolves through the package name, and the silent failure when it is
  neither exported nor packed.
- c4ee98d: **pikku-build** gains `references/design.md`: the composition doctrine that no theme can supply. An app built to the letter of the skill still came out looking like nobody had decided anything — a form at the top of every list screen, sixty identical cards each carrying two filled buttons, an "urgent" group holding half the fridge, a scaffolded login page with a Google button the app had no credentials for, and the whole thing judged against a dev database full of `Ripe peaches d193e2aa` left behind by scenario runs. The new reference names the bar (six questions a screen has to answer), the composition rules that get it there, the screens agents forget — login, navigation, empty states — and the reset-and-restart that has to happen before any of it is judged. §8 now says out loud that half of it belongs at §6, because a design pass over eight finished milestones is a repaint.
- f99547e: Two things an agent building a vision feature had to discover by reading source. **pikku-agent** now documents `attachments`: the `data`/`url` split, that a `url` is downloaded server-side (so a caller-supplied one is an SSRF surface the runner's host allowlist exists for), that the model id — not the provider prefix — decides whether an image is read at all, and that reading a picture into typed data is the tool-free case `output` was waiting for. **pikku-fabric** gains "Reaching a model": `pikku dev` builds the `agentRunner` from a matching `OPENAI_BASE_URL`/`OPENAI_API_KEY` or `LITELLM_PROXY_URL`/`LITELLM_API_KEY` pair and otherwise 503s every agent with `AIProviderNotConfiguredError`, and `pikku fabric llm key --env` is the one command that fills either pair in from the Fabric AI gateway.

## 0.12.28

### Patch Changes

- 591593a: Document `pikku knowledge next` in the `pikku-knowledge` skill: what the six actions mean,
  that `reason` is machine wording never to be repeated to a person, and that `ask-user`
  carries a separate `question` whose empty `options` list means offer free text rather than
  invent choices.
- 591593a: Document the two frontmatter keys a driving loop writes, in `pikku-knowledge`.

  `statusAt:` and `attempts:` are bookkeeping rather than content, and an agent
  that rewrites a note has to know not to hand-edit them — clearing `attempts:`
  hands back a budget that exists to stop a note nothing can satisfy being
  rewritten forever.

  Also corrects the status vocabulary: it is `designing` → `proposed` →
  `dispatched` → `built`. The skill said `proposed` → `dispatched` → `built`,
  "nothing else", while `validate` has always accepted `designing`.

- f5a8ee4: Teach `pikku-kysely` to count round trips.

  The skill documented the query builder API but said nothing about how many times
  a function body crosses the wire, so generated functions routinely awaited four
  or five queries in series — invisible locally, a stacked latency in a deployed
  stage. Adds the four shapes that collapse: independent reads into `Promise.all`,
  parent-then-children into the `jsonArrayFrom` helpers already documented below
  it, read-then-write into one `returning()`/`onConflict` statement that also
  closes the race, and a read that only feeds the next `where` into a subquery or
  CTE. Plus the correction that a transaction adds round trips rather than
  removing them.

## 0.12.27

### Patch Changes

- 28f39f2: Add the `pikku-blueprint-to-fabric` and `pikku-admin-to-fabric` skills, which rebuild a legacy app (and its generated back-office admin) as a Fabric app from a `.knowledge/` Product Blueprint.

  Both skills were written against an older corpus, so every cross-reference is repointed at the skill that owns the material today: `pikku-queue`/`pikku-cron`/`pikku-http` to `pikku-wiring`, `pikku-better-auth` to `pikku-auth`, `pikku-react-query` to `pikku-react`, `pikku-feature` to `pikku-build`. Four steps named skills that no longer exist at all and are rewritten rather than repointed — the post-clone cleanup, the AOP verification loop, versioning, and the Stage 9 parity check. The stale `wireVariable`/`wireSecret` names are corrected to `defineVariable`/`defineSecret`.

  `scripts/inventory.mjs` now exits non-zero with the reason when the blueprint directory is missing, a required file is absent, a file is unparseable, or an expected array has the wrong shape. It previously swallowed all of those and printed a table of zeros, which reads as a small app rather than an unusable blueprint.

## 0.12.26

### Patch Changes

- 206dc04: pikku-auth's Better Auth reference gains two-factor, security hardening and post-signup hooks
- 206dc04: pikku-react's client reference now says what `transformDate: true` costs you: a fully-zoned ISO instant arrives as a `Date` while a bare or zoneless date stays a string, so one field's runtime type follows the value — a string method on a revived one throws, and a raw one in JSX crashes the route.
- 206dc04: Add `pikku-a11y`, `pikku-seo`, `pikku-permissions`, `pikku-list-query` and
  `pikku-realtime`, which lived in Fabric's sandbox image and are not about Fabric.

  None of them needs a sandbox, a console or the `fabric` CLI, so a local project
  gets the same guidance the hosted build agent has been getting. `pikku-realtime`
  carries the SSE and channel patterns inline rather than pointing at a scaffold
  command that only exists inside Fabric.

- 206dc04: pikku-build's multi-app reference now says how to decide it is two apps, not just how to clone one
- 206dc04: The corpus now fails on a bare `fabric` command, which the OSS reader has no binary for
- 206dc04: Three review fixes across the wiring skills: pikku-list-query now caps `limit` and reads `filter` as the recursive AND/OR tree it is (a `'status' in filter` check silently returns unfiltered rows for a group or an operator leaf); pikku-realtime warns that `/events/:topic` is unauthenticated so a topic must carry a projection rather than `returningAll()`, and invalidates the `[name, input]` query key instead of hand-patching a `ListOutput`; pikku-workflow replaces "each step is its own transaction" — pikku opens none — with where atomicity actually comes from, plus provider idempotency keys for retried external side effects.
- 206dc04: Give `pikku-architect`, `pikku-build`, `pikku-knowledge` and
  `pikku-software-archaeology` an `installGroups`. A skill with none is skipped
  whenever any group is requested, so `pikku skills install --core` never
  installed these four — including the archaeology skill other tooling documents
  as installed by that command.

  Also qualify pikku-i18n's "do not wrap `m`" rule: wrapping the namespace is a
  real tradeoff (it forgoes per-message tree-shaking) rather than a mistake, and
  is worth it when it buys something the gate cannot, such as debug masking.

- 206dc04: Give `pikku-workflow` the "should this even BE a workflow?" section: the
  external-boundary test, the checkout-with/without-payment split, "one durable
  step is a queue worker, not a workflow", and "atomicity is a TRANSACTION, not a
  workflow". It answers the question that comes before choosing a factory, and it
  was only written down in Fabric's copy of the skill.

## 0.12.25

### Patch Changes

- 498662a: Measure a finished milestone against its plan, with `pikku knowledge plan progress`.

  The reconciliation itself already existed — `planShortfall` reads pikku's generated meta under `.pikku/` and answers "was this planned function written, this route wired, this `pikkuScenario` exported" by set membership. Nothing in the CLI could run it, so the only thing closing a milestone was the build agent's own account of what it had done.

  `pikku knowledge plan progress <milestone>` prints what the milestone still owes, separating what BLOCKS (the first pass) from what a later pass picks up, and exits non-zero while anything blocks. Its problems include the two checks no meta covers: a browser scenario that opens a page and asserts it is still on it, and an `on delete cascade` the plan promised that no migration declares.

  Two skills follow it. The new `pikku-architect` writes the plan against the milestone note through `pikku knowledge plan set`, as a seat separate from the build — a builder who writes its own plan can build a fraction, plan only that fraction, and certify itself complete. `pikku-build` now plans each milestone before building it (§5a) and closes it on `plan progress` rather than on memory (§6a), with `pikku knowledge plan defer` as the only way an unbuilt item leaves the first pass.

  Two things `plan set` needed before an architect could actually satisfy it: it now refuses a `covers` entry naming a note that does not exist, or carrying a hash that is not that note's current one — and names the correct hash, which is also the only way to obtain one. Unchecked, a placeholder hash was accepted and the note it claimed read as edited-since from the moment the milestone shipped, dropping silently back into a backlog nobody had planned. The plan's build rendering no longer names a runtime-specific command for creating a frontend, since two builds read it and each creates one a different way.

- e0bf0ce: Add a `pikku-webhook` skill covering the outgoing webhook primitive — `WebhookService` / `QueueWebhookService`, the `pikku-outgoing-webhooks` queue worker, `scaffold.webhook`, `config.webhook` (signing secret, header, retries, SSRF allowlist), receiver-side verification, and `KyselyWebhookService`'s delivery/attempt history. The corpus previously mentioned it in one table row, so agents hand-rolled `fetch` + HMAC instead of using it.

## 0.12.24

### Patch Changes

- 202cb72: Refuse a scenario step whose prose opens with its own actor (PKU681). The
  reporter already renders the actor as the sentence's subject, so a step
  authored as `'sam' creates the client` and run as `{ actor: actors.sam }`
  reads "Given sam 'sam' creates the client" — and the hardcoded name desyncs
  the moment the call site changes actor. Only the subject position is refused:
  naming someone else mid-sentence, or an actor keyed after a role noun used as
  a noun ("creates the admin client"), is left alone.

## 0.12.23

### Patch Changes

- f4e2e89: Add file attachments to `EmailService`.

  `BaseSendEmailInput` gains an optional `attachments: EmailAttachment[]`, so it is
  available on all three input variants — text, HTML and template. The new
  `EmailAttachment` type is exported from `@pikku/core/services` alongside the
  input types, and is shaped so that mapping it onto Resend, SendGrid, Nodemailer
  or SES v2 is a straight field rename rather than a translation.

  `content` is `Uint8Array | string`, where a string is always read as base64.
  Both forms are accepted because both are what callers already hold: bytes come
  out of a fetch or a file read, and base64 comes out of a database column or a
  provider API. `Buffer` is deliberately absent from the type — it is a subclass
  of `Uint8Array`, so Node callers can still pass one, while the type stays usable
  in Cloudflare Workers, where `Buffer` does not exist.

  `LocalEmailService` now logs attachment metadata — filename, content type,
  content id, disposition and content length — instead of dropping the field
  silently. The content itself is deliberately not logged.

  The template-rendering wrapper documented in the emails skill rebuilt its
  delegate payload field by field and therefore dropped `attachments`; it now
  forwards them.

- 9022169: Cover `pikku persona run`, and give the corpus a CLI command inventory.

  `pikku doc` computes the `#pikku/*` API surface and lists no CLI commands, so
  for anything invoked as `pikku <cmd>` the skills corpus is the only place it
  exists. Two things were missing from it.

  `pikku-scenario` covered declaring personas but not running one. Its new
  `references/persona-run.md` covers the virtual-user run: the seven dispositions
  and what each one is for, the three credentials and which wins, the budget and
  `--seed` replay, why production takes only `accountable` and why that rule is
  checked at build time and again at sign-in, the role check that happens before
  the first step, and `sync` / `list` / `secret`.

  `pikku-concepts` gains a one-line-per-command inventory of the CLI, grouped by
  what you are doing and pointing at the skill that teaches each one. A dash means
  no skill covers it beyond that line, which is a reason to read `--help` rather
  than assume the command does what its name suggests.

- acca415: Consolidate the skills corpus from 63 skills to 21.

  The corpus had grown one skill per package and one per transport, so an agent's
  first decision was a routing problem — which of ten wiring skills, which of five
  auth skills — before it could reach anything that helped. Most of what those
  skills carried was signatures and option keys, which `pikku doc` computes from
  the compiler and cannot go stale.

  Each family collapses to one chooser skill plus per-topic `references/*.md`. The
  chooser answers the question the compiler cannot: which thing to pick, what
  differs between the options, and what goes wrong silently. The families:

  - `pikku-deploy` — eight runtime skills
  - `pikku-service-backends` — six adapter skills, organised by the core interface
    they implement rather than by vendor
  - `pikku-wiring` — ten transport skills
  - `pikku-auth` — five skills that all answered "who is this and may they",
    fronted by the authentication-versus-authorization distinction
  - `pikku-services` — services, config, audit and logging
  - `pikku-agent` — the agent, its runner and the voice middlewares
  - `pikku-react` and `pikku-i18n` — the client and localisation families
  - `pikku-meta` — project metadata, contract versioning and the dependency audit
  - `pikku-build` — the three build modes, feature work and post-clone cleanup
  - `pikku-software-archaeology` and `pikku-fabric` — each gains its second phase

  The doc-surface routing table (`LEAF_EDITORIAL`) points at the merged skills, and
  the fabric install group is back to what it names: skills about Fabric.

## 0.12.22

### Patch Changes

- 5ace170: Fix the `#pikku` import specifiers the skills teach.

  Twenty-five examples across ten skills named a leaf that does not export the
  symbol — `pikkuAuth`/`pikkuPermission`/`addGlobalPermission` from `#pikku/function`
  (they are in `#pikku/auth`), `addHTTPMiddleware` from `#pikku/http` (`#pikku/middleware`),
  `pikkuServices`/`pikkuWireServices` from `#pikku/function` (`#pikku/setup`),
  `pikkuWorkflowFunc` from `#pikku/function` (`#pikku/workflow`), `pikkuScenario` and
  friends from `#pikku/scenario` and from `#pikku/workflow/pikku-workflow-types.gen.js`
  (`#pikku/scenarios`), and `defineSystemRole` from a bare `#pikku` (`#pikku/scopes`).

  `pikku-addon` also claimed an addon authors against `#pikku/addon/function` and
  `#pikku/addon/setup`. It does not: `pikku new addon` writes an `imports` map that
  points `#pikku/*` at the addon's own `.pikku/addon/` tree, so an addon uses the
  same subpaths an application does. The `addon` segment is the package's business,
  never part of a specifier.

  An agent following these wrote a file that took schema generation red —
  `Package import specifier "#pikku" is not defined in package .../packages/functions/package.json`
  — which is a failure the example, not the agent, was responsible for.

## 0.12.21

### Patch Changes

- 77ae071: `pikku fabric report` sends a finding — something about pikku that cost an agent time — to fabric. It needs a login but no linked project: a finding is about the framework rather than about anyone's project, and the reports worth having most come from checkouts that have nothing to name.

  The finding can be given as JSON on stdin (`--stdin`) instead of as flags. Half the fields are prose, and prose carries apostrophes, quotes, backticks and newlines — every one a shell metacharacter before it is a character in a sentence — so an error message pasted into `--error` used to break the command at its first newline. The same schema validates either path.

  Nothing is written to the repo, so nothing goes stale on an abandoned branch, and the terminal prints exactly what left the machine. Reporting never fails a build.

  A finding that cannot be sent is held in `~/.fabric/findings` rather than dropped: logged out, unlinked, or fabric unreachable are the states a finding is most likely to be describing, and a scaffold that never got far enough to log in is exactly the thing worth hearing about. The queue drains on the next report that succeeds, keeps the project each finding was filed against, and is bounded at 100. `pikku fabric findings list`, `flush` and `clear` inspect and control it.

  The resolved `@pikku/*` versions are read off the installed tree rather than out of `package.json`, since a range says nothing about what actually ran. A skewed tree and a package resolving through a workspace or link are both flagged, because either is a reason to read the finding differently.

  The `pikku-feature` skill now tells an agent when to file one: work around it first, investigate only when there is no workaround, report at the depth already reached, and never patch pikku itself from inside a project that is using it.

- 32d1280: Prefix the better-auth plugin factories with `pikku`: `pikkuActor`, `pikkuBan`,
  `pikkuFabric`, `pikkuDelegatedAuth` and `pikkuCredentialOAuth`.

  A `betterAuth({ plugins: [...] })` array mixes this package's plugins with
  better-auth's own, and until now nothing at the call site told them apart —
  `plugins: [actor(...), ban(), fabric(...), organization()]` reads as four
  plugins from one place when only the last is better-auth's. The prefix says
  which package a plugin came from where it is actually wired.

  The old names are still exported as deprecated aliases bound to the same
  functions, so no import has to change. Nothing about the plugins themselves
  moved: the `id` each registers under — `pikku-ban`, `actor`, `fabric`,
  `delegated-auth`, `credential-oauth` — is unchanged, so no deployed database or
  session is affected.

  The pieces that read a plugin's _export_ name rather than its id accept both:
  `PLUGIN_REGISTRY` is keyed under the prefixed and the bare name, and the
  `pikku validate` ban/actor checks and the `scaffold.userAdmin` ban check count
  either spelling as wired. Their messages now point at the new names.

## 0.12.20

### Patch Changes

- 7a15c9c: An actor credential is one persona's, not everyone's

  `SCENARIO_ACTOR_SECRET` was a skeleton key. Anyone holding it could post any
  `actor: true` address to `/auth/sign-in/actor` and get that persona's session —
  including the `admin` persona, which provisioning grants real admin. The browser
  switcher held it too, baked into the dev bundle as `VITE_SCENARIO_ACTOR_SECRET`,
  so "the reviewer can sign in as each kind of user" and "the reviewer's bundle is
  entitled to every persona" were the same fact.

  It is now a root that credentials derive from, never one that is presented:

  ```ts
  deriveActorSecret(root, email) // HKDF-expanded HMAC-SHA256 over the address
  ```

  The endpoint re-derives the expected value for whichever address is signing in
  and compares, so nothing is stored or looked up, a credential minted for one
  persona is refused for every other, and rotating the root invalidates all of
  them at once. The root itself is no longer a valid credential, and a root under
  32 characters refuses the endpoint rather than deriving weak credentials from
  it — the server log says why, the client is not told.

  What that buys, in the places that used to need the whole key:

  - **`pikku dev`** mints one credential per declared persona into
    `VITE_DEV_ACTOR_SECRETS` and no longer writes `VITE_SCENARIO_ACTOR_SECRET` at
    all. The root stays on the server.
  - **`pikku persona secret <id>`** mints them for anything else, and a run given
    `PIKKU_PERSONA_SECRETS=id=secret,…` can sign in as those personas and no
    others — asking for one outside the list throws naming the persona instead of
    falling back to the root.

  `useDevActors()` and `<DevActorSwitcher />` take `secrets` (one per address)
  where they took `secret`, and an actor with no credential is no longer offered
  rather than rendering a row that 401s. `HttpPersonasConfig.secret` and the
  Playwright provider's `secret` additionally accept a resolver, which is how a
  partially-credentialled run is expressed.

- ee9da9e: pikku-react now covers linking from a Mantine element: `component={Link}` widens the router generic to `AnyRouter` and stops checking `to` and `params`, so the skill teaches a wrapped typed `Link` reached through `renderRoot` instead.
- 7d641f3: The three build skills now draw the line between the manual click-through (a smoke check, for layout) and verification: anything worth driving through the UI belongs in a scenario's browser step, not in a browser session steered by hand that nothing re-runs.
- ee9da9e: The hardcoded-copy check stops flagging a feature's own name

  Two rules disagreed. `runScenarioFileChecks` requires every `pikkuFeature` to
  live in a `*.scenario.ts`, and moving one there is what put it in front of the
  hardcoded-copy check — which then flagged the feature's own `name` because the
  app catalogue happens to hold the same word:

  ```
  name: 'Downloads',   → ✗ "Downloads" → nav__downloads | downloads__title
  ```

  Complying with the first rule created violations of the second, and the advice
  — read the string from the app catalogue — would tie the Console's language to
  the product's. `name`, `description` and `template` declared directly on a
  `pikkuFeature`, `pikkuScenario` or `pikkuScenarioStep` are Console meta and are
  now skipped. A `name` nested deeper — `getByRole('button', { name: 'Speichern'
})` — is a selector built out of UI copy and is still caught.

## 0.12.19

### Patch Changes

- f1ccfe3: A step ladder reads as one paragraph, not a list of restatements

  Every step prefixed its actor with `the `, named that actor again, and repeated
  the phase keyword. A three-step run by one person said their name three times
  and `Given` three times, only read as English when the persona key happened to
  be a role noun, and never said who that person was — the fabric template's own
  placeholder came out as `the nadia opens /app`.

  ```
  Given yasser (the founder) signs in
  When  yasser opens the dashboard
  And   sees the audit log
  And   nadia reviews the invite
  ```

  The article is gone: the actor key is the subject verbatim, so a persona named
  after a person reads as that person. A repeated phase reads as `And`, the way
  Gherkin has always written it. A step that continues both the phase and the
  actor drops the repeated subject, because English drops a repeated subject in a
  compound predicate — it takes both, since eliding across a phase change gives
  `When opens the dashboard`, and a pronoun rather than a name would give `they
sees`, step templates being authored in the third person singular.

  An actor is introduced once, by the persona's `jobTitle` — prose someone wrote
  for a reader. `roles` is authorisation, so a persona whose only description is a
  `reviewer` grant gets no introduction rather than one assembled out of grants.
  A row carries `sentenceWithRole` alongside `sentence`, set only where an actor
  is first named, so a renderer can offer the introduction as a toggle without
  parsing a composed sentence back apart.

  `{placeholder}` filling, the `#ordinal` lookup for repeated step names and an
  actorless step reading as its description alone are all unchanged.

## 0.12.18

### Patch Changes

- 7d8082a: Add `pikku fabric variables set` and `pikku fabric variables get`

  `secrets` was the only stage-scoped store the CLI exposed, so a value declared
  with `defineVariable` could be set locally through `.env` and not at all on a
  deployed stage — `variables.get('NAME')` compiled, ran, and answered `undefined`
  forever, with nothing saying why. The fabric API already had
  `setStageConsoleVariable` and `getStageConsoleVariable`; only the CLI surface was
  missing.

  `set` stores the value the way `LocalVariablesService` reads one: `JSON.parse`,
  falling back to the raw string. `--value true` is therefore the boolean on a
  stage exactly as it is from `.env`, and `--value '"true"'` is the string. `get`
  prints the stored value as JSON so the two are distinguishable, which is usually
  why you are looking.

  Variables are not sealed and are readable back — that is the difference from
  `secrets`, and anything that would hurt to print belongs in `secrets set`.

## 0.12.17

### Patch Changes

- a3deea4: Document machine authentication as middleware that sets a session. A caller with an identity (a sandbox, a deployed container, a machine host) is resolved once in `addHTTPMiddleware('*')`, which calls `setSession`; the function is then a plain `pikkuFunc` gated with `scopes` and reads `session`, rather than verifying the bearer token in its own body or in a `permissions` check that returns `true`.

  The middleware skill also spells out why this cannot be `addTagMiddleware`: tag middleware runs inside `runPikkuFunc`, which the RPC dispatch calls without a `sessionService`, so a session set there never reaches a function invoked over `POST /rpc/:rpcName`.

- 30e390b: Skills now name the three languages a project has, and refuse to let them
  collapse into one.

  An agent building a doctor's portal for a German practice read "the entire UI is
  German" as an instruction about the codebase. It shipped
  `project.inlang/settings.json` with `baseLocale: "de"` and no `en.json` — which
  broke `--add-locale` permanently — alongside RPC functions `getUebersicht` and
  `getPatientendetail`, components `Zeitstrahl` and `AufmerksamkeitStreifen`, and
  database tables `vorgang` and `ereignis`. Nothing in the skills had ever told it
  these were three separate decisions, so it made one.

  `pikku-concepts` now carries the canonical statement — identifiers are always
  English and no setting changes that; meta (`description`, `title`, `template`)
  follows `locale` in `pikku.config.json`; the product's UI language lives in the
  message catalogue with `defaultLocale`, never in `baseLocale`. `pikku-build-app`
  §1a asks the question and writes the answer into the config; `pikku-scenario`
  splits step identifiers from step prose and admits where the English-only
  reporter frame still shows through; `pikku-i18n` states why `baseLocale` stays
  `en` and what to set instead. `pikku-build-quick`, `pikku-build-platform`,
  `pikku-feature` and `pikku-fabric` carry the short form.

## 0.12.16

### Patch Changes

- 0b1bf53: `pikku dev` turns actor quick login on and mints its secret; `pikku serve` never
  does

  Which command is running is the thing that knows whether "sign in as <persona>"
  should work, so the two server commands now say so rather than leaving it to
  whatever the environment happens to contain.

  `pikku dev` sets `PIKKU_DEV_ACTOR_SIGN_IN` before it loads the project and, if no
  actor secret is set, mints a cryptographically random one for the run under both
  `SCENARIO_ACTOR_SECRET` and the `VITE_`-prefixed copy the dev frontend can
  actually read — only prefixed variables reach `import.meta.env`, and the switcher
  runs in the browser. Requiring every contributor to hand-manage a secret for a
  server that is trusted with the database anyway bought nothing and cost setup
  friction on every machine. An explicitly-set secret always wins: a project
  pointing its scenario runs and its dev server at one value has to keep that
  value. The minted one lives only in this process's environment, so it is gone
  when the server stops and yesterday's cannot sign anything in today. Both cases
  are logged, naming where the secret came from — the previous silence is what made
  a missing control unanswerable from outside the container. Where the two names
  disagree the command says so instead of picking one quietly, because that
  disagreement presents as "the switcher signs in nowhere".

  `pikku serve` is the production server command and does the opposite: it clears
  the marker outright, so an inherited environment cannot switch passwordless
  sign-in on behind the operator, and it warns when it had something to clear. What
  it deliberately leaves alone is `PIKKU_ALLOW_ACTOR_SIGN_IN` — scenario suites have
  to be able to run against a deployed stage, and that opt-in is the supported way
  to say so.

  `pikku validate`'s fix hint for a project with personas but no actor sign-in no
  longer tells people to control the endpoint by withholding the secret, which is
  no longer how it is controlled, and the `pikku-better-auth` skill documents the
  gate, the two escape hatches, and the two distinct refusals.

- 8519a73: Say plainly that the dev seed is local only. No deploy applies it, so the test for a row is not whether it looks realistic but whether the app would be broken without it in production — a venue, a catalogue, a tenant is configuration and belongs in a migration. Names the failure it causes: a stage whose pages return 200 while its first data read throws.

## 0.12.15

### Patch Changes

- 56d6fde: Tag the skills Fabric sandboxes rely on with `installGroups: [fabric]`, so `pikku skills install --fabric` pulls them
- 56d6fde: `pikku-info` becomes `pikku-meta`, and now owns the whole metadata surface rather
  than the four `pikku info` tables.

  Fifty-one skills already open with "Discover before editing. Run the relevant
  `pikku meta ... --json`", and no skill documented that command — the one that did
  exist covered a different, smaller command and was named after it. It also carried
  no `installGroups`, so `pikku skills install --core` never installed it and agents
  never saw it at all.

  It now covers reading (`context`, `functions`, `schemas`, `workflows`, `wires`,
  `permissions`, `middleware`, `clients`), changing (`pikku meta apply` — the batch
  contract, which properties each kind accepts, and why one `pikku all` at the end
  beats one per property), and keeps the `pikku info` tables as the human-readable
  view. `installGroups: [core]` means it ships.

## 0.12.14

### Patch Changes

- 4058c3a: A default skills install is now the seventeen that teach a `#pikku/*` door, not everything
- 4058c3a: `pikku doc --ai` now names the skill that teaches each door, and pikku-concepts sends you there first
- 4058c3a: Gate the door-to-skill table so it cannot name a skill a default install does not get
- 9d48e8a: Fail `pikku fabric validate` when a scenario step hardcodes a string the message catalogue already owns.

  A browser step that says `getByLabel('Full Name')` passes only while the app happens to render the base locale, and any copy edit turns it into a selector timeout that points at the wizard rather than at the rename that caused it. Validate now reads each `apps/<app>/messages/<baseLocale>.json` and errors on any string in a `*.steps.ts` / `*.scenario.ts` that is verbatim a catalogue value, naming the key to use.

  It scans every literal rather than only the ones sitting in a `getBy*` call, because copy passed to a project helper — `pick('Where would you like to work?', …)` — reaches the DOM just the same. Comments are stripped first, since the prose around a step quotes the copy it is explaining. A project with no inlang app is not scanned, and a string the catalogue does not own (a test id, a fixture filename) is left alone.

  The `pikku-scenario` skill gains the corresponding rule, including typing the lookup off the catalogue JSON rather than the generated Paraglide output, so a renamed key is a compile error instead of a run-time timeout.

- 4058c3a: Add a `client` install group, so frontend-facing skills can be pulled without the whole `core` set: `pikku skills install --client`. `installGroups` has always been a list and the resolver installs a skill if _any_ requested group matches, so `[core, client]` keeps every existing `--core` install identical.

  Tagged `[core, client]`: `pikku-react`, `pikku-react-query`, `pikku-workflows-client`, `pikku-paraglide`, `pikku-i18n`, `pikku-rtl`.

- 4058c3a: Correct the `fabric` install group, which had drifted into a catch-all. It now holds only the two skills a Fabric sandbox agent actually needs: `pikku-fabric` and `pikku-ai-voice` (Fabric apps use voice I/O, and it was reaching nobody).

  Moved to `core`, because they describe general Pikku work rather than anything Fabric-specific: `pikku-software-archaeology`, `pikku-product-second-opinion`, `pikku-schema-cfworker` (the Fabric template's Workers entry files are generated, so no agent ever writes `CFWorkerSchemaService`), `pikku-deploy-cloudflare` and `pikku-fabric-debug` (Fabric deploys and reads logs through CI, not through the app agent).

  Deleted `pikku-tag-middleware`, a tombstone pointing at `pikku-middleware`. It carried no `installGroups`, so it never installed anywhere and only cost a name in the corpus.

  Dropped `pikku-build-app`, `pikku-build-quick` and `pikku-build-platform` out of `core`. They are whole-app build procedures that duplicate whatever the host agent's own prompt already says, so auto-installing them into every project put three rival build modes in the picker. They still ship in the package and install with `--only`.

- 4058c3a: Drop seven single-door skills out of the core install group

  `--core` installed a reference skill for every transport whether or not a
  project used one. The seven moved here (`pikku-services`, `pikku-queue`,
  `pikku-cli`, `pikku-trigger`, `pikku-schedule`, `pikku-schema-ajv`,
  `pikku-schema-cfworker`) join the deploy and adapter skills as `--only`
  installs, so a project that wires a queue asks for the queue skill.

  Measured against 24 fabric build runs, none of the seven was loaded once,
  while their descriptions sat in the picker on every turn.

## 0.12.13

### Patch Changes

- 58cb0f8: Scaffold an addon whose exports point at the leaf its codegen actually writes

  `pikku all` roots an addon's generated tree at `.pikku/addon/`, but `pikku new
addon` still wrote the pre-split targets: `./.pikku/*` resolved to
  `./dist/.pikku/*` and the internal RPC map to `./dist/.pikku/rpc/...`, neither of
  which exists in the published package. The subpaths a consumer writes are
  unchanged — only the targets gain the `addon` segment.

  The addon manifest reference in the `pikku-addon` skill described the same
  package.json one migration further back, with `imports` and `exports` naming the
  source tree and `files: ["dist", ".pikku"]` shipping `.ts` files Node cannot
  load. It now documents the built layout, and why `imports` and tsconfig `paths`
  deliberately point at different trees.

  The plain scaffold — no `--secret`, `--oauth` or `--credential` — built its API
  service with `new XService(variables)` against a class declaring no constructor,
  so `pikku new addon <name>` produced a package that did not typecheck until the
  author deleted the argument. Only the authenticating variants take one.

## 0.12.12

### Patch Changes

- 8d6a6bc: fix(cli): a scaffold flag says a surface exists, not who may call it

  `scaffold.<feature>` accepted an `auth` field, and the generated wrapper emitted
  it onto the wired function. That put authentication in two places at once: the
  target function already declares whether it needs a session, its wiring, its
  scopes and its addon gate already refine it, and `runPikkuFunc` already enforces
  all of that on every call. The scaffold flag only stacked a coarser gate in
  front of the one that actually decides, and — being a config field — it could
  disagree with the function it was gating.

  `PikkuScaffoldFeature` is now `boolean | { path?: string }`. It answers two
  things and no more: whether the surface is generated, and where the file is
  written. A feature that was `{ "auth": false }` becomes plain `true`, and
  `pikku enable` loses its `--noAuth` flag along with the dimension it set.

  The six generators that took the flag no longer take one. The four that generate
  a dispatcher — public RPC, public agent, workflow routes and the events channel
  — now emit a fixed `auth: false`. That is the wrapper declining to gate, not the
  scaffold declaring the surface public: `rpcCaller` forwards to whichever
  function the caller named, and that function's own `auth`, permissions, scopes
  and addon gate are what decide. Emitting nothing would not be neutral, since a
  wiring without `auth` requires a session and would reject the call before the
  gate that decides ever ran. The two that generate scoped admin functions — user
  admin and virtual users — emit no `auth`, because they are `pikkuFunc` with
  their own `scopes`: session-required by construction, and the deciding function
  rather than a wrapper in front of one.

  The legacy `'auth'` / `'no-auth'` string values are gone with it. A bare string
  is still refused rather than read as a `path`: under `boolean | object` no
  string is valid, so guessing one would turn a typo into a generated file nobody
  asked for.

- 31ad85f: fix(emails): escape substituted values in the generated email renderer

  `renderEmailTemplate` spliced values into HTML unescaped and looped substitution
  until it reached a fixed point, so a value containing `"` broke out of the
  attribute it landed in, a value containing markup was injected verbatim, and a
  value containing `{{...}}` was re-expanded as a template on the next pass. An
  ordinary CSS font stack from `theme.json` was enough to corrupt the document.

  Rendering is now layered by trust. Partials are inlined first; `theme.*` and
  `t.*` are expanded next as template-author input; caller `data` is substituted in
  a single pass that is never rescanned. Values are HTML-escaped in `.html` output
  and left raw in `.subject.txt` / `.text.txt`. `{{content}}` and partials stay
  raw, and `{{{value}}}` is a new opt-in raw form. The console's email preview uses
  the same renderer, so previews match what is sent.

## 0.12.11

### Patch Changes

- 7722ceb: Split the addon leaf so an application cannot shadow a linked addon's own

  An addon authored its services through `#pikku/addon`, and so did an
  application installing one. Node keeps those apart — `#pikku/*` is a
  package-private subpath import, resolved against the addon's own
  `package.json` — but tsconfig `paths` are global to a tsx process, and every
  runtime template maps `#pikku/*` onto a sibling package. A linked addon's
  `#pikku/addon` was resolved against the _application's_ leaf, which holds the
  install half and none of the authoring exports, and every template failed to
  boot with `does not provide an export named 'pikkuAddonServices'`.

  The authoring half now sits at `#pikku/addon/setup`. An application generates a
  flat `.pikku/<leaf>`, so there is nothing there for that specifier to match and
  the resolver falls back to Node, which reads the addon's own imports. Addons
  declaring themselves import `pikkuAddonConfig`, `pikkuAddonServices` and
  `pikkuAddonWireServices` from `#pikku/addon/setup`; `wireAddon` and
  `wireRemoteAddon` stay at `#pikku/addon`.

  `wireAddon` and `wireRemoteAddon` also move off `@pikku/core/rpc` onto
  `@pikku/core/addon`. Being reached over rpc is how an addon is called rather
  than what it is, and it put the whole addon surface behind the rpc subpath for
  consumers that only wanted to install one.

- 6eef0a0: Bump every dependency to its latest compatible minor/patch across the monorepo.
- 3b1164a: feat(react,mantine): ship the dev actor switcher instead of making every app copy it

  The dev-only "Sign in as …" control — one click signs in as a declared scenario
  persona, no password — was hand-copied into every app that needed it, because
  `pikku fabric validate` requires any frontend with a login screen to have one.
  The `devActors()` / `signInAsActor()` pair was byte-identical everywhere it
  landed, including the `import.meta.env.DEV` gate that keeps the shared secret out
  of production bundles. That is not a thing each app should be re-deriving from a
  copy-paste.

  Split along the dependency line:

  - `@pikku/react` gains `useDevActors()`, `signInAsActor()` and `parseDevActors()`.
    UI-free, so it stays inside the package's react-only dependency budget.
  - `@pikku/mantine/dev` gains `<DevActorSwitcher />`, built on that hook. It is a
    new entry point rather than part of `/core`, because `/core`'s contract is
    "drop-in alias for `@mantine/core`" and exporting a component Mantine has no
    counterpart for would break it.

  The component takes `onSignedIn` rather than depending on a router, and the
  actors/secret are passed in rather than read from env — how env is spelled is a
  bundler fact (`import.meta.env.VITE_*` vs `process.env.NEXT_PUBLIC_*`), and a
  package that guesses gets it wrong for half its consumers.

  The skills document it in the four places an agent would look: `pikku-better-auth`
  for the `actor` plugin's endpoint (which had only `/dev/quick-login` before, and
  so sent agents to the wrong control), `pikku-scenario` for the actor list being
  the same one a human signs in through, `pikku-react` for the hook, and
  `pikku-fabric` for the validate rule that requires it.

  `fabric validate` now also accepts a `useDevActors()` call site as evidence the
  control is wired, so apps that want their own UI on the shared logic pass. The
  hand-rolled shape still passes too — nothing existing breaks. Its fix text no
  longer tells you to hand-write the helper, which would have become wrong advice
  the day this shipped.

- 266e3bc: `#pikku` is a namespace, not a module: one subpath per wiring

  The bare `#pikku` specifier resolved to `.pikku/pikku-types.gen.ts`, a hub that
  re-exported all twelve wiring leaves with `export *` — undoing the split the
  leaves exist for, each of which still says so in its own generated header
  ("HTTP-specific type definitions for tree-shaking optimization"). Reaching that
  hub put 33 distinct `@pikku/core` subpaths into the module graph, and neither
  consumer could drop them again: bundlers keep `export *` chains because the app
  declares no `sideEffects`, and Node and tsx do not tree-shake at all, so an app
  with no queues still executed `@pikku/core/queue` at boot.

  The hub is gone. An app now imports the leaf the name belongs to —
  `#pikku/function`, `#pikku/http`, `#pikku/workflow` — and a project's `imports`
  map declares two patterns, because both resolvers pick the more specific one:

  ```json
  "#pikku/*.js": "./.pikku/*.ts",
  "#pikku/*": "./.pikku/*/index.ts"
  ```

  A source tree names the `.ts` on both. Webpack, esbuild and Bun all rewrite a
  `.js` specifier to the `.ts` beside it for a relative import but not for an
  imports-map target, so a `.js` target there resolves to a file that does not
  exist. The two places that keep `.js` are the ones where it is the real file: a
  published addon, whose map points into `dist`, and a project that imports a
  declaration-only generated file such as `pikku-rpc-wirings-map.gen.d.ts`, where
  naming the `.js` lets the type resolver's own mapping reach the `.d.ts`.

  `pikku` generates the leaf indexes and removes the hub, and `pikku validate`
  reports a barrel import as an error. The split also turns the addon boundary
  from advice into a rule: an addon never generates the wiring leaves, so
  `#pikku/http` fails at the specifier rather than yielding "no exported member"
  from a hub that quietly dropped the re-export.

- 9fce0f1: Give a persona step its actor instead of making it unwrap one

  `requireActor(scenarioStep)` was the first line of every step that acts as
  somebody, and it existed because the actor lived on the `scenarioStep` wire as
  an optional property. A property of a wire member is either optional for every
  binding or required for all of them, so the only expressible answer was
  "optional", and each step paid for it with a guard.

  The actor is now its own wire member, `wire.actor`, injected by the runner. Wire
  members can be required per binding, so a step declares whether it runs as
  somebody and the type follows:

  ```typescript
  export const buysAnApple = pikkuScenarioStep<
    { qty: number },
    { orderId: string }
  >({
    name: 'buysAnApple',
    actor: true,
    default: async (_services, { qty }, { actor }) =>
      actor.invoke('placeOrder', { qty }),
  })
  ```

  A `browser` binding implies it — a window is opened as somebody, so every
  binding of a step that has one gets the actor too. A step that declares neither
  has no `actor` on its wire at all, rather than an optional one: a pure assertion
  over what an earlier step returned has nobody to be, and `attemptsSignIn`
  deliberately posts credentials instead of reusing an actor's established
  session. That distinction is why the requirement is declared per step rather
  than inferred from the step being a persona step — "persona step ⇒ has an actor"
  is false, and a guard built on it rejects the 61 steps in the e2e suite that
  correctly run without one.

  Dispatching a step that declared an actor without `{ actor: actors.x }` now
  fails before the body runs, with `ScenarioActorRequired` naming the step.
  `ScenarioBrowserActorRequired` is replaced by it, and `requireActor` is gone
  from `@pikku/core/scenario` and the generated `#pikku/scenario` barrel.

- 9fce0f1: Say what a scenario step is actually given, and stop the skill teaching an RPC call that throws

  The `pikku-scenario` skill's two `default` witnesses destructured `rpc` from
  services and called `rpc.invoke`. That is exactly what the scenario runner
  refuses: steps run in the CLI process, and `guardRpc` answers every member with
  _"Scenario tried to run 'getOrder' as an internal step. Every workflow.do in a
  scenario must carry { actor: actors.x }"_. Both examples now go through
  `actor.invoke` off the step's wire, which is the path the surrounding prose
  already described.

  Adds a **What a step is given** section, because nothing said it. The services
  object is built by hand in `scenario.ts` and holds `logger`, `workflowService`,
  `workflowRunService` and — only when the project declares agents — `agentRunner`.
  There is no `kysely`, no `variables`, no `secrets` and none of the project's own
  services, so a step that destructures one gets `undefined` and fails on first
  use, which reads like a broken container and is not. The section names the three
  ways in (`invoke`, `invokeRaw`, a plain `fetch` at `env.apiUrl`), the two
  consequences that shape how steps get written, and the condition on
  `agentRunner` — `createDevAgentRunner` needs a base URL _and_ a key together, so
  a project with only `OPENAI_API_KEY` set gets `undefined` and every conversing
  scenario fails before the persona says anything.

  Adds **Declaring personas in TypeScript**, covering the one-call rule and the
  trap underneath it: `definePersonas` is read from source and never evaluated, so
  every value must be statically knowable — but only `name` is validated. A
  computed `personality` is dropped in silence and the persona runs with a blank
  temperament. `stringProperty` accepts `ts.isStringLiteralLike`, so a
  no-substitution template literal is read and is the way to write a long
  personality across several lines; a `+` concatenation is not. Also records that
  `actorInstructions` builds the conversing persona's prompt from `name`,
  `jobTitle`, `personality` and the scenario's `task` only — `disposition`,
  `goals` and `roles` are stored and shown but never reach it.

  Finally, the three `import ... from '#pikku/workflow/pikku-workflow-types.gen.js'`
  lines now point at `#pikku/scenarios/pikku-scenario-types.gen.js`, which is where
  the scenario surface moved when the barrel was split.

  Also corrects three import specifiers the skill still taught from before the
  `#pikku` leaves landed: `#pikku/scenarios/pikku-scenario-types.gen.js` and
  `@pikku/core/workflow` both become `#pikku/scenario`, which is the one door the
  leaf exists to be and the specifier every step file in the e2e suite already
  uses.

- 727671b: `wireAddon` and `wireRemoteAddon` move from `#pikku/function` to `#pikku/addon`.

  Installing an addon and authoring one are the same concept from opposite ends,
  so they are one import: an application's `#pikku/addon` carries the two install
  functions, an addon package's carries `pikkuAddonConfig`, `pikkuAddonServices`,
  `pikkuAddonWireServices` and `AddonBaseServices`.

  Two generation fixes came with it:

  - `CredentialsMap` is generated as a type alias rather than an interface. An
    interface has no implicit index signature, so it was never assignable to the
    `Record<string, unknown>` that `GetCredential` is constrained by, and every
    generated project reported two errors on its own function types.
  - An unresolved `SingletonServices` type is now `PKU724` instead of a services
    map with no entries in it. Written out, the empty map made every service
    optional and the real failure resurfaced as unrelated "possibly undefined"
    errors in files nobody had touched.

## 0.12.10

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

- e7e5319: Add `pikku semver`, which derives a release's semver from a diff against a deployed surface and writes `.pikku/changes.gen.json`

  A function or client-facing wiring that disappeared is major, an addition is minor, and a surface that did not move is patch. Where the generated JSON Schemas are available the verdict goes below the id level: a removed field or a newly required input field is breaking, an added optional one is not — direction-aware, so an output field going optional counts even though the same change on an input does not. `versions.pikku.json` is consumed, so a `@v2` bump does not read as a removal while v1 is still published.

  The baseline is `--against <path|url>`: another `.pikku` directory, a snapshot file, or a snapshot published by `pikku semver --emit`. `--fail-on <level>` turns the verdict into a CI gate.

- 411f89a: Add `pikku update`: report which `@pikku/*` dependencies can move forward, and which peers those versions need.

  Reporting only by default. `--update` writes the new ranges into every covered package.json — the project root plus every workspace it declares — and then runs an install with the package manager the project names (`--no-install` to skip). `--update-peers` additionally writes the ranges unsatisfied peers require; it is separate because a peer bump can cross a major of a third-party package.

  Peers are read off the version the run lands on rather than the one installed, so an update that needs a companion bump says so before it is applied. Ranges that cannot be substituted into (`workspace:*`, `file:`, unions, x-ranges) are reported and left alone, and a package the registry could not answer for is reported as unresolved rather than current.

## 0.12.9

### Patch Changes

- b5fa1e5: Enumerate addon secret and credential grants in the deployment manifest.

  `wireAddon`'s `secretGrants` / `credentialGrants` widen an addon's scope the same
  way `globalSecrets` does, only narrower — but the manifest reported the exemption
  and not the grant, so a deployment could not see the secrets an app had lent an
  addon. `grantedSecretAddons` and `grantedCredentialAddons` now list them by name,
  including override keys, since scoping is checked before an override renames.

  The `pikku-addon` skill documents the whole grant family and the scoping rule
  behind it, rather than the override fields alone.

## 0.12.8

### Patch Changes

- 0ab1a88: feat(knowledge): draw a note's scenario and its decision, and say the vocabulary exists

  The console already drew ```mermaid fences as diagrams and `> [!NOTE]` blocks as
  callouts, and nothing told the librarian either existed — the skill that governs
  what goes in a note never mentioned them, so notes were written as prose and
  tables into a renderer that would happily have drawn the graph. The gap was the
  guidance, not the format.

  Two blocks join them. A slice's ```gherkin scenario is drawn rather than
  highlighted: the keywords line up in a column so the shape of the scenario is
  readable before a word of it is, and each quoted persona becomes a chip — which
  also makes a first-person scenario, the form the format rejects, visibly a block
  with no personas in it.

  A new ```decision fence states what a decision note owes: `chosen`, `rules-out`,
  `because`. The middle one is the half that gets dropped, so `pikku knowledge
validate` now warns when a fence says what was chosen and never says what it
  closes off. The fence is optional and a decision argued in prose is still a
  decision — validate checks the fences that exist rather than asking every note
  to be reformatted.

  `Markdown` is exported from `@pikku/console` so the fabric console can render the
  same notes through the same vocabulary instead of a second `<ReactMarkdown>`.

- 8978fbd: feat(workflow): let an approval gate declare who may answer it

  `workflow.approval()` gains `approvers` (`'any' | 'owner' | 'not-initiator'`)
  and `approverScope`, so a gate can require four-eyes sign-off, restrict itself
  to the run's initiator, or require the decider to hold a named scope.

  Both are enforced when the workflow replays the gate — the same place, and for
  the same reason, the decision payload is validated: the policy is a value on
  the workflow, and a decision can be recorded before the run has ever reached
  the gate. A decision that fails the policy is discarded and the gate stays
  closed. Where the run has already published its policy, the check also runs at
  submission time so the caller gets a 403 rather than silence.

  An answer is now recorded where it can be answered for later. The settled
  decision carries `decidedBy` and `decidedAt` in its `ApprovalOutcome`, so who
  signed reaches `workflowStep.result` and `workflowStepHistory` rather than
  living only in mutable run state. Every answer — accepted, refused at the door,
  or cleared on replay — is also written to the audit sink as
  `workflow.approval.decided`, which outlives the run: `deleteRun` cascades to
  steps and history, and a refused attempt never reaches a step at all. Projects
  with no audit service wired are unaffected.

  **This loosens the default.** `approveStep` previously refused anyone but the
  run's initiator, unconditionally. A gate that declares no `approvers` now
  accepts a decision from anyone the approve entrypoint admits — restore the old
  behaviour per-gate with `approvers: 'owner'`, or gate the approve route with
  `auth`/`permissions`. Ownership still governs _reads_ of a run unchanged.

## 0.12.7

### Patch Changes

- e110c55: Add `scenario.expectScore` — grade a finished agent run with a declared scorer and assert on it.

  An agent's answer cannot be matched against a fixed string, so a scenario grades
  it instead. `expectScore(step, runId, scorer, { atLeast, atMost, reference })`
  runs one declared scorer against the run the scenario just triggered and fails
  with the reason the judge gave. The default bound is `atLeast: 0.5`, so an
  unqualified assertion still fails a run graded zero.

  Grading goes over the new `pikkuScenarioGradeRun` instrumentation RPC, which the
  dev server registers alongside the coverage and stub RPCs — so it exists only in
  processes that should have it, and never in a deployed bundle. It grades from
  the snapshot the runtime already took when the run finished, which is what makes
  a scenario's grade the same measurement production's sampler makes rather than
  an approximation of it: a run's prompt, answer and tool calls are spread across
  a thread's messages, where the boundary of one run is not recoverable.

  Two things differ deliberately from live scoring. The sample rate is ignored — a
  scorer grading 1% of traffic still grades every scenario run — and the grade is
  returned rather than recorded, so a test's score never lands among the
  production figures. `reference` supplies the answer key a `requiresReference`
  judge grades against, which is the only way such a judge is reachable at all.

- 2f15aad: `pikku workspace validate` is now `pikku validate`, and it checks addon packaging

  The command no longer needs to be told what kind of project it is looking at.
  Each check declares the condition under which it means anything and runs
  wherever that condition holds, so a repo that is an app, a pile of publishable
  addons, or both gets exactly the checks that apply — and a run that found
  nothing to check says so instead of printing a tick.

  The new checks are for addons, and both state the same property at a different
  level: every relative import in a shipped generated file, and every `exports` or
  `imports` target, must resolve to a file the package actually publishes.

  That property was false in every published `@pikku/addon-*`. They shipped
  `dist/.pikku` without the `types/application-types.d.ts` those files import —
  14 typecheck errors inside `node_modules` for any app depending on one — and
  they published a second, dead copy of `.pikku` at the root whose imports reached
  for a `src/` and `types/` the tarball did not contain, behind the very subpath
  consumers import their bootstrap through.

  Addons now point every entry point at the built copy under `dist`; the addon's
  own build resolves `#pikku` through tsconfig `paths`, so nothing has to reach
  into the source tree. `pikku new-addon` scaffolds that shape, and the addon
  skill teaches it.

## 0.12.6

### Patch Changes

- 2ff07e0: Remove `pikku db seed`. Seeding is now a step of `pikku db reset`, which grew `--no-seed`.

  `seed` read like something you might point at any environment. It never was. It exists
  for one job: put enough test data into a **dev** database that the app isn't empty on
  first run. Production and staging are provisioned, not seeded — accounts and their role
  grants come from `pikku persona sync` or a migration, and always have.

  A standalone seed command is also what made seed files unpleasant to write. Because it
  could be run against a database in any state, every seed had to defend itself with
  `INSERT OR IGNORE`, `ON CONFLICT DO NOTHING`, `IF NOT EXISTS`. Folding it into reset
  removes that: `pikku db reset` wipes, migrates, then seeds, so the seed only ever meets
  an empty database and **plain `INSERT`s are correct**. The guarantee is structural now
  rather than a documented convention.

  ```bash
  pikku db reset             # wipe + migrate + test data
  pikku db reset --no-seed   # wipe + migrate, empty — for empty-state and onboarding work
  ```

  Seeding also inherits reset's guards for free: it refuses `NODE_ENV=production`, and
  refuses a database resolved outside the runtime directory.

  The seed file keeps a name that says what it is:
  - `db/postgres-seed.sql` → `db/postgres-dev-seed.sql`
  - `db/sqlite-seed.sql` → `db/sqlite-dev-seed.sql`

  **Migrating:** rename the file, and drop the idempotency guards from it if you like.
  `pikku db seed` no longer exists — use `pikku db reset`. A project that keeps the old
  filename gets no error: reset reports the database is empty, which is the one failure
  mode worth knowing about up front. The Fabric validator's `seed-sql-missing` finding is
  now `dev-seed-sql-missing` and looks for the new name.

- 1e74b01: Remove `pikku db seed`. Seeding is now a step of `pikku db reset`, which grew `--no-seed`.

  `seed` read like something you might point at any environment. It never was. It exists
  for one job: put enough test data into a **dev** database that the app isn't empty on
  first run. Production and staging are provisioned, not seeded — accounts and their role
  grants come from `pikku persona sync` or a migration, and always have.

  A standalone seed command is also what made seed files unpleasant to write. Because it
  could be run against a database in any state, every seed had to defend itself with
  `INSERT OR IGNORE`, `ON CONFLICT DO NOTHING`, `IF NOT EXISTS`. Folding it into reset
  removes that: `pikku db reset` wipes, migrates, then seeds, so the seed only ever meets
  an empty database and **plain `INSERT`s are correct**. The guarantee is structural now
  rather than a documented convention.

  ```bash
  pikku db reset             # wipe + migrate + test data
  pikku db reset --no-seed   # wipe + migrate, empty — for empty-state and onboarding work
  ```

  Seeding also inherits reset's guards for free: it refuses `NODE_ENV=production`, and
  refuses a database resolved outside the runtime directory.

  The seed file keeps a name that says what it is:
  - `db/postgres-seed.sql` → `db/postgres-dev-seed.sql`
  - `db/sqlite-seed.sql` → `db/sqlite-dev-seed.sql`

  **Migrating:** rename the file, and drop the idempotency guards from it if you like.
  `pikku db seed` no longer exists — use `pikku db reset`. A project that keeps the old
  filename gets no error: reset reports the database is empty, which is the one failure
  mode worth knowing about up front. The Fabric validator's `seed-sql-missing` finding is
  now `dev-seed-sql-missing` and looks for the new name.

- 95f6144: Audit the twelve core skills against the shipped APIs and correct the drift.
  - pikku-ai-agent: `instructions` does not exist — the prompt is `role`/`personality`/`goal` (required); tools are `ref()` handles; import from `#pikku/agent/pikku-agent-types.gen.js`; invoke via `rpc.agent.*` rather than `runAIAgent(name, input, { singletonServices })`
  - pikku-scenario: step bodies live under `default`/`browser`/`cli` bindings, not a `func`; `scaffold.scenarios` is a boolean, not the rejected `"auth"` string
  - pikku-addon: there is no `addon()` helper — `ref()` covers local and addon functions
  - pikku-realtime: SSE is `PikkuRealtime.subscribeToTopic`; `publish`'s channelId argument excludes rather than targets
  - pikku-cli: factories come from `#pikku`; documents options parsing, permissions/middleware/auth and the generated websocket backend
  - pikku-services, pikku-config, pikku-middleware, pikku-rpc, pikku-workflow, pikku-queue, pikku-cron, pikku-websocket: corrected option names, wire objects, scopes/secrets coverage and cross-skill routing

- facd61f: Audit the remaining skills against the shipped APIs and correct the drift.
  - pikku-mcp: there is no `wireMCPTool` — a tool _is_ the function (`mcp: true` or `pikkuMCPToolFunc`), while `uri`/`title`/`name` belong on `wireMCPResource`/`wireMCPPrompt` rather than on the `pikkuMCP*Func` factories; resources return `{ uri, text }` only; `PikkuMCPServer` takes `(config, logger)`
  - pikku-http: `channel` is on the wire, not services; `sse` is `get`-only and `query` is `post`-only; `docs` was never a `wireHTTP` option; factories come from `#pikku`
  - pikku-security: documents `authBearer`'s static-token mode, `authCookie`'s merged defaults and re-issue rule, and that every strategy is a no-op without an HTTP request or with a session already set
  - pikku-better-auth: the `admin:users:*` scope tree gained create/ban/remove/sessions/password, and `syncProjectedAdminRole` projects them onto `user.role` for better-auth's own `admin()` endpoints; documents dev quick login
  - pikku-react / pikku-react-query / pikku-workflows-client: `createPikku` options are flat `CorePikkuFetchOptions` with `authHeaders` and the `setAuthorizationJWT`/`setAPIKey`/`setHeader` setters (no request interceptor); `useWorkflowStatus` never stops polling on its own
  - pikku-trigger: a source function runs once at startup with singleton services only; documents `InMemoryTriggerService` startup and the skipped-metadata warning
  - pikku-schedule: the singleton is `schedulerService` and `start()` is what registers the cron jobs; documents `scheduleRPC` and the one-off task API
  - pikku-ws: there is no `PikkuWSServer` — `pikkuWebsocketHandler({ server, wss, logger })` over a `noServer: true` `WebSocketServer` is the real API
  - pikku-info: there are only four subcommands, and `--silent` works despite the spurious "Unknown option" warning
  - pikku-versioning: `override` is not required — a matching `V<n>` export suffix is stripped automatically — and the live function must be bumped explicitly; `versions init` writes an empty manifest, so `versions update` has to follow it
  - pikku-audit: documents `audit: { durability }`, the `Safe<>` guard on `auditLog.write`, `createInvocationAudit`'s logger argument, and `createAuditedKysely`'s options
  - pikku-kysely: six packages, not four — `@pikku/kysely-node-sqlite` / `-bun-sqlite` build the instance functions query, while `createSQLiteKysely` is typed to `KyselyPikkuDB` and wires `SerializePlugin`; the secret service config is `{ key, keyVersion, previousKey, audit }`, not `{ kekSecret, salt }`, and `getSecret` returns a `SecretValue`
  - pikku-emails: template variables are always optional and never required-able; unresolved placeholders render blank rather than failing; documents `pikku emails init`
  - pikku-rtl: rewritten off i18next — there is no `t()` or `i18n.changeLanguage` anywhere in the repo; Arabic is a `messages/ar.json` listed in `project.inlang/settings.json`
  - pikku-i18n: enum labels use the singular `enum__<group>__<member>` namespace `@pikku/paraglide` generates from, not hand-written `enums__` maps; notes the console's wrapped `m` as a leftover rather than a pattern, and that the `mKey`/`mList` runtime resolvers have been removed for good
  - pikku-deps: the summary has `totalIssues`/`totalUpdates` and no `info` bucket, issue `url`/`cvssScore`/`recommendedVersion` are nullable rather than optional, lockfile detection covers pnpm and npm too, and a non-zero `bun audit` exit only counts as data when it produced output
  - pikku-feature: stage changed files by path — `git add -A` sweeps up regenerated artifacts and, on a shared checkout, another agent's work
  - pikku-jose: `decode` verifies the signature and expiry (it is not an unchecked read), keys resolve by the token's `kid` rather than being tried in turn, and the algorithm is fixed HS256
  - pikku-machine-auth: documents restricting a key below its owner via `scopes` on the mapped session, the deliberate verify-vs-scope failure split, and that `betterAuthStatelessSession` has no api-key path
  - pikku-redis / pikku-mongodb: the secret-service config is `{ key, keyVersion, previousKey, … }`, not the fabricated `{ kekSecret, salt }`; both packages also ship a `SessionStore`
  - pikku-pino: log methods take trailing meta varargs and are `Safe<>`-guarded against secrets; `debug` takes a string only
  - pikku-aws / pikku-backblaze: every `ContentService` method takes an args object with a logical `bucket` stored as a path prefix, not positional arguments; `S3ContentConfig` is `{ bucketName, region, endpoint }` and `B2ContentConfig` has no `cdnUrl`; documents `signURL` failing open, the fixed 3600s presign, SQS's 900s delay ceiling and throwing `getJob`, and that `AWSSecrets.getSecret` returns a `SecretValue` and reports every failure as the same fatal error
  - pikku-gateway-slack: `SlackGatewayAdapter` takes `{ signingSecret, tokenResolver }` — there is no `botToken`, one adapter serves every workspace; `verifySlackSignature` is `(secret, signature, timestamp, body)` and returns a boolean; `parseSlashCommand` returns camelCase fields with the raw payload on `raw`; the generic `send()` is a no-op, so replies must go through `createBoundSend`/`SlackGatewayHelper`
  - pikku-ai-vercel: model strings are `provider/model`, not `provider:model`; documents the `'*'` catch-all, `withApiKey`, the transcribe/speech/image/embed methods, and that the service key must be `aiAgentRunner`
  - pikku-ai-voice: rewritten — `@pikku/ai-voice` is a deprecated empty package with no `STTService`/`TTSService`; `voiceInput`/`voiceOutput` come from `@pikku/core/ai-agent` and attach via `aiMiddleware`, with per-script voices, `NoSpeechDetectedError`, and speak-only-when-spoken-to
  - both above: there is no `wireAIAgent` — agents are declared with `pikkuAIAgent` from the generated agent types
  - pikku-schema-ajv / pikku-schema-cfworker: the two validators are not drop-in equivalents — AJV caches by name forever and fills defaults in place, cfworker recompiles on a changed schema and applies no defaults; a missing schema throws a bare string rather than an `Error`
  - pikku-n8n-import: the output directory is `--out/-o`, not a positional argument, and `pikku import n8n` already accepts a directory and flattens array/`{workflows:[]}` exports — an un-importable workflow is skipped while the rest of a batch still imports
  - pikku-template-clone: `create-pikku` keeps only the chosen package manager's lockfile and may have written an empty `yarn.lock`, so commit it after the first install rather than as scaffolded
  - pikku-fabric: the wirings file comment claimed a `wireMCPTool` that has never existed, and the conversion checklist named `fabric.config.json` with a `production.branch` — the real file is `pikkufabric.config.json` with `production.domain`; notes that several CLI messages print the shorter name anyway
  - pikku-fabric-debug: `metrics` also requires `--branch`, and `--follow`'s own help text advertises SSE for what is a 2-second client poll
  - pikku-deploy-express: documents `getHttpServer`/`enableReaper`, that the health check is registered in the constructor (before any middleware, so it cannot be wrapped in auth), what `init()` installs and in what order, and that Express buffers the body so the parser limit is the only place `maxBodySize` can stop an oversized request
  - pikku-deploy-fastify: `enableCors` throws `Method not implemented.`; the health check lives in `init()`, not the constructor; the plugin registers a catch-all `fastify.all('/*')` and only sets `bodyLimit` when `maxBodySize` is supplied, so Fastify's stricter 1MB default otherwise stands
  - pikku-deploy-uws: `PikkuUWSServer` has no `enableCors`, static assets or `content`; `init()` registers the health check plus catch-all HTTP and websocket handlers, `httpOptions` never reaches the websocket one and `loadSchemas` is never passed; `stop()` throws a bare string and waits a fixed 2s; documents the byte-counting `maxBodySize` 413 and why `@pikku/ws` needs `noServer: true`
  - pikku-deploy-lambda: `runFetch` is payload v1 and `runFetchV2` v2 — only v2 echoes an origin or returns a 500; scheduled handlers should use `runLambdaScheduled`, which runs every task in the bundle and swallows per-task failures; the SQS worker's `batchItemFailures` needs `ReportBatchItemFailures` to mean anything; websocket handlers return a real `APIGatewayProxyResult` that must not be replaced with a hardcoded 200; documents the handler factories, `SQS_QUEUE_URL_*` resolution and the binary-unsupported/stale-connection eventhub behaviour
  - pikku-deploy-cloudflare: the hand-rolled `setup-services.ts` never called `setSingletonServices`, so every request would have thrown a CF 1101 — use the exported `setupServices(env, factories)` and the handler factories; documents `runFetch`'s 426 upgrade path, `cf-ray` traceId and `exposeErrors: false` default, that `runScheduled` stops after the first cron match, and the `WEBSOCKET_HIBERNATION_SERVER` binding plus the 1008/403 connect-denial path
  - pikku-deploy-nextjs: `pikkuAPIRequest` strips a leading `/api` (toggle with `removeAPIPrefix`) and passes no wiring options; the helper set includes `patch` and has no `staticPatch`/`staticDel`; the static variants differ by `skipUserSession`, not just where they run, and both bubble errors; documents `PikkuNextJSWorkerRPC` and `toNextJsAuthHandler`
  - pikku-deploy-azure: the exports are `AzInvocationLogger` and `PikkuAZTimerRequest` — `PikkuAzFunctionsLogger` never existed; real deployments go through `createAzureHandler(factories, handlerTypes)` returning `{ http, queue, timer }`; `createAzureWebSocketHandler` is a 501 stub; documents the text-flattened HTTP response, `AZURE_QUEUE_NAME_*` resolution, the 7-day visibility cap, the timer running every task without per-task error handling, and `setLevel` being a no-op
  - pikku-product-second-opinion: stop asserting a fixed TanStack Start release stage — `@tanstack/react-start`'s major tracks the Router line, so the version says nothing about maturity; check the vendor at write-up time

- 2f72189: Point the `versions check` hints at a command that exists.

  Three different failures told you to run `npx pikku versions-update`. There is
  no such command — `update` is a subcommand of `versions` — so anyone following
  the hint hit "unknown command" at the moment they were trying to repair a
  contract manifest. It now prints `npx pikku versions update`.

  The pikku-versioning skill carried a paragraph warning agents the hint was
  wrong; with the hint fixed, that warning is gone.

- 7b0da5e: Point `versions check` at a command that exists.

  Three of its diagnostics told you to run `npx pikku versions-update`. There is
  no such command — `update` is a subcommand of `versions`, so following the hint
  gets an unknown-command error at the exact moment you have a failing check to
  clear. They now print `npx pikku versions update`.

  The pikku-versioning skill carried a paragraph warning agents off the bad hint.
  With the hint corrected the warning is the only thing left naming a command that
  does not exist, so it goes too.

## 0.12.5

### Patch Changes

- fd72e58: Drop `scenario.step` — a scenario step is now always a `given`, `when` or
  `then`.

  `step` rendered no keyword, which made it the phase to reach for whenever a
  step did not obviously fit one of the three. That is exactly the step a reader
  cannot check: a scenario is read by people deciding whether it describes the
  behaviour they wanted, and a row that says what it does without saying whether
  it is setup, action or claim tells them nothing to agree or disagree with. It
  was also the escape hatch from the assertion lint — a scenario with no `then`
  could be made to stop complaining by demoting its steps rather than by
  asserting anything.

  Replace `scenario.step(...)` with whichever of `given`, `when` or `then` the
  step actually is. `then` is not a rename: it makes the step's bindings
  witnesses rather than alternatives, so every declared surface runs and they
  must agree.

- 75e81b1: Document `pikkuServerLifecycle` in the skills corpus. `pikku-concepts` now presents both bootstrap paths (letting `pikku dev`/`pikku serve` own the server vs. embedding in your own runtime) instead of only the hand-rolled entrypoint, `pikku-services` gains a `pikkuServerLifecycle` reference covering hook ordering, discovery rules and the `afterStop`-runs-after-services-stop caveat, and `pikku-config` documents the `lint` severity map including `customServerBootstrap`.

## 0.12.4

### Patch Changes

- 8075f6a: Confine `SecretService` to the places an app is wired.

  `secrets` is now omitted from the services every function, AI agent, workflow,
  permission and wire receives, and the function runner replaces it with a
  throwing accessor so a cast cannot reach past the type. It stays available in
  `pikkuServices`, `pikkuWireServices`, addon service factories and middleware —
  read a secret there, give it to a service, and have the function ask that
  service.

  Alongside it:
  - `wireSecret` gains `allowedHosts`, refusing a secret attached to a host it was
    not declared for. Permissive by default; strict via
    `config.secrets.requireAllowedHosts`.
  - `pikku-graph`'s `httpRequest` resolves and attaches its credential inside a new
    `httpRequester` service instead of holding the plaintext in the function.
  - New inspector diagnostics: `PKU950` (a `SecretService` exposed under another
    service name), `PKU951` (a secret read that no `wireSecret` declares) and
    `PKU952` (a secret read with a non-literal key).

## 0.12.3

### Patch Changes

- a7b26c5: rename the inspected declarations to `define*`: `wireScope` → `defineScope`, `wireSecret` → `defineSecret`, `wireVariable` → `defineVariable`, `wireCredential` → `defineCredential`

  `wire*` meant two unrelated things. A transport wiring attaches a function to
  something that can invoke it — `wireHTTP`, `wireChannel`, `wireScheduler`,
  `wireQueueWorker` and the rest — and the thing it wires runs. These four wire
  nothing: they are no-ops that exist only so the call typechecks, they are
  tree-shaken out of the build, and their whole job is to be found by the
  inspector's AST pass and turned into a type union. One word for both left the
  declaration reading like a registration with a runtime.

  So the vocabulary splits: **`wire*` is a transport, `define*` is an inspected
  declaration.**

  ```ts
  import { defineScope } from '@pikku/core/scope'
  import { defineSecret } from '@pikku/core/secret'
  import { defineVariable } from '@pikku/core/variable'
  import { defineCredential } from '@pikku/core/credential'

  defineScope({ admin: { scopes: { invoices: { scopes: { create: {} } } } } })
  ```

  **Breaking:** no alias is kept. Rename the four call sites; the module subpaths
  (`@pikku/core/scope`, `/secret`, `/variable`) are unchanged.

  The inspector matches these by identifier text, so a stale `wire*` call is not a
  type error — it is silently not extracted, and the generated union comes back
  empty. That fails as "this scope isn't declared" on code that was fine a moment
  ago, nowhere near the declaration. Grep for the old names rather than trusting a
  clean build.

  An addon published with `.pikku` output generated before this release re-exports
  `wireSecret` from `@pikku/core/secret` and will not typecheck against this core
  until it is rebuilt and republished.

- 457cb25: Add `definePersonas()`: the people a project's scenarios and virtual users run
  as, declared in code.

  There used to be three names for two-and-a-bit things — an _actor_ in
  `scenarios.actors`, a _persona_ in `scenarios.personas`, and a _virtual user_
  declared separately against an actor. In practice almost every actor was its own
  kind, so the second set carried no information and the third was a third place
  for a name to drift. There is now one declaration:

  ```ts
  definePersonas({
    shopper: {
      name: 'Sam Shopper',
      jobTitle: 'Shopper',
      personality: 'Buys in a hurry and leaves tabs open',
      roles: ['customer'],
      disposition: 'careless',
      goals: ['Buy something without reading anything'],
      account: {},
    },
  })
  ```

  A persona is a person: what they are like, what they want, the roles they hold,
  and **one** account they sign in with — `account: {}` plus `linkedAccounts` for
  the rare case of more, modelled on how better-auth does linking. A persona with a
  `disposition` is a virtual user; `runnable: false` marks someone who only ever
  exists to be acted upon — banned, shared with, reset — and is never handed a
  session.

  **A persona names roles, never scopes.** Scopes come from `defineSystemRole()`
  expansion, so the build fails if a persona names a role nobody declared, and
  fails again if a role confers a scope no `defineScope` declares. Running one only
  ever has to check that its roles are still valid.

  **Addresses are computed, never declared.** `personaEmail(id, domain, runId)`
  derives `<id>[+runId]@<domain>` from `scenarios.emailDomain`, so a seed, a
  scenario run and a virtual-user run cannot disagree about who they are signing in
  as. `scenarios.actors` and `scenarios.personas` are gone from
  `pikku.config.json` — only `emailDomain` remains.

  `actor` survives in exactly one place: the name of a **slot in a scenario step**,
  which is the role a persona is cast in for that step. `pikkuVirtualUser()`,
  `kind`, `grants` and the `actor` field are removed; the `actors` service is now
  `personas`, and the CLI's `virtual-user` commands are now `pikku persona list` /
  `pikku persona run`. `budget` and `allowApprovalRequired` moved to run flags —
  how much you will spend today is not a fact about a person.

  `@pikku/cucumber` drops its `Actor` class and `ActorDispatchContext`: a
  hand-rolled cookie jar that a persona's own typed session replaces outright.

- 86a50b9: scenario: replace `browser: true` + `func` with per-surface bindings on `pikkuScenarioStep`

  A step now declares one implementation per surface it can be driven through:

  ```ts
  export const buysTheItem = pikkuScenarioStep<{ sku: string }, { orderId: string }>({
    name: 'buysTheItem',
    description: 'buys the item',
    browser: async (services, data, { browser }) => { ... },
    default: async (services, data, { rpc }) => { ... },
  })
  ```

  `pikku scenario run --run browser|cli|default` picks which surface the run drives,
  and the two phases resolve bindings differently:
  - **Actions** (`given` / `when` / `step`) run exactly one binding — the run
    surface if it has one, otherwise `default`. A step with neither now fails with
    `ScenarioNoSurfaceBinding` instead of silently running server-side.
  - **Assertions** (`then`) are witnesses, not alternatives: every declared binding
    runs and they must agree. Two surfaces reporting different things fails the run
    with `ScenarioWitnessDisagreement` rather than reporting a pass. An assertion
    with no witness the run can execute at all fails with `ScenarioNoWitness` —
    without it the step returns `undefined` and renders as a tick, reporting a pass
    for something nobody checked.

  A scenario written as a step ladder that never calls `then` is now a **PKU680**
  critical. It proves only that nothing threw, so an assertion-free ladder of
  browser-bound actions would score perfect coverage while checking nothing.

  The report gains a surface-coverage line — `n/m steps ran on browser`, counted
  over every step, so an action that fell back to the server lowers the ratio
  rather than needing a footnote. That also makes surfaces comparable over one
  denominator: a scenario is `4/4` on a default run and `3/4` on a browser one.
  Assertions that fell back are named separately and gate `--strict`, since a
  sentence claiming the actor saw something nobody looked at is a different problem
  from an action taking a shortcut.

  **Breaking:** `browser: true` and the third `B extends boolean` type argument are
  gone. Rename `func` to `default` (or to `browser` where the step drove a browser)
  and drop the type argument.

## 0.12.2

### Patch Changes

- b89d3b3: Bring the knowledge base into OSS: a package, a CLI gate, a console browser and a skill

  `knowledge/` is where a project records the things `pikku meta` cannot tell you —
  what a slice is for, which rule was chosen and what it rules out, what is still an
  open question. Tables, routes, schemas and permissions are generated, so a note
  that repeats them is a copy that will drift, and the profile refuses the sections
  where that happens.
  - **`@pikku/knowledge`** (new) reads the notes, builds the link graph in both
    directions, and validates the app-project profile: every note typed, every
    section indexed, every slice carrying a third-person gherkin scenario and at
    most three entities, and every `resource:` URI resolving against the generated
    meta. The resource check fails closed on drift and open on ignorance — a prefix
    whose meta is absent is skipped rather than called dangling.
  - **`pikku knowledge validate`** and **`pikku knowledge index`** replace the dead
    three-flat-files check. Both exit non-zero on an inconsistent base, so a
    pipeline can stop on one; `index` refreshes each `index.md` listing while
    leaving the prose around it alone, and now gives a section that holds only
    sub-sections an index of its own instead of leaving it unreachable.
  - **The console** gains a read-only Knowledge page: notes grouped by section,
    a rendered document with its tags, resources, links in both directions and the
    findings against it, and intra-bundle markdown links that open the linked note
    instead of leaving the page. Read-only by design — a note is edited in the repo,
    in the same commit as the code it describes.
  - **The `pikku-knowledge` skill** documents the format for agents, and Fabric
    builds on it rather than restating it.
  - **`@pikku/inspector`**: a zod schema imported from a built workspace package
    resolved to that package's `.d.ts`, which has no runtime exports at all, so
    every schema in it was reported missing. The emitted JS beside it is imported
    instead.

- e14c530: Drop OpenCode-specific discovery guidance from the bundled skills

  Step 1 of the execution checklist in 43 skills opened with "Prefer OpenCode
  tools such as `pikku-meta` when available; otherwise run the relevant
  `pikku meta ... --json` command". The skills ship to every agent that reads
  them, most of which have no such tools, so the preferred branch was dead
  advice that an agent had to reason past before reaching the instruction that
  actually applies.

  The step now just says to run `pikku meta ... --json`. The README still notes
  that the frontmatter shape is the one Claude Code, opencode and pi.dev all
  parse — that is a compatibility fact about the format, not a routing hint.

## 0.12.1

### Patch Changes

- 637e668: Move the bundled agent skills out of `@pikku/cli` into a new MIT-licensed `@pikku/skills` package.

  The skills are the open core — the instruction set any harness reads to build, wire and deploy a Pikku project — but they shipped inside `@pikku/cli`, whose `files` array carried `skills/` under BUSL-1.1 with no carve-out. Their terms now stand on their own package and no longer depend on the CLI that installs them.

  This also fixes `pikku skills install` on the native binaries. `bun build --compile` only bundles the JS import graph, so 81 markdown files reached through `readdir` never made it in: every Homebrew install failed with `Could not locate bundled skills directory`, while npm installs worked. `@pikku/skills` ships both the `skills/` directory and an embedded path → contents manifest, and reads prefer the directory when one exists — so skill edits stay live in development, and the binary falls back to the manifest it now carries.

  No skill content changed, and `pikku skills install` takes the same flags.
