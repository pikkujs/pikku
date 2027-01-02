## 0.12.183

### Patch Changes

- b43140b: A request now says where it came from: `request.remoteAddress()` is the other end of the connection, on the Bun server,
  Express and Fastify. The better-auth handler writes it in `x-pikku-remote-address` (`REMOTE_ADDRESS_HEADER`), replacing
  anything the caller sent, so a sign-in rate limit can count by an address no client can forge.
- bb2c5d0: A host can inject a `messageDeliveryService`. What the app sends with `messaging`, directly or through a route, then goes to it in place of the provider, so a Studio can show the messages of an app that is being built. Sending with what `wireMessaging` returned instead of with the `messaging` service is reported as `PKU959`.

  `messaging.<name>` is now typed and wired in an app that has no graph or time series too: the pass that writes the types did not look for `wireMessaging`.

- dcdb8de: A platform services module always gets `services.secrets`: what an earlier module returned, or else the app's own. This
  holds for `pikku dev`, `pikku serve` and every deploy provider, so a host can put a vault before them.

## 0.12.182

### Patch Changes

- efefffc: Run the addon's own function for a bare name in an addon's workflow graph, as in its DSL workflows. It ran the application's function with that name, or failed when there was none. Start a run again if it was suspended on such a node before the update.
- a4496a7: Limit what an addon's function can run through the workflow that calls it. `workflow.do` and `workflow.waitFor` ran any function of the application. They now run the addon's own functions, those of the addons in its `uses`, and those named in the new `wireAddon({ functionGrants: ['chargeCustomer'] })`. Anything else throws `AddonStepNotGrantedError`.

  `flow:fanout` needs a grant for the function it runs for every item. Set `scaffold.flow` to `{ "functionGrants": ["chargeCustomer"] }` in `pikku.config.json`, or pass `functionGrants` where you wire the addon yourself. `pikku import-n8n` lists the grants an imported workflow needs.

- 553f2ed: Make a call from one addon into another with the application's services. An addon first called by another addon was built from that addon's services, and could miss the database or its own secrets until the server restarted. The credentials and remote tokens the application configured for it are now found too.

  If such an addon stored files while the calling addon passed on its content service, they are under `<caller>/<addon>/files`. They are now read from `<addon>/files`, as when the application calls it.

- 811772b: Give an addon a wire of its own. Its function, middleware, permissions and `createWireServices` ran on the app's wire.

  - **Credentials**: `wire.getCredential`, `getCredentials` and `setCredential` cover what the addon declares, what `credentialGrants` lends it and what `credentialOverrides` names. Any other name is refused with an error, as the addon's `credentialService` already did. They gave it every credential of the user. Declare or grant what an addon reads, or turn the limit off with `globalCredentials: '<reason>'`.
  - **Calls**: `wire.rpc` calls as the addon before its function runs too. An addon's function that a route reaches directly is held to `uses`.
  - **Types**: a credential is read as the app declares it. A shared one is found when other code calls the addon.

  The app's own middleware and wire services keep the app's wire. Middleware that sets a credential the wiring renames with `credentialOverrides` has to use the new name.

  In an addon, pass `wire` on instead of spreading it, and sign a user in with `setInitialSession`: what an addon assigns to its wire stays there. `wire.workflow` is read-only for it. `wire.addonNamespace` is set on the addon's wire only.

  An MCP tool that names one instance of a package wired more than once runs as that instance. A workflow step that runs for another user than the one who started the run reads that user's credentials. `mintCookie` mints once per HTTP response instead of once per wire.

- cb7c9d7: Allow an addon to define a named primitive backed by its own registration service. The compiler discovers exported values and emits lazy imports. Hosts choose trusted provider namespaces per addon instance using wireAddon registrations.
- f578edf: Breaking change. Every session now requires a non-blank string `userId`, including service accounts. `orgId` remains optional. Update session mappers, middleware, stored sessions and fixtures. Anonymous callers can still use sessionless functions without a session.

## 0.12.181

### Patch Changes

- 7f2ddba: An addon's function can run the addon's own agent by its name: `rpc.agent.run('helper')` was "AI agent not found" unless the app had one of that name.

  An addon without a service factory can read the variables and credentials it declares. They were refused with "Access denied".

- e310c57: Keep the addon role in effect when refreshing a session's scopes. Functions and local subscription checks see new grants and revocations within that role.
- cd65d07: Respect an addon's variable overrides in `getAll()`. A snapshot now lists each visible logical name with the value from its configured target. Missing targets stay absent even when the host has a value under the logical name.
- aa1eebd: `admin:getRateLimitRefusals({ since })` returns how many calls each route or tool refused for being over its rate limit, per hour. It needs the new scope `admin:rateLimits:read`, which `admin` already covers. Its `since` says when counting began, from the new optional `RateLimitService.refusalsSince`, which `InMemoryRateLimitService` sets.
- ff9b06d: Keep scenario answer keys out of a judge's default prompt unless the judge declares `requiresReference: true`. Custom prompt functions still receive the supplied input. Shortened tool previews now end on a complete Unicode code point.
- a467492: Reject invalid sampling rates and heuristic agent scores outside the finite 0 to 1 range. Scenario grading and live workers report the scorer name and leave invalid grades unsaved.
- 7447dd8: Use Unicode letters to select the voice and check the scripts an agent can speak. Punctuation, numbers and symbols leave the fallback voice alone. Letters outside the old block ranges, including supplementary Han characters, now reach the configured voice.
- c10a8b2: Rate limits on Valkey run as one atomic function, and total the calls they refuse per route or tool and hour. Read the totals with `rateLimitService.refusals({ since })`. `RedisRateLimitService` also takes an ioredis `Cluster`, needs Valkey or Redis 7 with a login that may use `FUNCTION` and `FCALL`, and starts new windows once after the upgrade.

  Atomic functions can write before a refusal returns, expire a key with `store.expire` and read what is left with `store.remaining`. A loop that both checks and writes items no longer compiles, because a later item's refusal kept the earlier items' writes: check in one loop and write in a second.

- 4e73fb7: Respect the total span budget even when one trace fills it. Late database frames, duplicate spans and ignored hops no longer keep an old run in memory ahead of newer ones. Close the live feed before its last publish so telemetry from the publisher cannot leave queued frames behind.
- 2ebaed0: A project compiler can name the other files it reads, with `reads: ['catalogue.json']`. `pikku dev` and `pikku watch` generate again when one changes. The dev server also reloads functions when a file they import changes, including compiler output.
- ec06d46: Honor stopped HTTP upgrade middleware on local and serverless channels. Carry validated opening data and identity across serverless events, report failed handshakes and remove partial registrations. Release wire services and pending RPCs on failure. Messages on a serverless channel run without a session unless the session that connected is the one in the session store. Enforce subscription expiry while preserving renewals during rechecks.
- 7d9a689: Parse command options in the right group, respect defaults and literal arguments after `--`, and run parent middleware. Give parsed and raw channel renderers the logger-only `CorePikkuCLIClientRender` contract. Parsed renderers typed against server services should use `ClientCLIRenderServices`. Drain accepted output in order and release subscriptions after a renderer fails. Naming a command group that has a default subcommand without an argument now runs that subcommand, even when the group has a function of its own.
- 2c9a150: Reject invalid cache capacities, unsupported operators on basic collection filters, incomplete date filters and timestamps outside the supported range. Treat unrecognized file extensions as unknown even when their names match inherited JavaScript properties.
- 6b12a2d: Keep a schema’s own default and finish asynchronous compilation before reporting loaded schemas. Check shared variable, cache, scope and feature flag declarations consistently. Respect aliases and live scope resolution. Treat only explicit flag rows and subject overrides as configuration, even when keys match JavaScript object methods.
- cb3441c: Keep multiline SSE messages together. Report sent headers on Fetch responses through the optional `headersSent` property. Avoid issuing analytics cookies after that point and appending duplicate cookies on repeated conversions. Omit wildcard CORS headers on credentialed requests without a concrete origin.
- 10137ee: Keep the run ID, owner, agent, thread and creation time stable when updating progress. Look up and claim pending approvals only while a run is suspended. Run state and saved grades are snapshots, so editing an input object or an inspection result cannot alter a later read. Tool arguments and score metadata stored by this provider must support `structuredClone`. Answering the last pending approval through `approveAgent` now clears it in every run state store, so a denied tool call cannot be approved later.
- 3deb655: Apply each function’s own audit policy when reusing wire services and stop accepting analytics events when an invocation closes. Stop an attention check’s timeout before storing its result. Require recorded durations to agree before accepting latency recovery evidence.
- e8fc9d3: Isolate an invocation’s scratch files in a private directory beneath the configured root. Use `getTempFileAbsolutePath` to obtain the per-instance path. Cleanup is safe after explicit deletes, repeated writes and failed streams. Keys must be relative paths without empty, `.` or `..` segments.
- 6df5720: Keep in-memory workflow steps and branches isolated by run, including names with colons. Release wake-up timers and RPC references on deletion. Preserve newer attempts in status and replay. Report changes to errors and child runs on detailed status streams.
- 61bdf54: Keep credential reads on a wire consistent when a provider fails. Concurrent readers receive the same error. A later read can retry without reusing a partial result. Manual assignments made during a load take precedence.
- 4c9120e: A content service that a host brings can answer the requests for its own URLs, and uploads over 128 MB are no longer refused when `sizeLimit` allows them.
- fb96fd7: Streamed agent reasoning reaches the client with its text; it arrived empty. A remote addon credential that is an object is refused instead of being sent as `[object Object]`. Binary data sent on an event stream is written as its text on every server. The Cloudflare workflow client rejects an unsupported call instead of throwing at once. The flow `groupBy` function accepts values such as `constructor` and tells objects apart. A missing schema validator is reported as an error with a stack. Every line of a text sent on an event stream stays in its one event on Express, Fastify and uws. Output read from a child process keeps letters that arrive in two pieces.
- 992857b: Local content answers a `Range` request with that part of the file, so a video or a recording can be played from any point.
- 18d38f9: A message that did not reach a recipient keeps the reason, as a fixed code in `reason` and in its history, never the provider's own text. A provider that knows nothing was sent throws `MessageNotSentError`: the delivery is then `failed` and can be retried, also where the provider cannot deduplicate.
- f21ded5: `MessageNotSentError` type-checks again in packages that compile against an older `lib` without `ErrorOptions`.
- 8bdea52: Changing who else gets a message no longer blocks deliveries still waiting for the other destinations of that route, for messages queued after this update. Studio gets the messaging scopes to read, configure and retry only when the app has the functions the messaging scaffold generates. An addon function that requires a `messaging` scope no longer gives Studio that scope, so calling it from Studio can now be a 403.
- d7a3367: Middleware an app registers with `addHTTPMiddleware` now runs on the routes it mounts from an addon with `refHTTP`, with the app's own services. It was silently skipped before, so a gate on `'*'` did not cover those routes. Run `pikku all` again for it to take effect.
- 2b5753b: Allow `pikkuPermission` results in permission groups and configured factories under strict TypeScript. The guarded callback still receives a session, and callers can pass a wire before a session exists.
- 23b118b: A request handed to Better Auth keeps query names with a dot, such as `openid.mode`, and every value of a repeated name; the first arrived as `[object Object]`, the second joined with commas. A webhook source with several methods is recognised, so `incomingWebhookService` is created for it. `pikku-react-email watch` keeps running when the messages folder cannot be watched.
- b049039: **Breaking:** an email is rendered before it is sent. `messaging.email.send` takes a text or an HTML email; spread what your renderer returns into it: `send({ to, ...renderEmail({ name, data }) })`. Removed: `template` sends, `TemplateEmailService`, `TypedEmailService` and their types, the emails build of `pikku all` and its `.pikku/email` file, the emails watch and re-render of `pikku dev`, and `@pikku/react-email/dev`. The sign-in recipes of `@pikku/code-edit` and the CLI's email examples send plain text and need no emails package. A project that keeps a `packages/emails` builds it with its own script before `pikku all` and `pikku dev`. See "Emails are rendered before they are sent" in `docs/MIGRATION.md`.
- 386cbbc: A request path with a broken escape, such as `/users/%`, is answered with 400 instead of 500. The same list in the query and the body is no longer a conflict. A dev server that cannot start no longer ends the process that started it.
- 216799c: An addon says where it has to run: `"addon": { "extension": "embedded" }` inside an app, sharing its database, or `"sealed"` on its own, never inside an app. Left out, whoever installs it decides. `"extension": true` is now `"embedded"`.

  `pikku all` also writes `sealed/` for every addon that is not embedded: all of its code in one file, and what it does and which servers it needs. A host can then run it without a network and without giving it the key. When that is not possible, `pikku-addon-sealed.gen.json` says why. That file is an ordinary request handler, `POST /rpc/<function>`, so the addon behaves as in an app. `content` keeps files at its host, and `rpc.agent.run` works for agents that name a `defineModel`: the host picks the model and pays.

- 6b3af55: Keep token totals on streaming agent runs without conversation storage. Include middleware's final text when scoring a reply, fail the run on a rejected flush or initial message write, and deliver completion once after the run is recorded.
- 0e1dd70: Use the HTTP method for route metadata lookup so the HTTP source entry point compiles under strict TypeScript settings.
- fb245ca: Advance the next due time when a virtual user schedule from a store has an interval that rounds to zero. Concurrent ticks reading the same due row can now dispatch only one run. The interval calculator and the generated schedule form keep their existing behavior.
- a6a12fd: Resume a different suspended goal or keep the current goal open without counting an interruption. A virtual user returning to an earlier goal after finishing another now marks it open and receives the return reminder. New goals start without that reminder.

  Each attempted write consumes the virtual user's mutation budget, including repeated clicks and writes whose replies are lost. The run tally still counts only calls that received responses.

- 9eeb796: Keep a webhook's delivery result when recording its history throws. A failed history write no longer causes the queue to repeat a successful POST or replace the receiver's error.

## 0.12.180

### Patch Changes

- 6f6d2ca: An administrator can see which relationships an app stores. `admin:graphListRelations` and `admin:graphEdges` are new, read-only and gated by the new `admin:graph:read` scope. For a graph that keeps history they read the links in effect at a moment, each with the time it took effect. Wiring the admin addon still creates no graph tables in an app that uses no graph.

  A `GraphService` and its `temporal` store may now offer `catalog`, which lists the relations and edges they hold. The memory and Kysely providers do. `catalog` can no longer be the name of a graph declared for generated functions.

- c081896: An administrator can see which time series an app holds. `admin:timeSeriesListScopes`, `admin:timeSeriesOverview` and `admin:timeSeriesReadings` are new, read-only and gated by the new `admin:timeSeries:read` scope. An app that records nothing gets no table for it.

  A `TimeSeriesService` may now offer `catalog`, which lists the names, scopes and series that hold readings. The memory and Kysely providers do. `catalog` can no longer be the name of a definition.

- 8a9c4df: `defineSystem` accepts an optional `title` and `description`, written for people. They are kept in the primitive metadata and on each system of the app's world, so tools can show what a system does without reading its code. `definePrimitive` can take them from its own fields with `map`. An older Pikku cannot read the metadata of an addon whose systems have them.

## 0.12.179

### Patch Changes

- d32fbd6: Judge a `ref('ns:fn')` wiring by the addon function's own input schema. It fell back to the generated JSON Schema, which turned top-level `date-time` strings into `Date`s and then refused them.
- e4a577e: The frames a CLI channel sends type their data as `JSONValue`, so `pikku all --failOnError` no longer reports the generated `cliRaw` and `cliRequireSession` (PKU466).
- 3ba23a8: A temporal graph can take a node out of its history: `graph.<name>.anonymise(scope, node)` replaces its ID with a random one and keeps every record, and `graph.<name>.erase(scope, node)` deletes every record to or from it. A custom `TemporalGraphStore` must now implement `anonymise` and `erase`.

## 0.12.178

### Patch Changes

- bc6e2df: Compose addon systems with defineWorldSystems and validate their dependencies at wireWorld. validateWorld checks activation changes against the same graph.

## 0.12.177

### Patch Changes

- ce1fd36: Add `pikkuCheck`, for what has to make sense about a whole project. Export one from a `*.check.ts` file, in an app or in an add-on, and `pikku validate` runs it with its own checks. A check is given the generated meta, loaded once and frozen, with `meta.usersOf(id)` to find what uses a function. `projectMeta` and `runCheck` from `@pikku/cli/check` test one. See `docs/checks.md`.

  `pikku validate` now runs as a workflow with one step per check, and `--codegen` runs `pikku all` before it decides which checks apply. Seven of its own checks are written with `pikkuCheck`: collection grants, mocks, placeholder brand, app styling, translations, block packages and add-on packages. For those, `validate.rules` now applies, translation findings have absolute paths, and they are reported after the other checks. Block packages are checked in every project that lists `blocks`, not only at the root. The summary counts checks and folders instead of naming each kind.

- 9f8db8c: Declare a fixed group of systems with `defineWorld`. The inspector records direct systems and ordered world membership alongside addon primitives. Declaring a world never starts work.
- 5441207: Allow stage monitors to set the same `failureLookbackMs` on `readIncidentFailures` and `IncidentManager` to cover late telemetry between scans. The default remains one minute.
- 97ca624: Declare typed addon primitives with `definePrimitive` from `@pikku/core/primitive`. The shared inspector reads static system bindings from installed addon metadata. `pikku all` records domain declarations and their mapped systems without starting agents or workflows.
- 4c6dc68: `pikku all` now reports an import or type that does not resolve (PKU465) instead of generating `any`, and reports an input or output written as `any` or `unknown` (PKU466).
- ef874cc: Export a named `pikkuCompiler` from `*.compiler.ts` to generate project source before inspection or consume the inspected metadata afterwards. The new `@pikku/core/compiler` entry also exports `defineCollections` and `pikkuCheck`. Existing collections keep their generated paths and existing scaffold settings continue to apply.
- 27b14b2: Add `defineTimeSeries` and the injected `timeSeries` service: scoped readings of numbers and text with retry ids, range and aggregate queries, in-memory and Kysely (SQLite, PostgreSQL) providers, and support inside addons. `ColumnType` gains `double`.

  Named graphs now work inside addons too, and a `double` collection column reads as a number.

- f299afb: A streaming agent that resumes after an approval names itself to the model proxy, as every other run does.
- 36550ed: A function can return a `JSONValue`: the secret guard no longer walks plain JSON, which never finished type-checking.

## 0.12.176

### Patch Changes

- 7e59d26: The app's own global middleware gets the app's services when it wraps an addon's function, instead of the addon's scoped ones. Middleware that reads the app's variables or secrets no longer fails with `Access denied` on every addon call, and a session middleware registered with `addGlobalMiddleware` now authenticates there. The addon's function and its own middleware stay scoped.
- f94d02a: Pass the authenticated login ID to SessionStore.get when revalidating a resumable channel. Stores with one session per user may ignore the optional argument.
- 1ecc75b: Enable native heartbeat on local WebSockets by default. Set heartbeat to false to opt out. Set resume to true for authenticated logins with a stable sessionId and sessionStore. Apply the migration for the existing channels table before upgrading SQL channel stores. The SDK reconnects after transport loss, retains channel state and restores subscriptions that pass authorization again.
- 382dc58: Rename declarative workflows to `pikkuFlow` and expose node state and branching on `wire.flow`. Change `scaffold.graph` to `scaffold.flow`, then run `pikku update --update` and `pikku all`. The built-in functions now use `@pikku/addon-flow` and the `flow:` namespace. Drain runs that still reference `graph:*` before switching.
- 7762181: AI gateway storage runs on a Valkey cluster. It accepts several node URLs, keeps one gateway's keys in one slot, installs its functions on every primary and reinstalls them on a server that lost them. Commands to Valkey time out after five seconds.

  A stopping server finishes its open requests before it stops the services they use. `PikkuBunServer` accepts `shutdownGracePeriodMs` (default 8s) and closes what is still open after it, WebSockets and event streams included. `PikkuNodeHTTPServer` now also closes WebSockets, and its default is 8s instead of 10s. Services used to stop first, so give the process longer than the grace period before it is killed.

  `authBearer` answers 503 instead of 401 when `verify` throws `ServiceUnavailableError`.

- 3d3decf: Hosts can supply an `AIGatewayService` for persistent model assignments. `KyselyAIGatewayService` seeds missing aliases, keeps operator edits across restarts and rejects stale revisions. `pikku db generate` includes the assignment and usage tables independently when an app reaches `aiGatewayService` or `aiGatewayUsageService`.
- 38efe5f: Allow supervisors to assign a fresh HTTP outcome producer per boot. Recorded HTTP roots carry a completion sequence so incident recovery checks can detect dropped exports.

  Allow a Kysely incident store to share its caller’s transaction so a deployment binding and the incident commit together.

- 43af444: Add authenticated room membership to local WebSocket channels. Return the configured cache in singleton services. Declare rooms with `defineRoom`, opt in with `wireChannel({ rooms })`, and join from the generated WebSocket client. Membership follows the channel heartbeat and rechecks access on reconnect. Run `pikku all` after upgrading.

  Rooms have their own local EventHub. Keep all members on the same server for a complete initial roster.

- 7762181: Pass a `multipart/form-data` request body to the function as raw bytes instead of refusing it with a 422.
- 7d89452: Pikku no longer runs on MySQL or MariaDB. A MySQL database is reached through `@pikku/addon-mysql`, like any other outside database; Pikku's own tables and the `pikku db` commands need Postgres or SQLite. `@pikku/kysely-mysql` is now an empty package. Removed: `@pikku/migrator-sql/mysql`, `mysqlUrl`, `db/mysql`, `db.engine: 'mysql'`, the `mysql` key in per-engine SQL and the MySQL exports of `@pikku/kysely`. A `DATABASE_URL` with a scheme Pikku does not know is now an error instead of being opened as a SQLite file. See "MySQL is an addon, not a database Pikku runs on" in docs/MIGRATION.md.
- 1106fa4: Expose exported graphs and messaging providers as typed named services. Generate provider imports per deployment and report dynamic registry access with PKU958. Use `dynamicServices: ['messaging']` or `dynamicServices: ['graph']` on functions that intentionally select providers at runtime.

  Remove `MessagingRegistry.add`. Register providers through exported `wireMessaging` declarations. Tests can supply providers for one test with `setTestMessagingProviders(t, providers)` from `@pikku/test`.

- 81b4e3a: Node.js 26 is now the minimum. Node 24 and older are no longer supported. Projects and addons that `pikku` creates depend on `@types/node` 26.
- b7795e4: Replace the event hub relay registry and per-topic maps with one optional host `clusterRelay` shared by rooms and application subscriptions. Return a `PgClusterRelay`, `RedisClusterRelay` or `NatsClusterRelay` from the singleton factory to forward live updates across nodes. Remove old relay registrations. Addons retain the application publisher and cannot receive the host relay through service injection.
- bc2d77d: Generate the existing OTLP span and event attribute allowlists from pinned OpenTelemetry, GenAI and Pikku definitions. Exported keys and storage types stay unchanged.

  HTTP function spans now report standard uppercase methods such as `GET` and `POST`, with `_OTHER` for unknown methods. Update case-sensitive telemetry filters. Route definitions and request methods keep their existing values.

- 38efe5f: Use the OpenTelemetry SDK for runtime traces, metrics and logs. Configure processors and readers at startup through @pikku/otel. Replace the OTLP sink registry with an injected live run feed and support Cloudflare Worker trace delivery over diagnostics channels.
- db3652b: Share a typed, coalesced cursor for each connected room member.
- fe5ce90: Add schema-validated, keyed locations to channel rooms.
- 1ec5dbd: Coordinate room members with renewable, observable locks backed by LeaseService.
- 1106fa4: Declare typed relationships with `defineGraph` from `@pikku/core/graph`. Bind the injected `graph` service to an authorized scope to connect nodes, remove edges and traverse either direction. Local projects requesting the service use process-local memory unless the host supplies a provider.
- a001d76: A workflow run with an owner no longer demands a `sessionStore` when its work needs no session. A DSL or graph workflow declared `auth: false` now runs without a store, and so do sessionless steps and graph nodes inside it. Before, any run with an owner and no store failed, so workflows started by a signed-in user never ran on deploys without a core `sessionStore` (#2841). A step that needs a session still fails closed with `MissingSessionError` and reloads its owner's session on every execution. A workflow that needs a session is still refused before it runs. The decision doc now says a run loads its owner's session every time it executes work that needs one.

  A step of a run that has an owner no longer inherits the session of whoever started the run. With no queue (an inline run), the step's wire carried the starter's session, so a step that needs a session could run with no store, and after a store change it ran with a stale session. The step wire now always sets `session` for an owned run, to `undefined` when there is none, so the function runner loads the owner's current session or refuses. Its `getSession` now returns the session the step runs with, and `setSession`, `setInitialSession`, `clearSession` and `hasSessionChanged` are absent: a step cannot change the starter's session. A remote step (one run through `deploymentService`) of an owned run is now sent the owner's session, where a human-owned run sent none before.

  A step that runs an agent is now called as the run's owner: the agent gets the owner's session and credentials, on inline and queued runs alike. Before, an agent that needs a session worked only in an inline run, where it used the starter's. An `auth: false` agent whose owner has no stored session now runs as an anonymous caller, where an inline run used the starter's user id for its threads.

- b144576: Declare a graph `temporal: true` to keep the history of its edges: write with `{ at }`, and read what was in effect at a moment, as known at a moment, with `at(validAt, { knownAt })`. Providers add it as `GraphService.temporal`; `InMemoryGraphService` and `KyselyGraphService` do. Run `pikku db generate` and `pikku db migrate` to install `pikku_graph_history`. History is stored apart from plain edges and is never erased. Graph walks on SQLite databases without `ANALYZE` no longer read every edge at each step.

## 0.12.175

### Patch Changes

- ee04401: Declare short, typed storage operations with `pikkuAtomicFunc`. Run `pikku all` to compile their checks and writes to Lua. A host can install the generated functions with `createValkeyAtomicStore` and inject `atomicStore` for one server-side call per operation.
- 252e9ba: Declare agent model aliases with `defineModel` and run `pikku all` for autocomplete and capability checks. A host can supply `agentModelResolver` to select the binding on each run and resume. Packages without declarations keep their current model configuration.
- a3be7cb: Expose shared AI gateway storage contracts, a Redis cache adapter with a required per-gateway prefix and a Kysely usage writer that accepts deliveries directly. Compile bounded counter and lease reads, nullable field updates and multi-field audit entries in Pikku atomic functions.
- 8b8ddcc: Document host dispatch, scheduler, shutdown, model discovery and token comparison with examples. Expose the related option, context and agent map types through the generated imports.
- 2674be2: Fix a workflow run that could stay `running` forever when a worker finished a queued step before the step was marked `scheduled`. Marking a step `scheduled` now only moves it from `pending`, so it no longer overwrites a step that is already running or finished.

## 0.12.174

### Patch Changes

- c4b11aa: `pikku addons remove <name>` takes an add-on out of an app. It removes the dependency with the project's own package manager, deletes the file that wires it, and runs `pikku all`. A package the app wires a second time stays installed. It never drops tables or deletes saved keys, and says so. It refuses an add-on that is not wired, one that another wired add-on uses, one whose package other files import, and a wiring file that holds other code, without changing anything; if the package manager fails, the add-on stays wired. On Windows, `pikku addons add` and `pikku addons remove` now run the package manager's `.cmd` shim through the shell.

  Secrets and variables can now say `hostProvided: true`, which reaches `pikku-secrets-meta.gen.json` and `pikku-variables-meta.gen.json` so a console can stop asking for what a managed host supplies. The generated auth declarations mark the OAuth-proxy secret, its three settings, and the provider secrets an app does not configure itself.

- 64f13c1: The CLI runs on Bun 1.5 or later only. Started on Node it re-runs itself on Bun, and says how to install Bun when there is none. `tsx`, `@jridgewell/trace-mapping`, `@pikku/node-http-server` and the optional `@pikku/ws` and `ws` peers are gone from its dependencies. A project that ran the CLI on Node without setting `deploy.bundler` is now bundled with Bun; set it to `"esbuild"` to keep esbuild. The Pikku libraries still run on Node.

  `pikku dev --coverage` now always uses istanbul. A one-line guard such as `if (!item) throw …` is reported as missed until the `throw` runs, so coverage can go down.

- 7bbedc4: Mark parentless HTTP server spans as trace roots so telemetry consumers can identify successful and failed requests. Preserve the parent of trusted inbound traces.
- 2bc6cac: Order issue and incident pages by latest activity and ID. Pass the opaque next cursor back to the same scoped list to resume from its original boundary.
- 27c278a: Return a conflict for stale or competing incident commands and a bad request for invalid pagination or ignore deadlines. Callers can handle these errors without parsing message text.
- 7726ed9: Recheck the responder's current access and group identity before each direct issue or incident write, including retries after a concurrent update.
- 3441484: Allow incident readers to detect recently completed HTTP failures from longer requests. Telemetry stores can apply the new completion interval before limiting root spans. The shared store tests check the interval boundaries.
- 36eb173: Add opt-in incident MCP tools backed by scoped, expiring human confirmations. Public incident RPC now requires `scaffold.incidents.expose`. Direct mutations also require `pikku:incidents:direct`.
- aac5ad9: Allow verified HTTP telemetry to build a per-group seven-day p95 baseline for sustained latency rules. Retain the reference during degradation and support isolated previews.
- a80e79d: Evaluate rate, p95 and sustained incident rules from verified HTTP telemetry. Evaluate equal-time outcomes in a batch together and keep subsequent faults from hiding a proven breach.
- 47a04c6: Recheck the current triage decision before dispatching automatic investigations. A human can still request a review after a rolling threshold expires.
- 0ab2c07: Store scoped incident history, grouped observations and delivery leases together. Retry each configured destination independently with a stable delivery ID.
- 5d05e5a: Report individual typed domain findings with durable receipts. Reconcile them against inventory snapshots while preserving tenant boundaries, positive observations and recovery requirements.
- 344e6ad: Add typed issue definitions, partitioned snapshot reconciliation and persistent deadlines with idempotent receipt handling.
- 903fdad: Bind incident requests to authorized managers and authenticated identities. Resume pending deliveries and overdue expectations through the generated scheduler.
- 344f435: Expose the status of a returned web Response to HTTP middleware as it unwinds so that telemetry records failures before the HTTP runner writes the response body.
- a451499: Expose literal incident policies keyed by defining export in the function metadata of both inspectors.
- 26d3590: Keep an investigation superseded after issue or incident closure. Match workflow subscriptions to the reported issue type, including fault and latency events within the same group.
- 85ac3ee: Version incident lifecycle events and persist opaque group and causation references, aggregate identity, episode and policy revision with each transition.
- bccfb86: Preserve the HTTP outcome producer and sequence in OTLP exports. Keep recovery unknown when the most recent full window has no eligible requests.
- 3cb5bb9: Keep event IDs bound to their terminal operations across redelivery. Reject contradictory outcome batches and invalid durations, and accept terminal reports carrying extra application input.
- e279a57: Recheck the incident and severity before dispatching on-call pages. Skip obsolete alerts and acknowledgements across restarts and reviewed retries while preserving case creation for lifecycle sinks.
- 231b4fa: Add provider-neutral issue and incident contracts, reusable function policies and deterministic triage for failure counts, rates and latency.
- 8651ed6: Recheck current access and tenant identity before returning a list or individual issue or incident from the host.
- d20f288: Audit incident provider references and retries, require reconciliation of ambiguous non-idempotent writes and reject stale recovery evidence.
- 96bd3ca: Verify recovery from scoped, sequenced HTTP outcomes for an independently enrolled set of producers. Keep incidents open when coverage cannot be established.
- 065b3e2: Allow incident sinks to return a confirmed provider rejection. Respect cooldowns on safe retries and retain the review requirement for uncertain sends.
- 25b3d31: Enable scoped incident functions, system roles, a recovery schedule and a response workflow with scaffold.incidents. Opt into the read-only MCP tools with the mcp option.
- 9628e5c: A finding that happens after a healthy snapshot is taken, but is reported after that snapshot closes the incident, now opens an issue. It was dropped as superseded.
- 420d61b: Require the full run of healthy stock checks for every linked issue before verifying incident recovery, including after an operator resolves an issue.
- 39db7ce: Read scoped HTTP failure evidence from TelemetryStore root spans for deterministic incident detection. Report capped reads and keep recovery disabled for partial coverage.
- f6a3586: Support validated, time-scoped incident threshold revisions with a version on each revised match. Replays use the threshold in effect at the latest eligible observation.
- 8a9046a: Deliver scoped incident workflow assignments independently of provider jobs. Regenerate the incident scaffold, configure a workflow grant on the host and use handoff to start one workflow run per assignment. Internal response jobs can now run from the scheduler without a signed-in user.
- ad6757c: Validate recovery defaults and reject invalid policy fields or rates that round to zero. A malformed recovery condition from an older snapshot leaves the incident open for human review.
- 3ab0235: Require the approved workflow name and graph hash in incident trigger grants. Pending assignments and start retries check that version. Concurrent starts in the in-memory workflow service can no longer overwrite the same run.
- 9628e5c: The generated messaging functions answer 400, 403, 404, 409 or 413 for a bad request, a missing grant, an unknown delivery, a conflict or an oversized message. They used to answer 500.
- 14d0ce9: Move the email singleton to messaging.email. Update service declarations, auth callbacks and allowShadowedServices to use messaging. Add typed message definitions and provider-specific renderers.
- ae38dfc: Allow authorized reviewers to record verified outcomes for ambiguous message deliveries without retrying the send.
- a8c4427: Configure scoped message routes at runtime, persist per-recipient delivery and retry state, and enqueue declared messages from incident sinks.
- 90469f4: Generate scoped messaging operations and a scheduled delivery worker. Offer read-only delivery and catalog tools through opt-in MCP.
- 53e5999: Adapt typed text connectors to routed messaging with scoped credential resolution and provider-specific content.
- 21909d7: Runtime facts for a Triggers and Chat screen, all additive. `pikku all` now writes `trigger/pikku-trigger-declarations-meta-verbose.gen.json` (`{ disabledTriggers, listenerSources }`, names only; a verbose file that `pikku dist` ships like the others) because the runtime meta leaves out a `disabled` trigger and a `wireTriggerSource` whose function is not a named one; `LocalMetaService.getTriggerDeclarationsMeta()` reads it, and the inspector state now keeps both lists through `serializeInspectorState`. With a `triggerSourceStore`, the trigger runner records each listener's `state`, `startedAt`, `lastFiredAt` and last error, and the messaging runner each registration's `verifiedAt`, `lastMessageAt` and last refusal, through four new optional `TriggerSourceStore` methods (`recordListenerStatus`, `listListenerStatuses`, `recordMessagingStatus`, `listMessagingStatuses`); `lastFiredAt` and `lastMessageAt` are written at most once per 30 seconds, and an app with no store, or a store without the methods, records nothing. `KyselyTriggerSourceStore` keeps them in two new tables (`pikku_listener_status`, `pikku_messaging_status`, schema `runtime-status`: run `pikku db generate`), and keeps working without them until migrated. The admin addon gains `admin:triggerListenerStatus` and `admin:triggerDeclarations` (`admin:triggers:read`) and `admin:messagingStatus` under the new `admin:messaging:read` scope. `admin:triggerSourceList` is unchanged. The messaging runner records a refusal thrown from `verifyWebhook` (a forged Slack POST) as `rejected`, counts a request the adapter let through as verification evidence, debounces refusals, never records a bare GET probe, keeps one write out per source, retries a failed or unanswered one, and gives `flush()` a 2 second deadline; the newest start owns a listener's `state`, so an old process stopping during a rolling restart leaves the new one `running`; the Kysely store only moves its timestamps forward and retries the status-table check instead of switching status off for good. `ADMIN_SCOPE_TREE` in `@pikku/better-auth` now matches `@pikku/addon-admin`'s tree (adds `admin:messaging:read`, `virtualUsers.run` and `virtualUsers.schedule`).
- c8ecdff: A workflow orchestrator job whose pass settled the run as failed is now discarded instead of rethrown, so queue backends no longer redeliver it. The redelivery only saw a settled run and did nothing, while the failure stays on the run and in the log. A run that is still unsettled, or unwinding, keeps its retry. A skipped job for a settled run that did not complete or get cancelled now logs a warning.

  `@pikku/cloudflare` (the native `queue()` handler) and `@pikku/azure-functions` now acknowledge a discarded job instead of failing the batch or the invocation, so the rest of a Cloudflare batch still runs. The "workflows that need a session require a sessionStore" error and its decision doc name the real stores (`@pikku/kysely`, `@pikku/redis`, `@pikku/mongodb`; `InMemorySessionStore` from `@pikku/core/services` for local use) instead of `@pikku/better-auth`.

- 77ba76c: `pikku doc` lists the methods of a service again, such as `getUploadURL` on `ContentService`, and `do` on `TypedWorkflow`. The Rust inspector had been leaving both out.

  The core services, table declarations, agent input and key pairs now say what each key is for, and `defineTables`, `defineServiceAccount`, `getAttention` and `refreshAttention` come with an example.

- 9cdef78: An HTTP error mapped to a 5xx status is now logged with `logger.error`. The client only gets the generic message and an error id, so the cause of a `ServiceUnavailableError` or `BadGatewayError` was recorded nowhere. This includes the 503 a disabled feature answers, so error-rate alerts may see more lines. The error id of an unmapped error moves from `logger.warn` to `logger.error`, beside its message.
- f4dcde6: Register outbound providers and conversations with `wireMessaging` from `#pikku/messaging` or `@pikku/core/messaging`. Use `wire.messaging.reply` or return a message to reply in the originating Slack thread. Run `pikku update --update` to migrate legacy imports and recognized handler references, then run `pikku all`. The listener service is now `LocalMessagingService` from `@pikku/core/services/local-messaging`. Studio setup uses `definePlugin({ messaging })` and the admin status query uses `admin:messagingStatus` with `admin:messaging:read`. Review the runtime status table rename in the migration guide before applying schema changes.

  Messaging adapters can specialize the shared input and reply contracts. Use `InboundMessage` and `OutboundMessage` for portable handlers, or the provider’s types for metadata and rich content. `wireMessaging` checks the handler against its adapter.

- 1787069: Workflow summary for consoles: `WorkflowRunService.getWorkflowSummary({ since })` returns per-workflow run counts by status since a date, runs running now, the latest start, the top failed steps, slow running runs and approximate storage, all from indexed queries and write-time counters. `clearRuns` deletes a workflow's finished runs older than a date, `recountStorage` backfills the storage counters, and `listRunPage` pages through every run of a workflow by keyset (sorted by start, last update, status or duration). The admin addon exposes them as `getWorkflowSummary`, `clearWorkflowRuns`, `recountWorkflowStorage` and the list function `listWorkflowRuns`. Kysely stores keep the counters, and the listing's extra indexes on `workflow_runs`, in a new optional `workflow-storage` schema; run `pikku db generate` and `pikku db migrate` to create it.

  The admin functions take dates as ISO 8601: a bare date (`2026-03-01`, UTC midnight) or a timestamp with `Z` or an offset. A timestamp without a zone is refused, since JavaScript would read it in the server's zone. A run filter gives each field once; an empty status list selects no runs.

  Upgrading a Redis store: the summary, the run listing and `clearRuns` read indexes that only runs written after the upgrade are in. Run `recountStorage()` (or the admin `recountWorkflowStorage`) once, while workflow writes are quiet, to index the runs written before it. `clearRuns` leaves a `cancelled` run alone for `CANCELLED_CLEANUP_GRACE_MS` (5 minutes) after its last update, since compensation may not have started yet.

  A `listRunPage` cursor whose sort values are not ones the store hands out (a start time that is not a time, say) is refused with `BadRequestError` instead of returning an empty page. On MongoDB, writing a step for a run that no longer exists, or that a cleanup has claimed, throws `WorkflowRunNotFoundError` and leaves no step behind.

  On MongoDB, a deletion that was interrupted leaves its run claimed and hidden, with some of its steps already gone. The next `clearRuns` for that workflow finishes it once the claim's lease has lapsed, whatever that call's own cutoff, statuses or `keepFailed`, and counts it among the runs it deleted.

## 0.12.173

### Patch Changes

- c24062c: Allow schedules to run under a declared service account. Enable service accounts on the Better Auth machine user plugin, migrate the stage, sync its system roles and provision the reviewed accounts before enabling a bound schedule. Regenerate with a matching CLI and inspector. Existing unbound schedules keep their caller semantics.

## 0.12.172

### Patch Changes

- e675f77: `pikku validate`'s core-import check now hints a leaf that exports the names it reports: `#pikku/agent` re-exports `runAgent` and `resolveModelAlias`, `#pikku/mcp` re-exports `getMCPToolsMeta`, `runMCPTool` and `MCPError`, `#pikku/scenarios` re-exports `runConversation`, `TargetAgentDriver` and `VirtualUserLLM`, and `#pikku/utils` re-exports `getSchema`. The check also reads `lint.coreImport` from the root `pikku.config.json` when it runs in a main package, whose own config may only hold `"main": true`.

## 0.12.171

### Patch Changes

- 757c808: Trace injected cache reads, writes and deletes across providers. Record typed cache hits after schema validation and keep cache keys and values private.
- eeb87ec: Declare read-only computed columns in app tables on SQLite, PostgreSQL and MySQL. PostgreSQL and MySQL also support column and table check predicates with generated migrations.

  For complex formulas, declare `computed: true` and create the generated column in an app migration. SQL collection apps must install `@pikku/kysely` and run `pikku all` after upgrading. The collection SQL helpers moved from `@pikku/core/collections/sql` to `@pikku/kysely/collections`.

- c4b5307: `ContentService.listFileInfoByPrefix(bucket, prefix, visibility?)` lists files with their size in bytes, when they last changed (ISO 8601) and a content type (the extension's, where the store does not report one). `listFilesByPrefix` is unchanged. Implemented in local, scoped, S3 and B2 content. The admin addon's `contentListFolder` files gain `size`, `lastModified` and `contentType`, its folders gain `size` and `lastModified`, and `contentListBuckets` buckets gain `totalSize` and `lastModified`.
- d758611: A harness workflow can run as a step of another workflow, and `pikkuWorkflowFunc({ queue: { batchSize } })` sets the worker config of that workflow's orchestrator queue
- 13806d4: A step left `running` by a process that died is run again as a counted attempt (or failed once its retries are spent) instead of staying `running` for ever, and an inline step now holds a lease while it works so a live one is told apart from a dead one
- 92388cb: Tests for a parent workflow that runs several child workflows in parallel, inline and on a durable queue.
- c338992: Preserve session state and start trigger subscriptions in local development. Give gateway handlers and webhook receivers separate spans, report waiting workflows without false errors, and use registered scorer keys for sampled agent evaluations. Report workflow names, run IDs and step IDs from the start of each step span. Record trigger subscription names and the virtual user session flag in telemetry. Apply outbound channel middleware to local WebSocket replies returned by handlers as well as messages sent explicitly. Restore the input and output contracts for remote channel capabilities in the Go and Rust inspectors.

  Trace remote addon calls and reverse channel operations as client spans, retaining the registered addon namespace across protocols. Include remote functions in generated addon metadata and export the attention read and refresh helpers from the generated attention module.

- f3e1500: Refresh third-party dependencies across the workspace. The Vite plugins now accept Vite 8, the browser service accepts Puppeteer Core 26.2.0, and React Email accepts Paraglide 3, Magic String 1 and Oxc Parser 0.163 alongside the existing peer versions.
- 05597fd: `registerQueueWorkers` keeps the error of a queue that failed to register on that queue's result (`registrationError`), and `failedQueueRegistrations` lists them. `natsLifecycle.registerQueues` returns the result.
- cb15d73: Standalone servers using the built-in content store now require a dedicated `PIKKU_CONTENT_SIGNING_KEY` at startup. Generate 32 random bytes once per deployment, encode them as base64 and supply the value through platform secrets or the runtime environment. Upgrade core, CLI and the adapter together and rebuild the artifact. Request fresh upload and private download links after upgrading. Public reads and host-provided content services keep their existing behavior.

  `pikku dev`, `pikku serve` and `pikku db seed` no longer make up a signing key. A project that uses built-in content must supply `PIKKU_CONTENT_SIGNING_KEY` as a secret, or the command stops.

  Breaking: `LocalContent` now signs and verifies its own URLs. Its third constructor argument is a signing key instead of a `JWTService`. Servers take `localContent` instead of `contentSigningJWT`, `createLocalContentRequestHandler` takes `getVerifier` instead of `getJWT`, and `verifySignedContentRequest` is replaced by `LocalContent.verifySignedURL`. Previously issued links stop verifying.

## 0.12.170

### Patch Changes

- f4ad4a5: An addon's `variableGrants` and `globalVariables` now hold when its instance is resolved by namespace (an RPC or an HTTP route of the addon). They were dropped there, so every such call that read a granted variable failed with "Access denied to variable".
- ecbbc3e: Admin addon: the People screens' backend. `listUsers` now says what kind of account each user is (person, bot or guest), when they last signed in and their two-step state, and takes `filter` and `includeCounts`. New: `getUser`, `revokeUserSession`, `unlockUserTwoFactor`, `resetUserTwoFactor`, `createUserApiKey`, `revokeUserApiKey`, `createMachineUser`, `setMachineUserOwner`, `getSignInSetup` and `setSignInPolicy`, with new `admin:users:twoFactor`, `admin:users:keys`, `admin:users:machine`, `admin:signin:*`, `admin:orgs:*` and `admin:apps:*` scopes.

  `@pikku/better-auth` gains the `pikkuMachineUser()` and `pikkuTwoFactorPolicy()` plugins, the `PIKKU_SIGN_IN_POLICY` helpers (`parseSignInPolicy`, `validateSignInPolicy`, `mustUseTwoFactor`) and the helpers behind the new functions.

  The org, team and OAuth app functions: `listOrganizations`, `getOrganization`, `createOrganization`, `deleteOrganization`, `addOrganizationMember`, `setOrganizationMemberRole`, `removeOrganizationMember`, `inviteToOrganization`, `cancelInvitation`, `resendInvitation`, `setOrganizationMemberLimit`, `createTeam`, `getTeam`, `deleteTeam`, `addTeamMember`, `removeTeamMember`, `listOAuthClients`, `rotateOAuthClientSecret`, `revokeOAuthClientTokens`, `setOAuthClientDisabled` and `setOAuthClientOwner`.

  `@pikku/code-edit` gains the dependency-free `@pikku/code-edit/auth-source-edit` entry: `AUTH_PLUGIN_RECIPES`, `AUTH_PLUGIN_OPTIONS`, `CORE_AUTH_SECTIONS` and a token-scanning editor for the `pikkuBetterAuth(...)` file (`setAuthPlugin`, `authPluginsIn`, `setAuthPluginOption`, `readAuthOptions`, `setAuthOptions`) that turns a plugin or a setting on and off as a text edit.

  `@pikku/core`: an addon's `variableGrants` and `globalVariables` now also hold on the RPC call path (`rpc.invoke` and the exposed RPC routes), where they were dropped.

- efd1e60: DSL workflows: a const scalar literal types as string, number or boolean, a virtualUser on a plain step is PKU641, and a step result assigned to a name with a default stays a workflow variable
- 5c88547: A `pikkuWorkflowFunc` or `pikkuScenario` body can destructure its input (`const { orderId, customer: { id } } = data`, or the same pattern in the input parameter) and an awaited step result (`const { total } = await workflow.do(...)`). A destructured name compiles as the path it names (`data.orderId`, the step result's `total`), and a null or undefined object throws the `TypeError` at the statement, as the body does. Defaults, rest elements, array patterns, `let`/`var`, computed keys, binding `workflow`/`scenario`, destructuring any other value and destructuring inside a parallel body are refused with PKU641.

  `workflow.runId` and `workflow.name` (`scenario.runId`/`scenario.name` in a scenario) can be read in a DSL body; they compile to `["wire","runId"]` and `["wire","name"]`, which every run's wire now exposes without a wire extension, and graph-to-dsl prints them back.

- 3129e14: DSL workflows: a step result bound to a `let` is written to workflow state by an explicit `outputState` on the node, declarations are keyed per scope, and the graph-to-DSL generator prints both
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

- d53e6cd: DSL workflows: every variable declaration has its own identifier key, a catch binds an Error so String(e) matches the body, and graph-to-DSL prints scoped variables and unset lets
- 853926a: `definePlugin` takes `gateways`, keyed by a `wireGateway`'s `platform`, so a package declares how Studio sets up a chat-app gateway (`keys`, `address`, `check` and `link` steps, whose `title` and `text` are message keys) without any runtime code. A main app now gets the typed `definePlugin` at `#pikku/screens`, as an addon gets `#pikku/addon/screens`. New checks: a `wireGateway` whose platform has no `gateways` entry is a warning, and a failure under `--strict-meta` (PKU372); a second `definePlugin` in one package, which used to replace the first, is a build error naming both files (PKU371). A `keys` step's `secret` in the app's own `definePlugin` must be a declared secret (PKU373, typed in `#pikku/screens`), and `setup: []` is refused (PKU345).
- 88937cb: Translated meta. The text in code stays the base language; `i18n/<locale>.json` (kind → id → property, `{name}` placeholders) overrides it per key. `pikku all` checks each catalog against the generated meta (PKU379 override of nothing, PKU380 placeholder mismatch, PKU382 invalid catalog, PKU381 stale translation, PKU383 add-on not publishing `i18n/`) and writes it to `.pikku/i18n/<locale>.json`. The meta service's text getters take an optional `{ locale }` and overlay it, falling back `de-AT` → `de` → code; with no locale they return exactly what they did before. An app overrides an add-on's text under `addon.<namespace>`. The helpers live under the unpinned `@pikku/core/internal/i18n`; the public change is the optional `{ locale }` on the meta service getters.
- a317cc1: `MissingServiceError` now answers 501 (not implemented) instead of 500: the app is not set up for what was asked, which is not a server fault.
- 33728e3: `pikkuWorkflowComplexFunc` is removed. A workflow is a `pikkuWorkflowFunc` (compiled to a graph), a `pikkuWorkflowGraph` or a `pikkuScenario`, and the runtime runs only the compiled graph: a workflow whose meta has no graph fails when it starts, naming the workflow, instead of running its TypeScript body. A call to `pikkuWorkflowComplexFunc` fails `pikku all` with `PKU643`, which used to say complex workflows were not allowed, and `allow.complexWorkflows` is refused in `pikku.config.json`. Also removed: the inline form `workflow.do(name, async () => …)` (move the closure into a pikku function and call it by name), `InlineStepMeta`, the `'inline'` graph flow, the `'complex'` workflow source and the `dsl` field of workflow meta. A harness run is now a compiled workflow: declare it with `pikkuHarnessWorkflowFunc({ harness })`, which compiles to a graph of one `wireCall` to `runHarness`, and host it with `harnessRunExtension(setup)` from `@pikku/harness/engine`, which gives a harness workflow's wire `runHarness` and records each closure as an inline step. See `docs/MIGRATION.md`.

  A workflow's function can no longer be called by name (`rpc.invoke`, RPC, HTTP, a queue): it is started, and a call as a function fails with a `BadRequestError`. A run whose workflow no longer exists is marked `failed` (`WORKFLOW_NOT_FOUND`) instead of staying `running`. `PikkuWorkflowService.addRunExtension` adds a run extension, and a service now holds several (scenarios and harness runs together); `setRunExtension` is deprecated and adds rather than replaces.

- 417266e: feat: word a trigger on its wireTrigger and declare webhook source setup in definePlugin

  `wireTrigger` takes an optional `title` next to its `description`, both plain English and recorded in the trigger meta. `definePlugin` takes `triggerSources` (keyed by a webhook source's name: the gateway setup steps without `link`, plus a new `manual` step for what only a person can do at the provider's console; a `keys` step names the source's credential). It is typed at `#pikku/screens`, read statically by both inspectors and carried into the screens meta and the host's `installedAddons`. A webhook source's `events` now record each event's schema (`eventSchemas`) in the generated meta.

  New checks: a `wireTrigger` no source fires (PKU374), a source with no trigger (PKU375, a warning only), a wired trigger with no `description` (PKU376), a webhook source with no `triggerSources` entry (PKU377) and a `keys` step naming a secret that is neither a `defineSecret` nor the source's credential (PKU378); all but PKU375 fail under `--strict-meta`.

- cac979e: Reject untranslated workflow syntax during compilation. Preserve pinned workflow step versions across deployments and allow suspended runs to resume after restoring a missing function. Explain when a scenario step is passed to `scenario.do`.
- fddca48: Keep queued workflows resumable through dispatch failures, preserve successful results when a wake fails, and wait for outstanding retries. Cancelled runs skip queued forward work. Compiled workflows honor `compensate: false`, distinguish literal and generated step names, and reject approvals received at or after their deadline. Step errors retain their name, message, code and status on replay.
- 79a22df: Resume the step whose pinned RPC was missing without replaying exhausted siblings or forwarding a refused version to another deployment. Restore Cloudflare workflow resumption, preserve cancellation run IDs and wrapped wire reads, and identify addon scenario steps passed to `scenario.do`.

## 0.12.169

### Patch Changes

- 7dcc517: `pikkuWorkflowGraph` workflows now run on the same step engine as DSL workflows (the graph walker), and the old graph runner is gone. Behaviour that changes for a graph run:

  - A node that declares no `retries` gets the engine default of 5 retries inline, as it already did queued; before, an inline node ran once.
  - A join that waits on a branch that was not taken, and a fanned-out node with a recovered item and a `next`, now fail the run with `GRAPH_NODE_BLOCKED` naming the node. Before, the first left the run `running` forever and the second silently skipped its `next`.
  - A queued run started at a `startNode` stays scoped to that entry node; before, the scope was dropped after the first pass and the other entry nodes fired too.
  - A run whose workflow changed since it started resumes by the stored version's source: a graph version on the graph walker, a DSL version on the DSL interpreter. A DSL version used to resume through the graph runner, which skipped every flow node.
  - `recover` now fires for every failing instance, including inside a loop and for each failed item of a fanned-out node, instead of completing the run early.
  - A step whose RPC is not deployed is marked failed and the run suspended with `RPC_NOT_FOUND`, inline and queued, the same on the walker as it was on the runner.
  - A graph node's `getState()` no longer returns the engine's internal bookkeeping keys.

- 63a6031: A `pikkuScenario` body now compiles to a graph under the workflow DSL rules, and the runtime runs only that graph. The graph holds each scenario call as one generic `wireCall` node (a wire method name and expression arguments) that core calls without knowing what it does; `@pikku/test` provides the methods, resolves the virtual user a call names, and fails a step whose virtual user the run was not given. Only the scenario API compiles to a `wireCall`, and the scenario's meta lists them as `wireMethods`. `virtualUsers.x` in a guard reads the run's wire. What the compiler cannot convert fails the build with `PKU679`, worded for a scenario author:

  - a scenario takes no services: `{ logger }`, `{ config }` and `logger.*` are refused (`PKU673` now lists every destructured service). Log from a `pikkuScenarioStep`, or assert on a step's result.
  - an inline `scenario.do(name, async () => …)` closure, and a bare `virtualUsers.x.invoke(…)` or `.converse(…)`, are refused. Move the call into a `pikkuScenarioStep`.
  - a virtual user that is computed (`virtualUsers.a ?? virtualUsers.b`, `Object.values(virtualUsers)[0]`), `Date.now()`, `JSON.parse`, a module const that is not a literal and a computed object key are refused. A regular expression in `expectError`'s `matches` is refused too: write the text the message must contain. A `virtualUser` must be `virtualUsers.x` of the scenario's own third parameter, or a `const` name taken from it (a lookalike, a value from `data` or a step result, a destructuring default or a shadowed name is refused), and an `expectEventually` or `waitFor` predicate takes one parameter.

  For every DSL workflow, a `catch (e)` binding now carries `e.status` beside `name`, `message` and `code`, and `Boolean(x)` and `JSON.stringify(x)` (one argument) are allowed in a body. The seven scenario examples the CLI scaffolds from no longer log. See the 0.13 migration guide.

  The compilers also stop reading a literal `0`, `false`, `''` or `null` as absent: an `inputExpr` of `0`/`false`/`null`, and the `times`, `atLeast`, `atMost`, `calledWith`, `within`, `interval`, `matches` and `reference` options of a scenario call, now reach the graph (`times: 0` used to read as "called at least once"), and a `description` on a `workflow.do` call reaches its node. The runtime throws, as the body did, for a node that names a virtual user the run was not given and for a `scenario.context` write through a missing value, and a scenario run whose definition changed fails with `VERSION_CONFLICT` instead of resuming without its scenario wire.

  Core calls a scenario's wire methods only when the graph lists them in its `wireMethods`, the run extension declared them (`decorateWorkflowWire` now returns `{ methods, readable }`) and the wire holds them as its own functions; the `["wire", …]` expression root reads only declared properties and never a function; and each call of a lambda argument gets its own evaluation budget. `runScheduledTask` is a recorded step, a `return await scenario.do(...)` returns the call's result, and `@pikku/knowledge`'s hollow-scenario check, `@pikku/test`'s scenario coverage and `pikku graph` read the scenario's `wireCall` nodes.

- 8a61b14: fix(workflow): a sub-workflow runs under an id derived from its step, so a start cut off before its link was recorded is found again instead of started a second time

## 0.12.168

### Patch Changes

- 5e7a281: An addon now reads only the variables it declares. Before, `variables.get` and `getAll` returned any environment variable, including the ones holding the app's secrets, and `set` and `delete` were open. Lend more with `variableGrants` on `wireAddon`, or hand over everything with `globalVariables: '<reason>'`.
- ea76001: Audited functions now get their wire services:

  - On a channel, an audited route or lifecycle function builds its own wire services for the call, instead of reusing the ones built once for the connection, so its database writes are recorded. Other routes keep the connection's.
  - A service the factory was handed, such as a singleton, is no longer closed after the call.
  - `audit` set through a spread is now detected.

  Run `pikku all` again to update the generated metadata.

- 225d384: Audit records are no longer silently dropped. `KyselyAuditService` used the query id (`q-1`, `q-2`…) as the row id, which repeats on every call, so later rows were ignored as duplicates. Every event written through an audit log now gets its own `eventId`, unless the caller supplies one. Large batches are now inserted in chunks instead of failing whole. Records already dropped cannot be recovered.
- 866800f: Fold the sub-workflow guard in `rpcStep` into the step-lease check, bringing `pikku-workflow-service.ts` back under the 2000-line module cap. No behaviour change.
- 0b7fd41: Every runtime now hands an app's `pikkuServices` factory a `logger`, `variables`, `secrets` and, when the project has `@pikku/schema-cfworker` or `@pikku/schema-ajv`, a `schema`. The generated wrapper builds any the host did not pass (a console logger, the variables of `process.env`, secrets read from those variables, the schema package's service), so `pikku dev`, `pikku serve`, the Cloudflare, Lambda and Azure entries, Next, the CLI runner and hand-written `start.ts` files all supply them. `existingServices.logger`, `.variables` and `.secrets` are typed non-optional in the factory.

  - `pikku dev` and `pikku serve` pass the variables they built the config from.
  - The shadowing warning no longer fires for a service that wraps the host's own (`new TypedVariablesService(existingServices.variables)`).

- 984aa01: `pikku dev` no longer answers "Function not found" for a new function after it regenerated `.pikku`. The hot reloader's file watcher can miss a change (recursive `fs.watch` on macOS, or a busy machine), so the function was listed but never imported until a restart. After each codegen pass the dev server now imports every function codegen registers that the process has not loaded (`importMissing` on the reloader handle).
- e1951a8: A DSL workflow ending in `return await workflow.do(...)` returns that step's result again. Since workflows run from their compiled graph, the returned step compiled to a plain step and the workflow's output was `undefined`.
- c341865: `@pikku/core/safe-fetch` exports `setDefaultHostResolver`, so a host can install its own DNS resolver for `safeFetch` without a patch to the package's `dist`.
- 5ae7449: An inline workflow run on `InMemoryWorkflowService` with no queue service now continues after a `workflow.sleep` (or an answered approval) instead of staying `running` forever.
- 8100875: A function's `input` schema now runs, and it is the only thing that judges the input. Before, only the generated JSON Schema was checked, so refinements, coercions and nested defaults were skipped.

  For a function with a Zod `input`, Pikku no longer fills defaults, coerces text or checks the JSON Schema itself. The schema does all of it, the same way for every function call (HTTP, CLI, queues, RPC). A channel's opening data is not a function input and keeps its JSON Schema check. Functions typed with plain TypeScript keep the old path.

  This can change behaviour:

  - Input the schema refuses is rejected with a 422, naming the rule (`required`, `type`, `minimum`, `minLength`, `format`, `enum`, ...).
  - `.default(() => ...)` runs on every call, at any depth, instead of once at build time.
  - The function and its permissions receive the parsed value, and refinements see the defaulted data. Async refinements run before permissions are checked.
  - Text from a query string or argv is no longer turned into numbers, dates or arrays for you. Use `z.coerce.number()` and `z.coerce.date()`. A comma-separated list is no longer split for you, and `z.preprocess` is not available (it is a transform, PKU491). Take a string and split it in the function. `z.coerce.boolean()` reads `"false"` as `true`.
  - An object schema decides what happens to keys it does not declare. `z.object` drops them, where the JSON Schema check used to refuse them with a 422. Use `z.strictObject` to refuse them, or set `"strictObjects": true` in `pikku.config.json`: the build then fails (PKU494) for any function input that holds an object that is not `z.strictObject`, and `pikku update --update` rewrites `z.object` in those input schemas for you.
  - An async refinement now runs before permissions, so a refinement that looks something up answers a caller who has a session but no permission.
  - `z.date()` anywhere in a function's `input` is a build error (PKU493): JSON carries no `Date`, so it can only refuse the text it is sent. Use `z.coerce.date()`. A `z.date()` in an output is unchanged. Generated database schemas now use `z.coerce.date()`.

  The generated JSON Schema (OpenAPI, clients) no longer requires a nested field that has a default, as it already did not for a top-level one.

- ce936a4: The serverless channel runner no longer sends an unregistered error's message and name to the client in production. It now follows the local runner and the HTTP handler: a registered error's message is sent, and any other error is reported as `Internal server error` with its trace id, with the real message and name shown only outside production. Before, a plain `Error` thrown in a function behind a WebSocket on Lambda or Cloudflare reached the client in production.
- dbfc0f8: An approval gate's schema in a `pikkuWorkflowFunc` must now be an exported module-level const (`export const Decision = z.object({...})`); anything else fails the build with PKU641. Generated code imports it and registers it with the new `addWorkflowApprovalSchema` (`@pikku/core/workflow`), so workflows with an approval gate also run from their compiled graph and still validate the decision with the real schema.
- 5614852: fix(workflow): a pass the run lease turns away no longer resets the step numbering of the pass that holds it
- 968ded4: fix(workflow): `pikku.config.json` refuses the `workflows` block nothing read, and `workflow.sleep` takes a duration string only (the skill no longer says milliseconds)
- 3ec904b: DSL workflows may declare variables inside blocks (`const r = await workflow.do(...)` inside an `if`, a loop or a `try`), and a parallel loop body may choose its one step per item with `if` or `switch`.
- 59ccda3: A `pikkuWorkflowFunc` workflow now runs from its compiled graph instead of its TypeScript body, through the same workflow wire, so steps, retries, queued steps, child workflows and suspension behave as before.
- 394ef48: A DSL workflow's compiled graph now carries every value its body computes, as expression trees: conditions, assignments (`=`, `+=`, `++`, `.push`, `obj.a = ...`), step inputs and names, loop sources and return values. Loop bodies keep their assignments and branches, a local variable is no longer read as an input field of the same name, and `throw new Error(...)` compiles to a fail step. `@pikku/core` gains the evaluator for those trees.
- 5988f1a: fix(workflow): replay settles a step whose sub-workflow already finished, rather than treating it as a lost worker and starting another sub-workflow
- 40dff36: fix(workflow): replay of a queued run waits for a step's running sub-workflow instead of dispatching the step again
- cc87e19: fix(workflow): `rpc.startWorkflow` with `options.wire` keeps the calling step's run as `parentRunId`
- 4359160: feat(workflow): a run can be started under a caller-chosen id, and starting the same id again returns that run instead of creating a second one
- dfe6dc6: fix(workflow): a run replayed after a pass died between a step's error and its retry write takes the step back as a new attempt, rather than failing the run
- 7e232c1: `try { ... } catch (e) { ... }` is now allowed in `pikkuWorkflowFunc` workflows: a step that fails after its retries (or a `throw`) runs the catch with `e` as `{ name, message, code }`. A workflow pausing, suspending or being cancelled is never caught. `finally` is not supported.
- 0c92dea: New `workflow.waitFor(name, { check, input, until, every, timeout })`: calls the `check` RPC every `every` until `until(result)` holds or `timeout` passes, as durable steps and sleeps (no worker is held). It resolves to `{ timedOut, result, attempts }` and does not throw on timeout. Usable in `pikkuWorkflowFunc` workflows.

## 0.12.167

### Patch Changes

- b6537c1: Attention works across instances and per-unit deploys. The generated timer and `refreshAttention` run each attention func with `rpc.invoke`, so an attention func is an unexposed RPC again, with a `{ projectKey }` input and score output the inspector declares. An app's own attention func is `remote`, so a split deploy with `scaffold.meshRpc` can route to it. A `timeout` must be a number literal. `@pikku/kysely` gains `KyselyAttentionResultStore` on a new `pikku_attention` table, provided by `pikku dev` and `pikku serve` when there is a database. With a `leaseService`, timer checks on different instances do not overlap for the same project and widget unless a check outlives its lease. A manual refresh takes no lease.
- 1f7bcb9: Attention funcs run as plain function calls instead of persisted workflow runs, so a `1m` schedule no longer creates thousands of workflow runs an hour. A check is stored as its result, or `failed` when it throws or, on the timer, overruns, and no run history is kept.

  **Action needed:** set `scaffold.attention: true` in the app's `pikku.config.json`, or attention funcs never run. It generates one timer (`pikkuAttentionRefresh`, every minute) that checks what is older than each func's `every`, `getAttention` and `refreshAttention` with `widget` typed to the declared ids, and the `ATTENTION_CHECK_TIMEOUT_MS` and `ATTENTION_REFRESH_CONCURRENCY` variables. Registering a func no longer schedules anything.

  `getAttention` and `refreshAttention` are no longer functions of the admin addon: call them without the `admin:` prefix. `refreshAttention` no longer needs the `workflowService` and runs with the app's services. A func can set its own `timeout`.

- aaa22ea: Adds a typed cache. `defineCache({ prefix, schema, ttl })` from `@pikku/core/cache` is a declaration the inspector checks at build time; `pikku` generates a `TypedCacheService` from every declaration, so `cache.get('prefix', key)`, `cache.set('prefix', key, value)` and `cache.del('prefix', key)` are typed and use the declared ttl. There is no in-process fallback: `createSingletonServices` constructs the typed service over a backend. A `CacheService` ttl is whole seconds with a 60 second minimum on every backend; a shorter one is refused, never rounded up. `InMemoryCacheService` and `KyselyCacheService` (each taking a `maxEntries` option, which `pikku dev` fills from `config.cache.maxEntries`), `RedisCacheService` and `CloudflareKVCacheService` back it; the Kysely one sweeps expired rows every minute. `pikku dev` uses the Kysely cache when the project has a database and an in-memory one otherwise, and a Cloudflare unit that destructures `cache` gets a KV-backed one.
- 59a6219: Collections: a refused write says which value, a delete says what still uses the record, and images can be public. The schema services (ajv and cfworker) report every problem, not the first, and an `UnprocessableContentError` now carries `payload.fields` with each value's path, the rule it broke and the limit it crossed. Core's `FieldRule` holds only the schema rules and `invalid`; the rules only collections break, and the shape of their `ConflictError` payload, are `CollectionFieldRule`, `CollectionFieldProblem`, `CollectionConflictPayload` and `CollectionLinkCount` in `@pikku/core/collections`. Generated collection writes answer the same way for a link to a record that is gone (`linkGone`), an image that is missing, the wrong type, too big or broken, a patch that changes nothing, and a unique value that is taken (a `ConflictError` naming the field). A required text column refuses the empty and the blank, also when it sets its own `minLength`. The schema services keep a failure no named rule covers (`maxItems`, `not`) as `invalid`, and cfworker reads a limit behind a `$ref`. A delete of a record other tables point at answers `ConflictError` with `payload.linked` (collection, label, field, count; the first two are null where the caller may not read that collection); `describeCollections` adds `linkedFrom` and a `functions.links` read that counts them (only collections the caller may read, so a zero count does not promise the delete). A record that points at itself does not block its own delete. A collection with `publicRead: true` gives its image fields public links that do not expire (an image field may say `public` itself, and it must be true or false; images already stored stay private when a collection switches to public); lists carry `previewUrls`; a replaced or deleted image file is not deleted by the write: its key is recorded in the audit log as `collections.image.released` (when the app has one) for a later sweep to re-check and remove, because checking that no row names a key and deleting it cannot be one step, and a write that attaches the key in between would lose its file (the sweep itself is not built yet); and `pikku dev` and `pikku serve` raise the upload size limit to the largest image `maxBytes`. A relation, money or image field with no label of its own drops the ending that says how it is stored (`pageId` is Page, `amountMinor` is Amount, `imageUrl` is Image), so an existing app's generated labels change when it regenerates.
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
- 4443455: Update dependencies to their latest versions. The packages that use better-auth now require 1.7.29 or newer. `pikku validate` reports an error for a project on an older better-auth. `pikku db` no longer wraps the database it hands the auth factory to silence Better Auth's schema check, which 1.7.29 runs on first use.
- 659bddc: `pikku doc content` prints the worked upload again: the topic had been hidden by the door of the same name. `definePlugin` carries an example.
- 5612afc: `@pikku/core/services` has `TemplateEmailService`, the typed email service every project that sends templated emails used to copy: it renders a template reference with the built emails module it is given (core reads no file and knows no renderer) and sends through the transport; `TypedEmailService<Ref>` types a project's `emailService`. `LocalEmailService` can carry a `renderTemplate`, which `pikku dev` sets from `@pikku/react-email/dev` so an edited email shows on the next send without a restart. `@pikku/react-email` is build-only and ships the rest of what projects copied: `emailsViteConfig({ theme })` from `/vite`, and `pikku-react-email build | compile | watch`.
- d290fa8: Breaking: the HTML email templates are gone. Emails are React components in a `packages/emails` package built with `@pikku/react-email`, and the project's email service renders them when it sends.

  Removed: `pikku emails generate`, `init`, `catalog` and `add`, `pikku meta emails`, the `layout-emails-in-package` finding, `renderEmail` and its types, `MetaService.getEmailMeta` and `getEmailTemplateAssets`, `emailsMeta` and the email count in `WiringService.readAllMeta`, `@pikku/code-edit/emails`, `CodeEditService.updateEmailTemplate` and the re-branding of `emails/theme.json` when a theme is applied. A `pikku.config.json` that sets `emailTemplatesDir` is refused with what to do instead. The `placeholder-brand-email` check now reads `packages/emails/src/brand.ts`.

- 5e8129e: `mcpWireName` and `mcpResolveWireName` read the wire names that codegen records in the MCP metadata instead of sorting and sanitising every registered name on each call. `tools/list` and `prompts/list` used to repeat that work once per entry. Metadata generated by an older CLI has no recorded names, and the names are still derived for it as before. `assignMcpWireNames` is exported for the CLI, and the `wireNames` state slot holds the recorded wire name → registered name index.
- a1667b5: A call between units of a Cloudflare, Lambda or Azure deploy is now signed. The generated entry builds its deployment service before the app has built `jwt` and `secrets`, so the call went out with no token and the receiving unit refused it with a 401. The deployment service now takes whichever it was not given from the app's singleton services. The app still provides `jwt` and `PIKKU_MESH_SECRET`.
- 82b3c3e: `@pikku/core/mesh` has a new `MeshDeploymentService` base class, which signs a call and reads the reply so a deployment service only implements `send`. All the built-in services use it, so they now fail the same way: the error carries the status and body of a refused call, and a reply that is not JSON throws (Lambda used to return it as a string). `buildMeshHeaders` signs only with the `jwt` and `secrets` it is passed.
- 31f0f30: A remote `rpc.invoke` of a function that returns nothing now resolves to `undefined`. The response has no body, which the deployment services rejected as a failed call (or, on Lambda, returned as an empty string).
- 258146e: `TelemetryStore` can list individual calls. `rootSpans(scope, { since, until?, limit?, functionId?, wireType?, status?, minDurationMs?, tenant? })` returns the root spans of a window, newest first, where the existing reads only return totals per function. The in-memory store and the conformance suite in `@pikku/test/telemetry-store` implement and check it, so a backend that implements `TelemetryStore` needs the method before it passes.
- fd86157: A workflow wake-up that loses the run lease no longer requeues itself once per duplicate. Duplicates arriving before the one pending retry is due fold into it (`LeaseRetryCoalescer`, which also prunes entries whose retry never came back), so a run's retry loop stays at one job. A run that reaches a final status, by a leased pass or by cancel or recovery, has its released lease row deleted (new optional `LeaseService.forget`, `forgetReleased` and `listReleased`, implemented for in-memory and Kysely; Redis also deletes the token counter), and the workflow recovery pass sweeps released `workflow-run:` rows of finished or missing runs a batch at a time. `holdLease` takes an options object with an `afterRelease` hook (a number is still the ttl), and its closing renewal is retried when it throws, so a transient store error no longer reads as a lost lease.

## 0.12.166

### Patch Changes

- 7b61cf8: The span of a call through the public RPC route (`POST /rpc/:rpcName`) is recorded for the function it dispatches to, not for the generated `rpcCaller`. Its name and `pikku.function.id` are the called function's, and it stays an `http` span on the route. Anything that counts or groups root spans by function (a metrics summary, a failures list) now sees `probeEcho` or `getBooking` rather than every call as `rpcCaller`. A name that is not a function keeps `rpcCaller`, so a made-up name opens no new function to count. `runPikkuFunc` takes `spanFunctionId` for this, and `openFunctionSpan` an optional `name`.

## 0.12.165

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

- 960c49a: The default `cors()` allowed request headers now include `x-pikku-frame`, which a dev client adds when a host page shows the app in a named iframe, so the cross-origin preflight for it passes.
- d285dfc: The experimental harness declarations moved from `@pikku/core/harness` to a new
  package, `@pikku/harness` (AGPL-3.0-only). Change the import to
  `@pikku/harness` and install it as a dev dependency. `@pikku/core` no longer
  exports `./harness`, and its function meta type no longer declares `harness`,
  `failOn` or `writes`: read them through `HarnessFunctionMeta`.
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

- 9de0849: Scenario-only declarations left core's general types, ahead of the scenario
  runtime moving to `@pikku/test`. `CorePikkuFunctionConfig` no longer carries
  `before`, `after`, `skip`, `surfaces` or `requiresVirtualUser` (they are
  `ScenarioFunctionConfigFields`), `FunctionMeta` no longer carries
  `scenarioStepSurfaces`, `scenarioStepRequiresVirtualUser`, `scenarioStepAddon` or
  `scenarioStepTemplate` (they are `ScenarioFunctionMeta`), `PikkuWire`'s scenario
  slot is unconstrained and `scenarioStep` and `browser` come from the augmentable
  `PikkuWireExtensions`, and the feature registry is no longer in `pikkuState`
  (`getFeatures()` reads it). `@pikku/core/scenario` stops re-exporting
  `createCookieJar` and the HTTP response types, which live on
  `@pikku/core/virtual-user`. The meta JSON the inspectors write is unchanged.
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
- 22c255f: The client a virtual user is driven through lost its leftover `Scenario` prefix: `ScenarioVirtualUser` is `VirtualUserClient`, `ScenarioVirtualUsers` is `VirtualUserClients`, `ScenarioVirtualUserOf` is `VirtualUserClientOf`, `ScenarioHttpResponse` is `VirtualUserHttpResponse`, `ScenarioInvokeOptions` is `VirtualUserInvokeOptions`, `ScenarioRpcMap` is `VirtualUserRpcMap`, `readScenarioHttpResponse` is `readVirtualUserHttpResponse` and `ScenarioCookieJar` is `VirtualUserCookieJar`. The old names are gone, with no alias. The generated scenario barrel re-exports the new names.

## 0.12.164

### Patch Changes

- a873e56: Collections for addon tables. An addon declares its collections in its own `db/collections.ts`, with named actions and a tags field, and exports their handlers as `collectionHandlers` from `<package>/collections`. `pikku all` checks the declaration, refuses a package without that export and publishes it. An app opts in with `{ from: '<name the addon is wired under>' }` and can only switch operations and actions off and add checks. It gets the same scoped, validated and audited functions, one scope per action, which call the handlers: no query on an addon's tables is generated. A missing handler fails the app's build. `@pikku/core/collections` exports the `CollectionShape` type, which an addon built with `declaration: true` needs to name.
- a873e56: `@pikku/core/collections`: `defineCollections` declares which tables the collection backend may list
  and edit, as plain data. The subpath also holds the types of the description a
  collection screen reads and of the handlers an addon ships for its own collections.
- a873e56: A collection create or update now checks the stored file behind an image key before the record takes it. The file is read as a stream, which stops just past the field's `maxBytes`, and has to be a complete PNG, JPEG, WebP, GIF or AVIF of the type its key says, by how it begins and by its closing marker or stated length. A key of any other kind is refused. The image is not decoded, so this does not show that all of it is sound or harmless. A refused file stays in storage, and an upload URL can replace its file until it expires.
- 6b3e356: `createListenerMessageHandler` and `resolveGatewayAdapter` are no longer exported from `@pikku/core/gateway`. Both are runner plumbing that the gateway services call by relative path, and `resolveGatewayAdapter` was already tagged `@internal`. `wireGateway` is the gateway API.
- f64d4df: `setDefaultHostResolver` is no longer exported from `@pikku/core/safe-fetch`. Any dependency could call it with `undefined` and turn the SSRF guard back into literal-IP checks for every `safeFetch` in the process. `installNodeHostResolver` from `@pikku/core/node-host-resolver` is the one way to install a resolver.
- 6498961: `@pikku/core/services/wiring-service` no longer exports a second `NotFoundError`. It extended `Error`, was never thrown by `WiringService`, and shared its name with the registered `NotFoundError` in `@pikku/core/errors` (404), so an `instanceof` check against one silently failed for the other.
- 6027832: A workflow service built before singleton services exist no longer crashes its process. A standalone entry constructs `KyselyWorkflowService` (which wires the workflow queues) before `createSingletonServices`, and the per-workflow queue warning read the service's logger through `getSingletonServices()`, which throws while services are unset: `db migrate` and `serve` both died with `Singleton services not initialized`. The logger is now undefined until services exist, and the warning goes to the console in that window. The warning also counts only the workflows the inspector generates a `wf-orchestrator-*` queue for, so an app whose only workflows are attention-func refreshes (registered at runtime, run on the shared queue by design) or scenarios is no longer told its queue meta is missing.

## 0.12.163

### Patch Changes

- 6f7b3a1: `pikkuAttentionFunc({ widget, every, func })` declares in a `*.attention.ts` file whether a widget of an addon's arranged screens needs a look. It runs as the workflow `attention.<widget>` (a retried get step, then a store step), stores every run per project and widget with `updatedAt`, and refreshes on its `every` schedule and on demand. `@pikku/core/attention-func` exports it with `getAttention` and `refreshAttention`; `@pikku/addon-admin` exposes both as `getAttention` and `refreshAttention` functions. `pikku all` refuses a `widget` that is not a slot of the plugin's own arranged screens, naming the plugin.
- 34929df: Experimental harness declarations: `pikkuHarness`, `pikkuHarnessGate` and `pikkuHarnessGateAgent` in `@pikku/core/harness`. Both inspector engines read them; `pikku all` writes `.pikku/harness/pikku-harness-meta.gen.json` and the `HarnessGateName` union, and refuses a harness that lists an undeclared gate (PKU157). Gates carry `harness: true`, `failOn` and `writes` in their function meta and are left out of the app's registrations, schema register and every deployment unit. Nothing runs a harness yet.
- d340ea3: Harness gates are declared. A `pikkuHarnessGate` gets `wire.gate` (`worktree`, `base`, `attempt`, `changeId`, the run's `input`, `scratch`, `signal`, `tool(name)` for a binary pinned for the run, and `runCli`) and may list the rules a person can waive (`waivable`). A gate that writes nothing keeps `writes: []` in its meta. PKU644 no longer reports a complex workflow, whose inline steps (a harness run's) are not in its graph. `pikku changes done` runs its check and page compare with the running CLI, asynchronously, and no environment variable turns them off (`PIKKU_CHANGES_CHECK_GATE`, `PIKKU_COMPARE_GATE` are gone). `pikku changes next` takes `--merge-one`, and `--no-merge` replaces `PIKKU_CHANGES_NO_MERGE`. The changes addon's source may not import `spawnSync`, `execSync` or `execFileSync` (oxlint).
- 32d3ae5: A host can supply platform services from one module exporting `createPlatformServices(env, services, { requiredServices })`: a deploy provider names it with `platformServicesModule(ctx)`, and whoever starts `pikku dev` or `pikku serve` passes it with `--platform-services <module>`. On Cloudflare Workers, Cloudflare containers and the server entry, platform services are now built before `createConfig`, which receives the `variables` they provide. `pikkuPlatformServices` from `@pikku/core/lifecycle` types that module's function.
- fdca6f2: `pikku db generate` renames a table the way it renames a column. Declare the table under its new name with `renamedFrom: 'old_name'` and `generate` writes the engine's table rename instead of a create and an approved drop, so the rows stay. The indexes, keys and `onUpdate` triggers the engine names after the table are renamed with it, and a foreign key in another table follows the new name. It refuses, naming the table, when the migrations hold neither the old table nor the new one, when they hold both, on a `declareOnly` table, and when two tables are renamed from one name.
- aaad408: Contributors are removed, with `@pikku/core/contributors`, `wireAddon({ contributors })`, the contributors command and config keys, and a deploy provider's `contributorSupport`. Services are ordinary code in three layers: a host's platform services (`createPlatformServices`, named by a deploy provider's `platformServicesModule(ctx)` or by `--platform-services`), `pikkuServices` and `pikkuWireServices`. Only the platform layer receives the raw environment. A `kysely` the platform module returns gets the app's column coercion map. See docs/MIGRATION.md.

## 0.12.162

### Patch Changes

- 140d08a: Declared analytics events now ship inside the bundle. The bootstrap imports `analytics/pikku-analytics-meta.gen.ts`, which registers the declared names in runtime state; read them with `getDeclaredAnalyticsEvents()` from `@pikku/core/analytics` instead of `metaService.getAnalyticsMeta()`, which returned `{}` on a Cloudflare Worker or standalone binary and so dropped every event. `analytics/pikku-analytics-meta.gen.json` now holds names only; the declaration details moved to `pikku-analytics-meta-verbose.gen.json`. A Cloudflare worker or standalone build with an analytics sink and no declared event refuses to start (`assertAnalyticsSinksDeclared`).
- a6a1b07: `srcDirectories` is no longer read (the loader accepts and ignores it). A project's packages are found by role markers instead of keys in the root config: the root `pikku.config.json` holds every setting, and a workspace package's own `pikku.config.json` is only a marker. `"main": true` marks the one package that owns the wirings and services (inspected in place by the root); an `"addon"` section with a `"namespace"` marks each addon. The root finds them in its package.json `workspaces`, never in `node_modules`, `.pikku`, `dist` or a nested fixture. Zero or one `main` is allowed (a project with none is its own main); two is an error naming both, and so is a workspace package config with neither marker or with both. `base` and `addons` in the root config are refused with a message pointing at the markers. Root `pikku all` runs each addon in dependency order, then the main package, then assembles the backend SDKs. The main package's config holds only `"main": true` (any other key is refused, pointing at the root), and its pass reads the root's config, so its environments, scenarios, scaffold and db come from the root while it inspects only its own directory into its own `.pikku`; an addon's pass reads its own config; a backend filter can select an addon with `names: ["<namespace>:*"]`. The inspectors take a `baseDir` and PKU368 reports an addon service the project's `SingletonServices` does not provide (a wire service does not count), for every function of the addon. A `wireAddon` is matched to an addon by package: exactly one call may point at each addon, under its `namespace`; a different name or a second call is an error, an addon nothing wires is a warning. The scaffold and `pikku new` files are written in the main package. `pikku validate` checks the root, not the main package, as the project. See docs/MIGRATION.md.

## 0.12.161

### Patch Changes

- 6da4140: `srcDirectories` is no longer read (the loader accepts and ignores it) and two keys replace it: `base`, the one package that owns the wirings and services (inspected in place by the root), and `addons`, the addon directories each with a required `namespace`. Root `pikku all` runs the addons in dependency order, then the base, and assembles the backend SDKs; a backend filter can select an addon with `names: ["<namespace>:*"]`. The inspectors take a `baseDir` and PKU368 reports an addon service the project's `SingletonServices` does not provide (a wire service does not count), for every function of the addon. A `wireAddon` is matched to an addon by package: exactly one call may point at each addon, under its `namespace`; a different name or a second call is an error, an addon nothing wires is a warning. The base lives inside `rootDir`, and the scaffold and `pikku new` files are written in it. `pikku new addon` writes a `namespace`. See docs/MIGRATION.md.
- cbfc133: Database declarations: a column typed `bigint` reads as a number and throws above `Number.MAX_SAFE_INTEGER`; an undeclared `int8` or `numeric` reads as a string and `bytea` as `Uint8Array`; a `declareOnly` column's `type` is optional and derived from the database, and a `type`, `tsType` or `kind` that disagrees with the real column is an error. `default` and `onUpdate` take `{ now: true }`, `{ uuid: true }` (default only), a literal or `{ sql: { postgres?, mysql?, sqlite? } }`, spelled for the configured engine, with `onUpdate` generated as a Postgres trigger, a SQLite trigger or a MySQL column attribute. `input: false` marks a server-set column and removes it from the generated zod input schemas and the Kysely insert and update types. `default: { sql }` and an index `where` now take the per-engine object (breaking, see docs/MIGRATION.md).
- 5bee160: Add `addGlobalRateLimiter({ limit, windowMs, ipHeader?, onStoreError? })` to `@pikku/core/middleware`, which limits every external HTTP route and MCP tool per caller. A function's own `rateLimit` replaces the global limit, `rateLimit: false` exempts it, and a `wireHTTP` route can carry its own, which wins. `trustedProxies` says how many entries of a forwarded list your proxies appended; the list is read from the right. The generated unit-to-unit routes (`/mesh/rpc/:rpcName`, `/__pikku/queue-job`, `/__pikku/scheduler-job`) are exempt. Internal rpc, queue and workflow calls are never counted. The check runs before auth and validation and answers 429 with `Retry-After`; a limit with no `rateLimitService` answers 500, and a failing store answers 503 unless `onStoreError` is `'allow'`. `TooManyRequestsError` carries an MCP error code. The skills no longer document a `rateLimit` middleware that never existed.
- fa51478: A list function's generated input schema now comes from the real `ListInput<F, S>`. `filter` is the recursive `Filter<F>` through `$ref`, `sort.column` is an enum of the declared sort columns, and the fields of F are no longer merged into the top level. `pikku-inspect` also reports `PKU492` (error) when a generated input or output schema contains an `unknown` that the source did not declare, or any `never`. `LeafFilter` no longer admits `undefined` for optional fields.
- 21eb299: A function can be declared `mock: true`: input and output, no `func`. `pikkuFunc` and `pikkuSessionlessFunc` refuse a config with both or neither. The inspectors (Go and Rust) record `mock: true` in the function meta and keep the function in every map and client, but leave it out of the version manifest. Calling a mocked function on a backend fails with a 501 naming it. `pikku info functions --mock` lists the mocked functions, `pikku meta functions` shows the flag, and `pikku validate` reports each one as an error (a warning under `--skipDeployChecks`).
- 57ddb6d: The live runs feed is the scaffold feature `scaffold.otlpRuns`, off by default. When on, `pikku all` writes `otlp/otlp-runs.gen.ts` into the project: the `pikku:otlp:runs` scope (declared by the file's own `defineScope`), `GET /otlp/runs/snapshot` and the SSE stream `GET /otlp/runs/stream`, both requiring that scope (no session is 401, a session without it is 403) and answering 404 unless the process started the feed. `pikku dev` and `pikku serve` start the feed only for a project that turns the feature on; `@pikku/cli/otlp-runs` exports the holder the generated routes read. `@pikku/core/otlp/runs` ships the listener, `registerOtlpLive`, next to `createRunStitcher`, plus `OTLP_RUNS_SCOPE` and `OTLP_RUNS_TOPIC`. A subscribe function can now only subscribe a topic its own `subscribe.topicPattern` matches, and the `otlp.runs` topic never crosses an event hub relay.
- 2d788a3: Add `RateLimitService`, a fixed-window hit counter shared by every process on the same store, and `InMemoryRateLimitService`, which counts in one process. `hit(key, limit, windowMs)` counts and compares in one step, and a refused hit is not counted. `rateLimitService` joins the optional singleton services.

## 0.12.160

### Patch Changes

- b2fe534: Add `wireContributors({ package, contributors })` to opt a package's deploy contributors in without declaring an addon, put the deploy provider on the contributor platform, and add a `nats` contributor in `@pikku/queue-nats` that replaces the in-memory queue and scheduler in standalone deploys only. It attaches to the stage's own JetStream stream (`pikku_<project>_<stage>`) as a restricted user and needs `NATS_URL`, `NATS_USER`, `NATS_PASSWORD`, `PIKKU_PROJECT` and `PIKKU_STAGE`; it refuses to start without them.
- `@pikku/addon-console` is removed from the repository and will no longer be published. The CLI drops everything that supported it: `scaffold.console` and its generated files, `pikku enable console`, the `PIKKU_CONSOLE_TOKEN` bearer middleware in the generated auth wiring, the console steps of `pikku ci`, the `/console/knowledge` link in `pikku knowledge plan` output, and the `pikku:console` scope from the studio session (it is now `['admin']`). What remains of the console's functions moves to Pikku Studio. See docs/MIGRATION.md.

## 0.12.159

### Patch Changes

- 7d93a3d: An agent run is now a span of its own, with its tool calls and each model call as children. The run carries `pikku.agent.name` and `pikku.agent.run_id`; a model call is a `chat` client span carrying `gen_ai.request.model`, `gen_ai.provider.name`, `gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens`, `gen_ai.response.finish_reasons` and, when the runner read one, `pikku.ai.cost_usd`. Prompts, replies and tool arguments are never recorded. `AgentStepResult` gains an optional `cost`, which `@pikku/ai-vercel` reads from the `x-litellm-response-cost` response header.
- ab60937: Add an optional `AuditService.verify()` for tamper evidence, and surface it as an optional `intact` field on `admin:getAudits`. Absent when the sink does not implement `verify`.
- 04a22b1: `authBearer` accepts an optional `verify(token, services)` hook for opaque, hashed or revocable tokens. A `null` result or a throw answers 401 (fail closed). Existing JWT and static-token modes are unchanged.
- 353bc05: Column constraints in `db/tables.ts` are real. `enum`, `min`, `max`, `minLength` and `maxLength` always reach the generated zod schema, the generated union types and `pikku meta db` / the console schema, and `pattern` reaches zod only. On Postgres and MySQL they also become named inline `CHECK`s on new tables, new columns and existing columns, and the introspectors read checks back on postgres, sqlite and MySQL. Check names are `<table>_<column>_<hash>_<kind>_check`, the hash being of the table and column pair so two tables never collide (MySQL keeps check names schema-wide); a name too long for the engine has its readable front cut and keeps the hash and the ending. The scheme is unreleased, so no deployed names change. MySQL checks are read back as a real MySQL 8.4 stores them (introducers, escapes), a `NOT ENFORCED` check is read as not enforcing, and MariaDB is refused before anything runs against it.

  SQLite gets no generated `CHECK`: it cannot change one without rebuilding the table, so the constraints there are validation only. `pikku db generate` and `pikku db check` print one notice listing each declared constraint with the `CHECK` to add in a hand-written migration, suppressible with `validate.rules["db-sqlite-unenforced-constraints"] = "off"`. A `CHECK` written by hand in a sqlite migration is left alone and still types the column, and the notice leaves out any constraint such a check already enforces.

  Adding, changing or removing a constraint on an existing Postgres or MySQL column is written instead of refused: `ADD`/`DROP CONSTRAINT` on postgres and `ADD CONSTRAINT`/`DROP CHECK` on MySQL 8.0.16+ (older servers, MariaDB and Aurora 2.x are refused up front; Aurora 3.x is accepted), each added check carrying a `-- pikku:check-probe` line that `migrate` runs against the live rows first, through `checkProbeHook` (the MySQL probe is bounded by `max_execution_time`). `migrate` now refuses a pending migration marked `-- pikku:destructive` unless `allowDestructive` is given (`pikku db migrate --allowDestructive`, the standalone bundle's `db migrate --allow-destructive`); `pikku ci` passes it only when its worktree's database is its own (a SQLite file or embedded Postgres inside the worktree) or when `pikku ci --allowDestructive` says so; a worktree that points at a local server does not get it. A generated check the declaration no longer wants is recognised by its name shape (`<...>_<8hex>_<kind>_check`) and dropped even after a hand rename of its table or column, and `db check` reports it as stale; check names are cut by code point to fit the engine. The probe scan also detects `REPLACE`, `CALL`, `COPY ... FROM`, `DO` blocks and `EXPLAIN ANALYZE` of a data change. On bun, `exec` now runs each sqlite statement on its own with a sqlite-specific splitter, because bun:sqlite drops a statement's error whenever anything follows it, which let a failed migration be recorded as applied.

  A declared constraint is enforced at runtime only where a function uses the generated zod (`<Table>InsertZ`, `PatchZ`, `Z`) as its `input`; a Kysely write that skips such a function is guarded only by the DB `CHECK`s on Postgres and MySQL, and on SQLite not at all. Whole-number columns (`integer`, `bigint`, `smallint`, `serial`) are now generated as `z.number().int()`. When a declared `enum` differs from the enum the database holds, the generated union follows the declaration and codegen warns once per column (`PKU488`; on SQLite the advice is to add the `CHECK` by hand, since generate writes none there). A declaration that has both an `enum` and a `pattern`, or a numeric or text `default` its own min/max/length bounds reject, is refused when the file loads; this replaces the database silently winning.

- 17d754e: `pikku db generate` writes a `DROP COLUMN` or `DROP TABLE` for a column or recorded table that left `db/tables.ts`, once a person approves: on a terminal it lists each drop and asks, anywhere else it refuses until `--allowDestructive` is given. Every drop is marked `-- pikku:destructive` and written in its own file after the additions, so `pikku db migrate` stops on it again until it is given `--allowDestructive`. A drop is rehearsed first and never `CASCADE`: one the engine refuses (a column a sqlite `UNIQUE` key holds, a table another table references) is refused with the engine's reason. `renamedFrom: 'old_name'` on a column writes `RENAME COLUMN` and keeps the rows, with no approval; delete it once applied. On Postgres and MySQL a renamed column's generated checks are dropped before the rename and re-added in the next file, because MySQL refuses to rename a column a `CHECK` uses. `renamedFrom` is refused on a column in a key, an index or a reference. A table rename is not supported, and a changed column type or `NOT NULL` on an existing column is still refused. Breaking behaviour is documented in `docs/MIGRATION.md`.
- 1a14a30: `WiringService`, `readAllMeta` and the `AllMeta` types now live in `@pikku/core` (MIT), exported as `@pikku/core/services/wiring-service`, so Studio and the controlplane can share them. `@pikku/addon-console` no longer exports them (the `@pikku/addon-console/services` entry is removed). `@pikku/addon-admin` gains `agentCredentialCheck` under `admin:credentials:read`, reading the agent from running state, and the console's `agentCredentialCheck` is removed. See docs/MIGRATION.md.
- 058b973: `defineKeyPair` declares an asymmetric key pair by name (algorithm, purpose, rotation period, verify grace, scope) from `@pikku/core/keypair`, `#pikku/keypairs` in an app. Both inspector engines record it in `state.keyPairs`; the CLI validates it (allow-list ed25519, x25519, rs256; verify grace of at least one hour and at least the signed lifetime plus cache and skew; rotation at least twice the grace) and writes `pikku-keypairs-meta.gen.json` and a `KeyPairsMap`, so `keys.sign` takes only signing names and `keys.open` only sealing names. `signedFormat: 'domain' | 'jws'` (signing keys only, default `'domain'`, recorded explicitly in meta) is validated and refused on sealing keys; enforcement belongs to the key service. Declarations hold no key material. `SecretService` gains an optional `durable` flag that the typed and scoped wrappers forward. `defineSecret` now accepts `rotationPeriod: 'never'` in both inspectors and its `generate: { size }` option reaches the state, which both inspectors previously dropped.
- 9a54796: The event hub is publish-only and owned by the runtime. `services.eventHub` publishes; `pikkuSubscribeFunc` returns the topic a client may follow; the runtime attaches sockets and streams to the hub it created. See docs/MIGRATION.md. Open SSE streams get a heartbeat, open subscriptions are re-checked by a sweeper, and `PgEventHubRelay` replaces `PgEventHubService`.
- d8d339a: Request hot path. New `trustedFraming` option on `PikkuFetchHTTPRequest` (default off); `PikkuBunServer` sets it. With it, a request body whose `content-length` is strictly digits, within `maxBodySize`, with no `transfer-encoding` is read with the native `arrayBuffer()` (size re-checked after the read; every other body and every other runtime keeps the bounded reader and its 413). `OtlpLogger` does no record work while the sink registry is empty. An HTTP request's trace and span ids are drawn when first read (error `errorId`, scoped logger, span, queued job, audit) instead of on every request. The permission runner reuses one secretless view per singleton services object, and the wire credential service is built on first use.
- f3afcf0: New `@pikku/core/keys` subpath: the reference key service for `defineKeyPair` declarations, with no dependencies and no cryptography of its own. `createLocalKeyService({ crypto, ... })` takes a required `KeyCrypto` provider and signs, verifies, opens sealed values, rotates, promotes, retires and revokes keys over a `KeyStore` ledger, with the private half in custody `secret`, `file`, `wrapped` or `external`. `@pikku/jose/keys` exports `createJoseKeyCrypto()`, the jose-backed provider: Ed25519 and RS256 as compact JWS, X25519 sealing as compact JWE (ECDH-ES with A256GCM, `apv` bound to the recipient SPKI and `kid` in the protected header, both checked on open), RFC 7638 thumbprints. `signer()` returns a handle that fixes kid, alg and version and re-checks the version status on every sign. Names are `signedFormat: "domain"` by default (signed bytes are `domain || 0x00 || data`, exported as `prefixWithDomain`; the stored signature is the signature segment of a compact JWS whose payload is those bytes) or `"jws"` (`signJws` writes `alg` and `kid` from the handle, and a jws handle signs only a `header.payload` input); the wrong form throws `DomainPolicyError`. `sealedKid` reads the key version a sealed value names. Custody `secret` is refused on `LocalSecretService` and on any service that does not declare `durable`. `@pikku/core/keys/file` adds `FileKeyStore` and `FileCustody` (mode 0600; Node only, a server-tier subpath). Nothing in core's other entry points imports it, so an app that does not use it bundles none of it. `@pikku/core/keypair` gains the `KeyService`, `KeyStore` and related interfaces and the `KeyUnavailableError`, `KeyRetiredError`, `KeyCustodyLostError`, `KeyRotatedError` and `DomainPolicyError` errors; `@pikku/core/hmac` gains `importSpkiVerifyKey` and `verifySpkiSignature`; `okpThumbprint` also accepts X25519 keys.

  Core API notes: `KeySigner` has a required `signedFormat` (`signJws` refuses a handle from a domain name). `@pikku/core/services` also exports `spkiToDer`, `base64ToBytes` and `bytesToBase64` (the strict, canonical helpers; now in `utils/base64`). `importSpkiVerifyKey` takes an optional hash and returns extractable public keys, and `verifyPublicKeySignature` now reads SPKI through `spkiToDer`: base64url keys and PEM armour other than `PUBLIC KEY` no longer verify. `verify` with `historical: true` accepts retired keys but never revoked ones (`revoke` records `metadata.revokedAt`).

- 1ff018a: `@pikku/kysely` adds `KyselyKeyStore`, a `KeyStore` (from `@pikku/core/keypair`) on a new `pikku_key` table, and `keySchema`. The schema is gated on `keyService`, so `pikku db generate` writes the table only for an app whose functions destructure `keyService`; `init()` fails with the usual "run `pikku db generate`" message when it is missing. One active and one pending key per name and scope are unique indexes over two nullable slot columns, `rev` is the compare-and-set token for `updateCustody`, and a call can run inside a caller's transaction with `{ tx }`. `KyselySecretService` now reports `durable = true`. `@pikku/core/testing` gains a `keyStore` entry in `defineServiceTests`, a conformance suite run against the memory, file and Kysely stores; `MemoryKeyStore.firstActivate` now refuses a kid that already exists instead of overwriting that row.
- f6a9add: New subpath `@pikku/core/otlp/runs`: `createRunStitcher` turns the span frames an OTLP sink receives (`onSpanStart`, `exportSpans`) into runs, hops, a per-hop database summary (late spans counted in `dropped`), outcomes and health, as JSON events stamped with `seq` and `at`, plus a `snapshot()` whose views carry the seqs of their events. Attributes are default-deny (the exporter's allow-list). Pure: the caller passes the time, one clock for every call. With start frames the first span seen for a trace is the root at once (a foreign parent included); a failed producer under a root that ends ok is carried as `failure` on `run.finished`; late database updates are coalesced per hop.
- 9796787: OTLP and analytics sink registries. Core creates `otlpSinks` and `analyticsSinks` before `createSingletonServices` in `pikku dev`, `pikku serve` and standalone builds; an app registers sinks in plain code with `add(sink, map)`. The tracer is always real (the endpoint only controls the HTTP sink) and spans are skipped while no sink is registered. Removed: the `analyticsService` registration, `AnalyticsSink` with `accepts`, and the exporter-typed tracer, logger and metrics constructors. See docs/MIGRATION.md.
- 83e1d1f: `VIRTUAL_USER_VERIFY_KEY` accepts a single key (unchanged) or a JSON list of `{ kid, publicKey }`, so a stage can hold more than one virtual user statement key. `pikkuVirtualUser({ verifyKey })` and `JoseVirtualUserStatementVerifier` take the same union; a statement naming a `kid` is checked against that key only (unknown `kid` rejected), one without a `kid` is tried against each key. New statements carry a `kid` (the RFC 7638 thumbprint, `okpThumbprint` in `@pikku/core/services`). A malformed verify key now stops the app at start-up rather than failing each sign-in. `signVirtualUserStatement` takes an optional precomputed `kid`; `resolveStatementMint` computes it. `rsaThumbprint` is exported too.

## 0.12.158

### Patch Changes

- 681b92b: `packages/core/api-report.md` is no longer checked in. The `API report` workflow builds it from a pull request's base and merge result and posts the diff as one sticky PR comment, so reviewers still see public-API changes without a 7000-line file to rebase. The pre-commit regeneration, the `api-report.test.ts` staleness test and the `merge=api-report` driver are gone, and `generate-api-report.mts` takes an optional output path.
- 5679af0: Breaking: `db/annotations.ts` is removed. Column annotations (`security`, `form`, `keyId`, `classification`, `kind`, `tsType`, `format`, `description`) are declared only on the columns in `db/tables.ts`; a table the migrations create is declared `declareOnly: true`. `pikku db migrate`, `generate`, `check` and `pikku validate` refuse a project that still has `db/annotations.ts`, pointing at docs/MIGRATION.md. `pikku db annotate`, `.pikku/db/classification-map.gen.d.ts` and `DbClassificationMap` are gone. `db/annotations.gen.json` is still written, now from the declaration alone, and removed when there is no `db/tables.ts`. The PKU910 hint, error messages, docs and skills name the column in `db/tables.ts`.
- 3b07a5b: An optional `date-time` property the caller leaves out is no longer filled in with an Invalid Date. The coercion for text-only transports (query strings, argv, channel opening data) ran `new Date(...)` on every string property with `format: date-time` whether or not a value had arrived, so an omitted property became an Invalid Date (and `null` became 1970) and the validator rejected the whole request. It now converts only a value that is a string. A date-time value that is sent is still converted to a `Date`.
- 4c2f5c4: `pikkuFunc({ telemetry: { spans } })` sets whether a function's invocations record a span: `'on'` (the default: record unless the caller is unsampled), `'off'` (never, nor the calls it makes), `'always'` (record even under an unsampled caller, as a root of the same trace, and record the calls it makes) or `{ sample: p }` (record a call that starts a trace with probability `p`, from 0 to 1; under a caller, follow it). The decision is made once when the call starts and carried in the trace's sampled flag (`traceparent` flags `00`/`01`), so RPC calls, queue jobs, scheduled RPCs and workflows started by the call follow it. Logs, audit entries, analytics and errors are unaffected. `addFunction` refuses an invalid value. Both inspectors write the setting to the function's metadata as `telemetry`.
- cc1735d: Pass `application/x-protobuf` bodies, and any body with a non-identity `content-encoding` such as gzip, through to the function as raw bytes (`{ data: ArrayBuffer }`) instead of failing with a 422 or a JSON parse error. Core still does not decode them; the function does. Gzip-compressed JSON is now received as compressed bytes rather than rejected.
- be8a952: A log record that `OtlpLogger` exports from inside a function's span now carries `pikku.function.id`, `pikku.function.version`, `pikku.wire.type`, `pikku.wire.id` and, when the span has them, `pikku.user.id` and `pikku.org.id`, so a read side can group and filter logs by function and wire like spans. Function spans gain `pikku.function.version` for a versioned function (`name@v2`). Nothing else of the span is copied and `PIKKU_OTLP_LOG_FIELDS` is unchanged.
- e825b1a: A session can carry `impersonated?: { by: string }`, the id of the real user acting as the session's user. better-auth's impersonation sets it from the caller it resolves, after `mapSession`. A function span records `pikku.impersonated` (boolean `true`) and `pikku.impersonator.id` when it opens (and again just before the function body, for a session a middleware sets later), and a log line written inside the span carries them too; a session that is not impersonated has neither. `Span` gains an optional `removeAttribute`; `PikkuSessionService.set` never stores `impersonated`; the OTLP logger drops logged fields named like its context attributes.
- 36d5004: A function span carries `pikku.user.id` and `pikku.org.id` from the moment it opens, when the wire's session already has them, so a reader filtering by tenant sees spans that never reach their end. The end-of-span write still sets them when a middleware establishes the session later.
- 5d1ce7a: `TelemetryStore` gains `functionMetrics`, `wireTypes` and `wireRuns` (required members), an optional `tenant` filter on logs, trace, `metricsSummary`, `functionMetrics` and `wireTypes`, a `functionId` filter on `metricsSummary`, optional `firstSeen` and http fields on `FailureRow`, and a read-side `durationMs` on `LogRecord` taken from the root span of its trace. `trace` takes an optional second argument. `MemoryTelemetryStore` and `conformance()` cover all of it. An implementation of `TelemetryStore` outside this repository must add the three methods; see MIGRATION.md.

## 0.12.157

### Patch Changes

- 5181138: `AgentRunStateService.resolveApproval` takes one claim object, `{ runId, toolCallId, status }` (`ApprovalClaim` from `@pikku/core/services`), and claims only an approval pending on that run. The two-argument form is removed. The stores used to claim by tool call id alone, and `resumeAgentSync` claimed whatever ids its caller sent, so a caller authorized for one run could claim and run another run's approved tool. `resumeAgentSync` now refuses an approval list naming a tool call that is not pending on the run, before claiming any of it. A custom store must add the run to its compare-and-swap; see `docs/MIGRATION.md`.
- 5181138: Agent approvals expire. A run suspended for an approval or a credential stamps `expiresAt` on each `PendingApproval`, from the agent's new `approvalTtlMs` (a finite number above zero; `addAgent` refuses anything else) or `DEFAULT_AGENT_APPROVAL_TTL_MS`, 10 minutes. `resumeAgent`, `resumeAgentSync` and `approveAgent` refuse an expired approval with a `GoneError` (410) before claiming it or calling the tool or the model, and fail the run with `errorMessage: 'approval expired'`; a delegating parent run fails with its sub-agent. Every store also refuses an expired approval in `resolveApproval`. An approval with no expiry, including any saved before this release, is refused.

  `@pikku/kysely`: `agentToolCall` gains a nullable `approvalExpiresAt bigint` column; run `pikku db generate` then `pikku db migrate`. `KyselyAgentRunStateService` now reads its JSON columns through a serializing plugin (SQLite, D1), compares its claim as text so the compare-and-swap matches there, and creates run ids that fit the `varchar(36)` column on Postgres.

- 71ba80d: The generated metadata now says how things are reached. Each CLI program lists its `entrypoints` from `cli.entrypoints` in pikku.config: `{ type: 'local' }` for a CLI that runs the app in-process, `{ type: 'channel', channel, route }` for one that talks to a running app, with the same default name (`<program>-cli`) and route (`<globalHTTPPrefix>/cli/<program>`) the generated channel registers. A webhook source with `verify`, written out or as a shorthand `verify,`, records it as `verify: { kind, header?, algorithm? }` (`hmac`, `token`, `publicKey` or `function`; header and algorithm only when written as string literals) beside the `credential` that holds its secret. A shorthand `verify,` now also declares that secret credential, which it previously skipped. Behaviour change for apps that set `globalHTTPPrefix`: a channel CLI client generated without a configured `route` now connects to `<globalHTTPPrefix>/cli/<program>`, the route its channel is registered on. It previously left the prefix out and connected to the wrong URL. Apps without `globalHTTPPrefix`, or with an explicit `route`, are unaffected.
- 8d0c2d4: New `@pikku/core/db` entry point with the plain table declaration vocabulary (`defineTables`, `TablesDeclaration`, `ColumnDeclaration`, `OnDelete`, and `ColumnAnnotation` / `TableAnnotations`, which move here: `@pikku/kysely` no longer exports them, see docs/MIGRATION.md). `@pikku/kysely` gains `compileTables(decl)`, which compiles a declaration into schema statements for sqlite, postgres and MySQL, and `tableRequirements(decl)`. `SchemaContext.references` and `foreignKeys` take an `onDelete` (`cascade`, `setNull`, `restrict`, `noAction`), defaulting to `restrict` instead of always cascading; the framework's own schemas pass `cascade` explicitly, so the SQL they compile is unchanged. Nothing reads the new declaration yet: `db/tables.ts` still takes `defineTables` from `@pikku/kysely`.
- b8f3da8: `safeFetch` no longer lets an `allowedHosts` match skip its private-address and DNS checks: they run on every hop unless the host matches the new `privateHosts` option, so an allowlisted name resolving to `10.0.0.1` or `169.254.169.254` is refused. `allowedHosts` and secret `allowedHosts` share a new matcher (`hostMatches`, `validateHostPattern` in `@pikku/core/safe-fetch`) with `host:port` and a single leading `*.` wildcard (at least two labels, never over an IP). New `safeFetch` options `fetch` (injected transport), `allowHttp` (which hosts may use plain `http:`) and `caller` (named in refusals). Refusals throw `NetworkHostNotAllowedError` (`host`, `reason`: `not-declared` | `private-address` | `scheme` | `redirect`), whose message names hosts only. `config.webhook.privateHosts` lets webhook delivery reach an internal receiver.

  Breaking: a private host listed only in `allowedHosts` (webhook config, `voiceInput` `allowedAudioHosts`, `safeDownload`) is now refused; invalid `allowedHosts` entries throw. See docs/MIGRATION.md.

- b829a15: `definePlugin` takes optional `widgets`, `things` and `arrangedScreens`: an addon's own widgets, cards it can open beside a screen, and screens Studio lays out from widgets fed by a `source` function. A `source` or action `run` names a function of the addon or a project RPC (`'console:listAgents'`). Sources return data only (`variant`, `values`); the words are message keys declared per variant in `copy`. Actions take `label`, `confirm` and `destructive` (which requires `confirm`); arranged screens take `redirect` and `poll`. `pikku all` writes `#pikku/addon/screens` for an addon: `definePlugin` typed against its functions and `messages/en.json` keys, so a wrong `source`, `from`, variant or key fails tsc; core widgets are typed through `WidgetRegistry`, an empty interface Studio fills by augmentation. The inspectors read the new fields statically (PKU345, PKU357, PKU358 cover them), the screens meta and the host's installed addons carry them, and `ui: true` accepts an addon declaring only these. Copy entries nest (numeric names place list items), a value naming a variant is worded by its `$`, and a head's or slot's `figures` are worded by `{ label, note?, value? }`; an action's `run` may be `go:/<path>`. The inspectors follow same-file top-level `const`s and their spreads (not calls or imports), and PKU358 checks nested, `$` and figure keys. The host's `installedAddons` carries widgets, things, arranged screens and their actions as records keyed by id. Nothing existing changes; see docs/MIGRATION.md.
- 166e343: The 17 framework schemas in `@pikku/kysely` are now plain table declarations compiled by `compileTables`, and their SQL is unchanged on sqlite, postgres and MySQL. `PikkuSchema` carries `tables` (plus `extraStatements` for DDL a declaration cannot express) instead of `statements`, and its `requires` are inferred from the declaration. In `@pikku/core/db`, a table's `primaryKey` and `unique` entries can name the constraint (`{ name, columns }`), and a string default on any text-like column compiles as an expression on MySQL.
- 8006227: `OtlpLogger` now stamps each log record with the time it was logged. Previously the timestamp was filled in when the batch was encoded, so every record in one export carried the export time.
- 5ea64ad: `db/tables.ts` is now the plain declaration: `defineTables({ table: { columns } })` from `@pikku/core/db`, with annotations on the columns. The old `{ statements, requires, annotations }` shape is refused with a pointer to `docs/MIGRATION.md`, and `defineTables`, `requiredType`, `AppTables`, `SchemaStatementFactory` and `ForeignKeyTarget` are removed from `@pikku/kysely`. A table marked `declareOnly: true` is typed and annotated from the declaration without any SQL generated for it, and its columns are checked against the table the migrations create. `pikku meta db` lists those tables separately.
- fa3cad1: `Tracer` gains an optional `currentContext()`: the context of the span whose work is running, so a service built at startup (no wire in hand) can parent a client span on it. `OtlpTracer` already had it; `RecordingTracer` now takes an optional `contextStorage` and implements `runInSpan` and `currentContext` the same way. A tracer that wraps another one must forward it. The OTLP attribute allow-list adds `server.address` (string, hostname only), `server.port` (int), `pikku.network.rule` (string) and `pikku.network.blocked` (bool); `url.full`, `url.path` and `url.query` stay dropped.

## 0.12.156

### Patch Changes

- 60f3aa7: Record the calls a function makes across a boundary as spans. A queue `add` is a `producer` span `queue.publish <queue>`, `scheduleRPC` is `scheduler.schedule` and a webhook `send` is `webhook.send`, each with `messaging.system` and `messaging.destination.name`; the job carries the producer span's `traceparent`, so the consumer is its child. A call through the `DeploymentService` is a `client` span `rpc.call <name>` with `rpc.service`. A workflow step's span is a `consumer` with `pikku.workflow.run_id` and `pikku.workflow.step`. Nothing is recorded without a tracer or on an unsampled trace, and no payload, argument or URL is ever an attribute.
- 70ee10a: Kysely query spans. `@pikku/kysely` exports `traceDriver` / `traceDialect`, which wrap a driver so each statement is a `db.<operation>` client span, a child of the trace `currentTrace()` returns. A span carries `db.system`, `db.operation.name` and the first table (`db.collection.name`); `db.query.text` only with `recordSqlText` (placeholders, string literals masked, 1024 characters at most). Parameters are never read and a database error's message is dropped, only its class is recorded. With no current trace, no span is recorded. The sqlite, bun-sqlite, node-sqlite factories and `PikkuKysely` take `tracer`, `currentTrace` and `recordSqlText`.

  `@pikku/core`: `Tracer` gains an optional `runInSpan(span, fn)`; the function runner calls it around the middleware chain and the function when present, so a tracer that keeps the current span in an `AsyncLocalStorage` can answer `currentTrace`. A tracer whose `runInSpan` throws is disabled and the function still runs once.

  `collectTableNames` moved to `table-names.ts`, is exported, and no longer walks into parameter values.

- 42f4280: Add the `@pikku/core/otlp` subpath: a dependency-free OTLP/HTTP protobuf exporter (`OtlpHttpExporter`), an `OtlpTracer`, an `OtlpLogger`, process metrics, and `createRuntimeTelemetry(env, options)`, which reads `PIKKU_OTLP_*` and refuses a non-loopback endpoint unless `PIKKU_OTLP_ALLOW_REMOTE=1`. Add protobuf decoders (`decodeTraces`, `decodeLogs`, `decodeMetrics`) to `@pikku/core/testing`.
- cedc84c: The OTLP runtime telemetry exposes `currentTrace()` and `asContextStorage()`, so the runtime can hand the active trace to the database layer.

  `OtlpLogger` exports the message only: object fields become log attributes only with `PIKKU_OTLP_LOG_FIELDS=1`, with sensitive field names redacted, and message text and exported strings are scrubbed of URL credentials, bearer tokens and `token=` style pairs. `PIKKU_TELEMETRY` also accepts `false` and `off`, and an endpoint with a query string, fragment or trailing `?` or `#` is refused.

- 996d0af: Add the `TelemetryStore` interface and row types to `@pikku/core/telemetry-store` (types only), and `MemoryTelemetryStore` plus the `conformance(store, { ingest })` suite to `@pikku/core/telemetry-store/testing`. The testing subpath imports `node:test`, so it is declared server-tier in the cloud-support data. No new dependency.
- de7d8cf: Adds a `Tracer` service and one span per function invocation; removes the `telemetryOuter` and `telemetryInner` middleware.

  `singletonServices.tracer` (optional, `Tracer` from `@pikku/core/trace`) receives a span for every invocation, opened by the function runner from the ids already on `wire.trace` and ended in the runner's `finally` with the outcome. Attributes are a fixed allow-list of framework facts; errors are redacted to class and message with no stack; a tracer that throws is disabled for the process and never changes the function's result or error. With no tracer nothing is recorded (`NOOP_TRACER`). `@pikku/core/testing` gains `RecordingTracer`.

  `telemetryOuter` and `telemetryInner` (and the `__pikku_telemetry` log lines they wrote) are removed from `@pikku/core/middleware`; see `docs/MIGRATION.md`.

## 0.12.155

### Patch Changes

- bcdb663: Fix SSE channels never receiving published events.

  `onChannelOpened`/`onChannelClosed` were called but not declared on `EventHubService`, so two signatures diverged: `onChannelOpened(channelHandler)` in core, `onChannelOpened(channelId, socket)` in the Bun and uWS hubs. An SSE stream on those runtimes registered under the wrong key and stayed open and silent. Both are now on the interface; Bun and uWS take the raw socket through `registerSocket(channelId, ws)` instead.

  `server.publish` (Bun) and `socket.publish` (uWS) only reach WebSockets, so both hubs now also keep a `LocalEventHubService` for non-socket channels and publish to both. `PgEventHubService` routed its lifecycle to the built-in hub while everything else went to the injected one; it now uses `delivery` throughout.

  Lambda and Cloudflare cannot hold a stream the publisher can reach, so a hub-subscribed SSE route belongs on a server target. Their hubs accept the channel and log a warning that published events will not reach it; the stream still works as a plain one the function writes to. Core warns when an SSE route has no hub configured.

  Adds `defineEventHubServiceTests` to `@pikku/core/testing`, a conformance suite covering delivery to a channel that is not the runtime's native socket, with `deliversToHandlers: false` for hubs that cannot.

  An SSE stream whose hub refuses the channel is now closed rather than left
  open: `onChannelOpened` runs before `close` is wrapped, so a rejection used to
  leave the client holding a stream no hub would ever publish to.

- 7ff1d77: Delete everything deprecated, with no shims: the `@pikku/ai-voice` and `@pikku/openapi-to-zod-schema` packages (use `@pikku/core/agent` and `@pikku/openapi-parser`), the `pikkuStudio` alias (use `definePlugin`), the `PikkuTaskScheduler` alias (use `InMemorySchedulerService`), the `pikku semver` command (use `pikku release diff` / `pikku release snapshot`), the unprefixed local-content read fallback (files must live under `private/` or `public/`; `resolveContentRequestTarget` drops its `mode` argument), the legacy `security: 'encrypted'` column annotation (use `security: 'secret'` with `form: 'wrapped'`), and the validator checks for the removed `ban()`/`virtualUser()` aliases and the dead Next.js client.
- 70e4eee: Add an opt-in strict oxlint preset and `mapConcurrent`. `pikku enable oxlint --strict` merges the preset (built-in oxlint rules: `typescript/no-floating-promises`, `await-thenable`, `only-throw-error`, `eqeqeq`, `import/no-cycle` and others at `error`; `no-await-in-loop`, `no-console`, `no-explicit-any` and others at `warn`) and sets `lint.strict` in `pikku.config.json`; while it is true `pikku validate` reports `oxlint-strict` when the config lacks it. It adds overrides that turn `no-await-in-loop` off in `**/*.workflow.ts` and `typescript/no-floating-promises` off in `*.assert.ts`, `*.verify.ts`, `*.test.*` and `*.spec.*`. `@pikku/core/utils` exports `mapConcurrent(items, fn, { concurrency, signal? })` (in input order, fails fast, abortable); do not use it inside a `pikkuWorkflowFunc` body. Nothing changes unless `lint.strict` is set. See `docs/MIGRATION.md`.
- 9bdfec9: A virtual user can declare `backend`, the backend it signs into. `pikku scenario run` builds one HTTP virtual-user set per backend, each against that backend's url in the run environment.

## 0.12.154

### Patch Changes

- be90d6c: `pikku doc content` prints one whole upload from a compiled app, and a new `pikku-content` skill holds the rules around it. `content.getUploadURL` now returns `fileKey`, relative to the bucket, instead of `assetKey`. `uploadFile` on the fetch client takes and returns `fileKey`, resolves a relative `uploadUrl` against the server URL and uses the configured `fetch`. See `docs/MIGRATION.md`.
- 2e4e7ab: A function requiring a live scope now runs its permissions, body and nested calls on the freshly resolved scopes, not only its scope check. better-auth reads the session secret only when the scopes cache is used, and skips the cache cookie when a snapshot would not fit in one.
- 54173f6: `pikkuPermission` now refuses a call with no session without running the check, like `pikkuAuth`, so `session` is always defined inside a check. `skipWithoutSession: true` on either makes the check pass with no session instead, and the function decides what that caller may see. A check without it on a sessionless function, directly or as a global permission, is now the error PKU587. `pikku doc PKU587` explains it. See docs/MIGRATION.md.
- 1be4b68: A workflow or agent with `auth` unset now requires a session, like any function, and only an explicit `auth: false` is anonymous. The generated routes take an optional session and leave the decision to the declaration: they reach only `expose: true` names, through `rpc.exposedAgent` and `rpc.exposedWorkflow`, which hold the `expose` gate the way `rpc.exposed` does, so generated code holds no access logic, and a start records who started the run; the workflow judges its own auth, scopes, permissions and input when it runs, so a refused start leaves a failed run. Status, streams and approve look the workflow up by name, confirm the run belongs to it and check its owner. A run with an owner is only for that owner. A run stores only its owner's user id and loads the session from `sessionStore` every time it executes, running the full checks each time, so a permission revoked mid-run stops it; a run with an owner and no `sessionStore` stops with an error. Schedules and triggers with no user need `auth: false`; see `docs/MIGRATION.md`.

## 0.12.153

### Patch Changes

- daca7c7: `pikku doc ContentService` now prints the service's methods, its real name on `services` (`content`), and the whole upload, save, read and agent attachment loop from `templates/online-shop`. Every interface read straight off a package had been printing no keys at all, which `collectSurface`'s new `ownMembers` option fixes for `email`, `eventhub`, `webhook` and the rest too.

  `pikku dev` and `pikku serve` now honour the `content` block in `pikku.config.json`. It was never read, so `sizeLimit: '10mb'` in the starter and the online shop did nothing and uploads over 1mb were refused. A key set in `createConfig` still wins.

  The content docs no longer claim bucket policies that nothing enforces. The `file-upload` example now passes `visibility` on the read, which closes a hole where a caller could claim `public` to skip the owner check and receive a signed URL to another user's private file.

- 0e75982: Document how analytics and feature flags are wired, for `pikku doc`, and stop pointing at a `pikku flags prune` command that does not exist.
- 2a90c35: `pikku doc` answers error codes (`pikku doc PKU641`), and documents answering and listing workflow approvals and how `workflow.do` is typed. `#pikku/workflow` re-exports `WorkflowService` and `WorkflowRunService`.
- 2121973: `pikku doc` now answers more from one call. `TypedWorkflow.do` and the `func`, `input`, `output` and `permissions` keys of function factories are listed, because the surface keeps documented keys of generated files. `WorkflowApprovalOptions`, `ApprovalOutcome`, `WorkflowStepOptions`, `ListInput`, `ListOutput`, `Filter` and `defineVirtualUsers` are reachable from their barrels. New doors cover `@pikku/react` and core exports with no barrel: `PikkuWire`, `telemetryOuter`/`telemetryInner`, `definePlugin`, outgoing webhooks, `EmailService` and `EventHubService`. Corrected the `wireAddon` `tags` doc, which is added to function tags at runtime, and the online-shop `limit` cap.
- 942c8ba: Scopes can be declared `live` on any node of a `defineScope` tree (inherited by descendants, `live: false` opts a child out). The compiler flags every function that requires a live scope (a wildcard counts as its node) with `liveScopes` in its generated meta, and the runner re-reads that session's scopes from the `ScopeService` before checking them. The better-auth session middlewares take `scopesTtlSeconds` (default 0, unchanged: read on every request); above 0 a resolved scope snapshot is kept in a signed `pikku_scopes` cookie and trusted until it ages out. Scopes set by `mapSession`/`mapKey` are never replaced.
- fa8c796: `pikku doc` now shows `hasScopes`, `pikkuAddonConfig`, `refHTTP`, `refChannel`, `refCLI` and `wireRemoteAddon` being used: each carries an `@example snippet:` pointing at a region in `templates/online-shop`. No callable in the shipped surface is left without an example.

## 0.12.152

### Patch Changes

- a679e5d: `pikku verify` is merged into `pikku validate`, which now runs the type-check and correctness checks, skips codegen unless `--codegen` is passed, and exits non-zero on any error. The `pikku verify` command is gone; `runVerify`, `VerifyService` and the recorded results stay. See MIGRATION.md.
- 307fb8d: `InMemoryWorkflowService` accepts a `mirror` option, so a caller can observe runs and steps as they happen.

## 0.12.151

### Patch Changes

- 5d48c4a: A screen can also set `defaultChat: false` to hide Studio's general Chat tab beside its agent tab (with no `agent`, the screen has no chat). It defaults to `true`, must be a boolean literal (PKU345 otherwise), and is recorded only when declared.

  The agent and its skills ship in the addon's package: `pikku new addon <name> --ui` now puts `agents` and `skills` in `package.json` `files`, and writes the `studio` block Studio links an addon by, `"studio": { "addon": "<name>", "ui": "./src", "messages": "./messages/{locale}.json" }`. `pikku all` fails with PKU366 when a `files` list leaves out `agents/` while a screen names a valid agent the addon ships (one that is already PKU365 gets that error alone), or leaves out `skills/` while the addon has a `skills/<name>/SKILL.md`. A package with no `files` field is not checked.

- c8a477d: The CLI wires `@pikkustudio/addon-cloud-api` as `cloudApi` and maps it to the `pikku cloud` addon, so `pikku all` syncs the cloud API contract and pins it in `pikku-addons.lock`. `@pikku/addon-console` calls the cloud API as `cloud:<name>` and drops the wish deck: the `listStudioWishes` and `reactToStudioWish` functions, the `pikku:console:wishes` scopes, and the wish and model access parts of the studio host are removed (breaking, documented here per the patch-only rule). The `pikku cloud` addon is now mounted as `cloudCli` (the `pikku cloud` command is unchanged) because its dependency key `cloud` equalled its mount, and an addon's own namespace wins over `uses`, so `cloud:<fn>` could never reach `cloudApi`. `wireAddon` now throws when an addon's `uses` maps its own name to another addon.
- 539c25d: Trace every wire

  Channels, agent tools and tool workflows, MCP, CLI, triggers, webhook sources, gateways and Cloudflare `runRpc` now carry `traceparent`. A wire with no trace becomes the root of one, and `scheduleRPC` and `webhookService.send` called from a function are stamped with its trace.

  Channel RPC frames take `traceparent` instead of `traceId`, and a responder ignores it unless `trustInboundTraceparent` is set. See `docs/MIGRATION.md`.

- 593a855: Keep the trace when something fails

  A local RPC now runs as a span of its own under its caller. Errors logged by MCP, channels, triggers, agent tools, remote addon calls and inline workflows now carry the trace, and MCP errors and channel error frames return `errorId`, as HTTP does. A job whose data looks like the trace envelope now reaches its worker unchanged.

- 63648ee: `startWorkflow` calls `onRunCreated` for a graph workflow too, before its first node runs. Only DSL workflows reported their run id.
- 1b265fa: `InMemoryQueueService` no longer retries a job its worker discarded, matching BullMQ, pg-boss and NATS. The job ends as completed rather than failed.
- db5f42f: Cancelling an inline workflow run now holds. The run used to keep going and write `completed` over `cancelled`; it now rereads its status, stops before its next step or retry, leaves a status `cancelRun` set in place, and finishes any compensation that was waiting on the step it was in.
- d5cc4f1: An inline graph node now honours its `retries` and `retryDelay`, as it does on the queue: `retries: 2` gives three attempts. A node that declares no retries still runs once inline.
- bf979a0: An inline workflow step now gets `retries + 1` attempts, as a queued step does: `retries: 1` retries once, where it used to run once and stop. This covers inline runs, compensation steps run inline, and a function step (`workflow.do('Name', fn, options)`) in a queued run. `retries: 0` still means one attempt, and no default changes, so a step that declares no retries gets one more attempt than before. See `docs/MIGRATION.md`.
- a275026: A job signed by `SignedQueueService` now runs as its user on every queue adapter, where BullMQ, pg-boss and SQS dropped the claim and the Azure and Cloudflare consumers ignored it. Graph child runs and Cloudflare step workers keep the run's user. An unsigned or forged claim is still dropped.

  `SQSQueueService` from `@pikku/lambda` now sends the job's data as the body, so workers stop receiving the wrapper object. Generated remote job schemas keep `traceparent`, which they were stripping, and `pikkuUserId`. `defineQueueIdentityTransportTests` in `@pikku/core/testing` holds an adapter to all of this.

  Breaking: see `docs/MIGRATION.md`.

- 8bad71e: Keep one trace through jobs, scheduled tasks and workflow runs

  A function's `queueService.add` stamps the caller's `traceparent` on the job, and a workflow run stores its trace on `run.wire.traceparent`, so every step, retry, sleep, resume, child workflow and recovery stays on it. Every queue adapter carries `traceparent`, and queue and scheduler wires always have `wire.trace`.

  The `q-<id>` and `cron-<id>` trace ids are gone. `runQueueJob` no longer takes `traceId`, and remote job bodies take `traceparent`. Breaking: see docs/MIGRATION.md.

- 4cf8e97: Add `defineQueueTraceConformance` to `@pikku/core/testing`: runs a queue adapter's failures, retries, delays and mixed job formats through a real broker and checks each keeps its trace.
- 63e12c4: `wireRemoteAddon` no longer accepts `uses`. A remote server never calls another addon, so the field had no consumer; screens and contributors for a remote name come from `local`.
- bec7301: `wireRemoteAddon` accepts `uses` (same meaning as `wireAddon`'s, so a remote addon may reach the addons it maps) and `local: { package, ui?, contributors? }`, naming an installed package whose screens and contributors are mounted under the same name as the remote contract. `pikku all` reads them from the local package, and the screens command imports from it.
- 7ce879d: `requireOrigin` now treats a loopback `Host` (`localhost`, `127.0.0.1`, `[::1]`) with no `X-Forwarded-Proto` as `http`, so same-origin requests to a plain-http dev server are no longer rejected with a 403; every other host still defaults to `https`. `@pikku/core/middleware` also exports `hostOriginOf` and `allowedOriginsFromVariables` (reads `CORS_ORIGINS`, else `FRONTEND_URL`, through the `variables` service).
- a3a67f3: A serverless channel is now one trace: `ChannelStore` keeps the connection's `traceparent`, and every frame and the disconnect continue it. The Kysely `channels` table gains a `traceparent` column.

  Breaking: see `docs/MIGRATION.md`.

- 54c11c3: Crash recovery now warns on the run's trace when it reruns a step, with the run id, step name, attempt and `invocationId`, and when a step fails with `WorkflowStepLeaseExpiredError` for running out of attempts that way, including at `retries: 0`. An ordinary retry after a thrown error logs neither. A store that overrides `claimStepForExecution` calls `logStepRerun` and `logStepAttemptsExhausted` itself.
- ceedd4b: Trace with W3C `traceparent`, and remove `x-request-id`

  `wire.traceId` on an HTTP request is now 32 lowercase hex and `wire.trace` adds its span id, parent span and sampled flag. Mesh and remote addon calls send `traceparent`; `x-request-id` is no longer read or sent, `CF-Ray` no longer sets the trace, and `generateRequestId` is gone.

  Public HTTP ignores an inbound `traceparent` unless `trustInboundTraceparent` is set. `pikkuMeshAuthMiddleware` continues a caller's trace once its token has verified. Breaking: see docs/MIGRATION.md.

- 4263e9d: Workflows survive a restart

  `pikku dev` and `pikku serve` now recover runs after a crash or deploy. Sleeps are re-armed from when they were scheduled, in-flight steps retry as a counted attempt with the same `invocationId`, and a sweep skips any run another live instance holds the lease on. Other hosts call `workflowService.recoverWorkflows()` from a scheduled task, and `workflow.recovery: false` turns it off. See `docs/MIGRATION.md`.

## 0.12.150

### Patch Changes

- 3d06dfa: An addon's Studio screen can name an `agent` in `definePlugin`: the agent that answers in Studio's chat panel, in a second tab beside the general chat, while that screen is open. It resolves to `agents/<name>.md` in the addon package, which holds the agent's instructions and names the skills it follows (plain `skills/<name>/SKILL.md` folders, found by convention). `agent: 'studio:<name>'` instead picks an agent Studio ships; `pikku all` only checks the format, looks up no file and records no title or description. The file starts with frontmatter whose `title` and `description` are message keys in the addon's `messages/en.json`. `pikku all` reads `agent` as a string literal and records it, with `agentTitle` and `agentDescription`, on the screen in the generated addon metadata. It fails with PKU365 when the value is neither a name `/^[a-z][a-z0-9-]*$/` nor `studio:<name>`, or a name, the file is missing or empty, or the frontmatter lacks a `title` or `description`; a key missing from `messages/en.json` is PKU358, as for screen titles.

## 0.12.149

### Patch Changes

- 6108fac: Approving or resuming a suspended agent run now uses the caller's `AI_API_KEY` credential, the same as starting one. With no credential, or a runner without `withApiKey`, nothing changes.

## 0.12.148

### Patch Changes

- 3562771: An addon no longer loses `auth` for the life of the process when a job reaches it while the app's services factory is still running. An app factory that publishes its services and starts queue consumers before returning let a job build the addon's services from a parent the generated `pikkuServices` wrapper had not yet given `auth`, and the addon services cache kept that copy, so every later `services.auth()` in the addon threw `auth is not a function`. When the parent has no `auth` and an auth factory is registered, the addon now gets an `auth` that resolves the app's own `auth` when it is called.
- edd7abf: Platform-service contributors are plain objects an addon registers with `defineContributors` (new `@pikku/core/contributors`) and a project opts in to by name with `wireAddon({ contributors })`. `dev.contributors`, `deploy.contributors`, addon `pikku.contributors`, the string-emitting `PlatformServiceContributor` API and its helpers, the adapter `contributors` option and the `devPlatformServicesFile` config output are removed, and a leftover one is a hard error: the CLI refuses the config keys by name and the inspector reports an addon `package.json` with `pikku.contributors` as PKU364 (see `docs/MIGRATION.md`). Contributors can declare `onServerStart` / `onServerStop`, run around the app's server lifecycle in `pikku dev`, `pikku serve`, the generic server entry, standalone and the Cloudflare container entry (which now runs the app's own `serverLifecycle`); on a Worker `onServerStart` is a build error. `ProviderAdapter.contributorSupport` gains a required `runsServerLifecycle`. `@pikku/core` is a new peer dependency of the deploy packages and `@pikku/kysely` of `@pikku/deploy-cloudflare`. The names in `wireAddon({ contributors })` are typed from the addon's published contributors meta, so a name the addon does not register fails `tsc` and completes in the editor. A project gets a generated `#pikku/contributor` (`defineContributors` and `Contributor` typed against its own singleton services, type-only apart from core's helper); addons keep using `@pikku/core/contributors`.
- 8a4233a: Breaking: `pikkuStudio` is now `definePlugin`. An addon declares the screens and nav it brings to Studio with `definePlugin({ title, screens })` from `@pikku/core/addon`. The manifest shape is unchanged; rename the import and the call. `pikku new addon-ui` scaffolds the new name.

## 0.12.147

### Patch Changes

- 8f850a5: An addon workflow can now start another of the addon's workflows from a step. A step naming the child by bare name (`workflow.do('Wait', 'waitForBuildHost', data)`) or as `namespace:name` used to be checked against the app's workflow meta only. An addon keeps its workflow meta under its own package, so the child ran as a plain RPC with no `workflow` on its wire, and its first `workflow.do` threw `undefined is not an object (evaluating 'workflow.do')`. Every place a step decides between a child run and an RPC (inline steps, the queued step worker, step routing, compensation and graph sub-workflow nodes) now resolves the name through the addons registry, as `startWorkflow` already did.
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

## 0.12.146

### Patch Changes

- c416188: `wireRemoteAddon({ package: '@scope/name@^1.4.0' })` pins a remote addon by version range instead of a devDependency. The first step of `pikku all` resolves the range against the addon registry (`registry` in `pikku.config.json`, default `https://registry.pikkustudio.app`), verifies the SDK's sha512, extracts it to `.pikku/remote/<name>@<version>` and records it in the committed `pikku-addons.lock`. Codegen imports the remote addon's RPC, workflow and agent maps from the SDK, PKU338 checks the SDK against the lock, and `pikku update` reports versioned addons with the exact hand edit (file:line, old and new literal); it never rewrites source, and `--update` only touches package.json. New codes: PKU350 (package not a literal), PKU351 (SDK built for another @pikku/core), PKU352 (integrity mismatch), PKU353 (invalid package spec).
- c2314ca: Separate the mesh from remote addons, make addon `expose` opt-in, and stop passing remote addon errors through.

  **Breaking — the mesh is renamed.** `PIKKU_REMOTE_SECRET` → `PIKKU_MESH_SECRET`, `POST /remote/rpc/:rpcName` → `POST /mesh/rpc/:rpcName`, `rpc.remote()` → `rpc.mesh()`, `pikkuRemoteAuthMiddleware` → `pikkuMeshAuthMiddleware`, `@pikku/core/remote` (`buildRemoteHeaders`) → `@pikku/core/mesh` (`buildMeshHeaders`), `pikku enable remote-rpc` / `scaffold.remoteRpc` → `pikku enable mesh-rpc` / `scaffold.meshRpc`, and the queue `pikku-remote-internal-rpc` → `pikku-mesh-rpc`. Mesh tokens now use audience `pikku-mesh` and HKDF info `pikku:mesh-session`, so every unit of a split deploy must be released together. `remote: true` on a function is unchanged.

  **Breaking — `wireAddon({ expose })` is opt-in.** Installing an addon no longer puts its `expose: true` functions on `POST /rpc`. `expose: true` on the wiring opens them, a list opens the named ones, and a list can no longer open a function the addon did not declare `expose: true` (PKU343). The "exposed function has no gate" warning moves from the addon's own build to the app that opts in. OpenAPI-generated addons now declare every operation `expose: true`, so their install-time lists keep working.

  **Breaking — `wireRemoteAddon` uses the host's public RPC route.** Calls go to `{serverUrl}/rpc/<fn>` with `{ rpcName, data }` and `x-pikku-remote-contract: 1`; a host answers such a call only for functions that are `expose: true` and `remote: true`. `wireRemoteAddon` gains `expose` (forwarded from `rpc.exposed`, after the caller's `addonMayReach` check), `timeoutMs` (default 30s) and a `headers` hook. `RemoteAddonRequestError` is removed: a registered `PikkuError` named by a 4xx is rebuilt with its status and message, any other 4xx becomes the standard error for its status without the body, and a 5xx, network failure or unreadable body becomes `RemoteAddonFailedError` (502) and is logged on the consumer. A timeout is `RemoteAddonTimeoutError` (504).

- bf1b54c: A `wireRemoteAddon` `auth.resolve` may return `null` to send a call without a credential, for a host whose surface is public. An empty or undefined token still fails closed.
- 6fe33e9: Remote addon calls now carry a function version. `pikku versions check` covers `remote: true` functions. The addon SDK records each contract function's `versions` and `latestVersion` and types `fn` and every `fn@vN` in the remote map. A consumer sends an explicit `ns:fn@vN` as it is and a bare `ns:fn` to the newest version in its SDK. On the host, `rpc.exposed` answers a version it no longer serves with a 404 `RPCNotFoundError` instead of falling back to the latest. `RPCNotFoundError` takes an optional message.

## 0.12.145

### Patch Changes

- 679068f: `pikku cloud login` registers a git credential helper for the cloud git host, so `git push` to a project's repo there authenticates with your login. `pikku cloud logout` forgets the token and removes the helper. CLI commands can set `hidden: true` to stay out of `--help`.

## 0.12.144

### Patch Changes

- 3a9c9d8: `agentApprove(agentName)` now only approves runs of the agent it was built for. It used to ignore its argument, so a route such as `wireHTTP({ route: '/agents/ops/approve', func: agentApprove('opsAgent') })` accepted approvals for any agent run the caller owned. A run that belongs to a different agent is now refused with a `ForbiddenError` (403): `Run <runId> belongs to agent '<actual>', not '<expected>'`. The ownership check still runs first.

  The same mismatch in `rpc.agent.approve(runId, approvals, expectedAgentName)` and `approveAgent(...)` now throws `ForbiddenError` (403). It used to throw a plain `Error`, which reached HTTP clients as a 500.

- dc952a8: An agent's structured output is now validated (#1823).

  **Breaking:** a `pikkuAgent` with an `output` schema fails its run with the new `AgentOutputValidationError` (502; `issues` lists what did not match) when the model's object does not match, instead of returning the malformed object. This applies to `rpc.agent.run`, `rpc.agent.approve` and sub-agent calls, and uses the app's `SchemaService`, like function input validation. The run is marked `failed` and `onError` agent middleware runs, as for any other agent failure; nothing is retried. A `null` the model sends for an optional field — which `@pikku/ai-vercel` invites by making optional properties nullable for OpenAI strict mode — is now dropped, so the field comes back absent rather than `null`.

  A streamed run (`streamAgent`) is not validated: its answer reaches the client as it is generated, before there is a complete object to check. A direct `agentRunner.run` call has no agent, so no declared `output`, and is not validated either.

- 7e44a0c: `AWSSecrets.hasSecret` returns `false` only when Secrets Manager reports `ResourceNotFoundException` (or the secret holds no string value). Any other failure, such as throttling, expired credentials or a network error, is now thrown. Before this, an outage looked like "secret not configured", so `@pikku/core`'s remote calls went out without authentication instead of failing closed.

  `AWSSecrets.getSecrets` follows the same rule: it leaves out keys that don't exist and throws on a backend failure. Before this, every key that failed was silently dropped.

  The `SecretService.hasSecret` contract in `@pikku/core` now says what it always has to for callers that fail closed: it resolves `false` for a key that is absent or not allowed, and throws on a backend failure. It used to say it "must not throw". The other backends (Kysely, MongoDB, Redis, Vault, local) already behaved this way; AWS was the one that swallowed errors.

- 8ec91f0: `wireAddon({ scopes, auth, tags })` are applied from the package the function belongs to rather than the package of the wire that reached it. A `wireHTTP({ func: ref('ns:fn') })` route records no package, so for it the addon's scope floor, `auth: true` and tag middleware were all skipped, and a public route to a public addon function was reachable with no session (#1362).
- ffbe1a2: Internal deduplication in core, with no public API change:

  - `authBearer` and `remoteJobsSecret` compare tokens with the shared `timingSafeStringEqual` (UTF-8 bytes) instead of private copies comparing UTF-16 code units.
  - One `stableStringify` (sorted keys, otherwise `JSON.stringify` semantics) replaces the two private serializers in queue identity signing and scenario witness comparison. Queue identity signatures are unchanged: the payload is round-tripped through JSON before serialization, so no `undefined` reaches it and the output is byte-for-byte the same. Scenario witness comparison now treats `undefined` inside arrays as `null` and honours `toJSON` (two different `Date`s previously both serialized as `{}` and compared equal).
  - The unused `utils/hash.ts` (`canonicalJSON`, `hashString`) is removed; it was not reachable from any entry point.
  - The in-flight step-status set and the virtual-user `readObject` helper are defined once.

- 9999ec1: `@pikku/core/http` exports `mergeRequestData(...parts)`, the params/query/body merge and conflict check every `PikkuHTTPRequest.data()` performs. The fetch request and the Express, Fastify and uWS adapters now all call it instead of carrying their own copy.

  Behaviour change for the Express, Fastify and uWS adapters: a request whose params, query or body carries a `__proto__`, `constructor` or `prototype` key now has that key dropped, as the fetch adapter already did, instead of being rejected with a 422 "Conflicting values" error.

  All four adapters (fetch included) now check for a conflict only against keys the merge itself has set, using `Object.hasOwn`. A request key that names an `Object.prototype` member, such as `?toString=1` or `hasOwnProperty`, used to collide with the inherited member and fail with a 422; it is now merged like any other key.

  These adapters need an `@pikku/core` that exports `mergeRequestData`.

- 228faad: `buildRemoteHeaders` (`@pikku/core/remote`) now fails closed when the secrets service errors while reading `PIKKU_REMOTE_SECRET`: it throws `Could not read PIKKU_REMOTE_SECRET from the secrets service; refusing to send an unauthenticated remote call` (with the backend error as `cause`) instead of silently sending the call without an `authorization` header, which the peer then answered with a bare 401. A secret that is simply not set (`hasSecret` returns false), or no secrets service at all, still sends an unauthenticated call as before. The lookup now goes through `secrets.hasSecret` before `getSecret`, so a custom `SecretService` must implement `hasSecret` as the interface already requires.
- 84de1eb: Wire-level and channel middleware named in metadata are looked up in the package's own namespace before the application's, instead of only the application's (#267). The middleware chain caches are keyed by package as well as wire id, so an addon function and an application function with the same wire id no longer share one cached chain — whichever ran first used to decide the gates of both.
- e659614: Tighten what `@pikku/core` publishes.

  - The tarball now ships only `dist/`, `README.md`, `LICENSE` and `package.json` (a `files` allow-list). It no longer carries `knowledge/`, `scripts/`, `run-tests.sh`, `src/public-surface.json` or the CHANGELOG: 1,055 entries / 961 KB packed down to 723 / 548 KB.
  - `build` now deletes `dist/` and `tsconfig.tsbuildinfo` first, so a local publish can no longer ship modules whose sources were deleted.
  - `esbuild` is declared as an optional peer dependency (`>=0.28.2 <1`). Only `@pikku/core/dev` needs it; when it is missing, the module runner now fails with an error that names the package to install instead of a bare module-not-found.
  - The unused `json-schema` runtime dependency is removed (`@types/json-schema` stays: the emitted `.d.ts` imports from it).
  - `@pikku/core/package.json` is exported, and a top-level `types` field points at the root entry's declarations for resolvers that ignore `exports`.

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

- fa308d4: Docs only, no runtime change. Every export reachable from `@pikku/core`'s
  entry points now carries TSDoc (1,100 of 1,100, up from 447), including
  `runPikkuFunc`, `wireHTTP`, `pikkuState`, `PikkuRPCService`, `wireQueueWorker`,
  `wireScheduler`, the service contracts and every error class (with the HTTP
  status it maps to). Framework plumbing that generated code calls is tagged
  `@internal`; nothing was removed from the exports.

  `@pikku/cli`: the generated `wireAddon`, `pikkuServerLifecycle` and the addon
  `wireTriggerWebhookSource` now point their `@example` at online-shop snippets.

- 0a4676a: Move AG-UI to 0.0.59 with the matching @assistant-ui packages.

  **Wire change:** `RUN_FINISHED.usage` is now an array of `{ model?, inputTokens, outputTokens, totalTokens }`, the @ag-ui/core 0.0.59 shape, replacing a top-level `model` plus `usage: { promptTokens, completionTokens, totalTokens }`. AG-UI clients that read the old fields need updating.

  AG-UI 1.0 is held back: no release of @assistant-ui/react-ag-ui accepts @ag-ui/client 1.x yet.

- 674af8a: Bump every external dependency to its latest minor or patch release.
- 135811c: Move @types/node to 26.
- 2e05e48: `defineSecret` takes `generate: { size }`, the number of random bytes (at least 16) a deployment creates for the value, hex encoded. A secret with `generate` is created and replaced by the deployment, so nobody supplies its value. It must also declare a `rotationPeriod`, and `'never'` is the explicit way to generate it once. A generated secret without a `rotationPeriod`, or with a missing or too small size, fails the build. `generate` reaches the secret's meta for deployment targets to act on; this release does not generate or rotate anything yet.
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

- 3df9013: A trigger source can now say which user an event belongs to (#1618): `trigger.invoke(data, { pikkuUserId })`. The target RPC or workflow runs as that user, the way a queue job or workflow run carrying a `pikkuUserId` does — its `type: 'wire'` credentials and stored session resolve for them, and a started workflow records the id on the run. Without the option nothing changes: the target runs as nobody.

  The user is a separate argument so nothing in the event data can choose it; a source should pass only a user it established itself, such as the one whose credential it polled with. A `pikkuUserId` that is not a non-empty string drops the event with an error log.

  `PikkuTrigger` and the new `TriggerInvokeOptions` are exported from `@pikku/core/trigger`. A custom `PikkuTriggerService` subclass must pass the new optional `options` argument of the `onTrigger` callback through to `onTriggerFire`, or the user never reaches the target.

## 0.12.143

### Patch Changes

- de9af6a: RPCs for Pikku Studio's migrated screens. Runtime state that must be visible on a deployed app lives in `@pikku/addon-admin`; local-copy tools stay in `@pikku/addon-console`.

  `@pikku/addon-admin`:

  - `admin:getSchedulerHistory` returns each scheduled task's last run, next run and recent runs, from a new `SchedulerService.getTaskRuns()` (empty by default). `InMemorySchedulerService` records the last 50 runs per cron task with status, duration and error. Scope `admin:schedules:read`.
  - `admin:getQueueHistory({ queueNames?, limit? })` returns live counts and recent jobs per queue, from a new optional `QueueService.inspect(queueName, { limit })`, implemented by `InMemoryQueueService` and `BullQueueService` and forwarded by `SignedQueueService`. Scope `admin:queues:read`.
  - `admin:listIncomingWebhookReceipts` / `admin:getIncomingWebhookReceipt` expose received webhooks, backed by a new `IncomingWebhookService.getReceipt(receiptId)` (null by default; implemented by `KyselyIncomingWebhookService`). Scope `admin:webhooks:read`.

  `@pikku/addon-console`:

  - `console:variableGet` / `console:variableSet` read and write a project variable, gated on `pikku:console:variables:read` / `:write`.
  - `console:runScenarios({ names?, environment? })` starts `pikku scenario run` as a detached child process and returns `{ runId }` to follow through `listScenarioRuns` / `getScenarioRun`, gated on the new `pikku:console:scenarios:run` scope. `pikku scenario run` takes `--run-id <id>` to record under a caller-chosen id.

## 0.12.142

### Patch Changes

- fdcc821: Fabric is gone from the open toolchain. The previous names are removed with no aliases.

  The CLI group is `pikku cloud …` and the export is `@pikku/cli/cloud`. The project link is the `cloud` key of `pikku.config.json` (`cloud.projectId`), the CLI keeps its local state in `~/.pikkustudio` (run `pikku cloud login` again), and the project config file is `pikkustudio.config.json`.

  Every environment variable drops the `FABRIC_` prefix for `PIKKUSTUDIO_` with the same suffix: `PIKKUSTUDIO_API_URL`, `PIKKUSTUDIO_PROJECT_ID`, `PIKKUSTUDIO_TOKEN`, `PIKKUSTUDIO_OPERATOR_TOKEN`, `PIKKUSTUDIO_AUTH_PUBLIC_KEY`, `PIKKUSTUDIO_STAGE_ID` and the rest. Rename them wherever you set them.

  Wire ids: the operator sign-in route is `/sign-in/cloud`, the plugin and mode literal is `'cloud'`, the Better Auth plugin is `pikkuCloud`, its session field is `pikkustudioadmin`, and the signature header is `x-cloud-sig`. The cloud API calls are `getCloudLogs`, `getCloudLogsByStageKind`, `cloudCliProjects`, `cloudCliDeployments`, `providedByCloud` and `recordCloudAnalyticsEvents`. Addon packages are `@pikkustudio/*`, scaffolded files live under `scaffold/cloud` and `__cloud_*__`, and the API hosts are the `pikkustudio.app` and `pikkustudio.dev` domains.

  `pikku skills install --fabric` is `--cloud`, the install group is `cloud`, and the skills are `pikku-cloud`, `pikku-cloud-debug`, `pikku-admin-to-cloud` and `pikku-blueprint-to-cloud`.

  The stale analytics forwarder copies are removed from the online-shop example and the starter template.

  The sealed-box salt stays `pikkufabric/sealed-box/v1`: it is a cryptographic constant that already-sealed secrets depend on.

- 33b102d: Virtual users now have one name everywhere. The id column of `virtual_user_run` and `virtual_user_schedule` is `virtual_user_id` (a migration renames it in place), the CLI group is `pikku virtual-user …`, and the declarations and imports live under `@pikku/core/virtual-user`. The previous names are removed with no aliases.

  The default virtual user email domain is now `virtualuser.invalid`: apps that rely on the default domain get new accounts at the next provisioning (`pikku virtual-user sync`, deploy, or `pikku dev` start), and the old rows stay unused.

  The sign-in surface carries the same name. The route is `/sign-in/virtual-user`, the environment variables are `PIKKU_ALLOW_VIRTUAL_USER_SIGN_IN` and the `PIKKU_DEV_VIRTUAL_USER_SIGN_IN` / `VITE_*` equivalents, the Better Auth plugin is `pikkuVirtualUser`, the scenario step option and wire member are `virtualUser` and `virtualUsers`, and the Better Auth user flag column is `virtual_user`. Rename the environment variables wherever you set them, and add a migration that renames the flag column on the `user` table. Nothing is aliased.

  The conversation runner is now `@pikku/core/virtual-user/conversation`, replacing the old `-flow` subpath. Update the import; the old subpath is gone.

- 6a25c70: Virtual users no longer run against production. Starting a run, and enabling a schedule, is refused with a 403 in a production environment for every disposition, including `accountable`, which was the one disposition production used to accept. Turning a schedule off or editing a disabled one is still allowed, so a leftover schedule can be stopped.
- a084c3b: Virtual users sign themselves in. A scheduled run signs in from inside the app through a server-only Better Auth endpoint, then drives the app over HTTP with the cookie. Outside callers (`pikku dev`, `pikku scenario run`, `pikku virtual-user run` and `rpc`, `pikku pages screenshot --as`, the Playwright provider) present one signed, short-lived, single-use EdDSA statement, which the app checks against `VIRTUAL_USER_VERIFY_KEY`; `pikku dev` generates the key pair, and a deployed stage's deployer holds `VIRTUAL_USER_SIGNING_KEY`. `@pikku/jose` gains `JoseVirtualUserStatementVerifier` and `@pikku/better-auth` takes `verifyKey`. Removed with no aliases: the operator token and `OperatorSignIn`, derived per-virtual-user secrets, `SCENARIO_VIRTUAL_USER_SECRET`, `PIKKU_VIRTUAL_USER_SECRETS`, `pikku virtual-user secret`, and `wireVirtualUserSignIn`. In production neither sign-in endpoint is registered.

  The scenario cookie jar moved to `services` and `createCookieJar` is exported from `@pikku/core/virtual-user`, which removes the wire-to-wire import cycles; `VirtualUserSignIn.headers` is now optional.

  Migration for apps: pass `verifyKey: await variables.get('VIRTUAL_USER_VERIFY_KEY')` to `pikkuVirtualUser` instead of `secret`, declare that variable as optional, delete any `SCENARIO_VIRTUAL_USER_SECRET` secret and any `wireVirtualUserSignIn` call, and stop passing `secret` or `operator` to `createHttpVirtualUsers`. A stage that must run scenarios still opts in with `PIKKU_ALLOW_VIRTUAL_USER_SIGN_IN`.

## 0.12.141

### Patch Changes

- b04e444: Fix CLI commands that come from an addon package. Auth and permissions set on such a command are now merged into the addon's own function instead of replacing it, and the command's input is shaped by the addon's own schema (for example a comma list becomes an array). The inspector now also resolves `...refCLI('addon:contract')`, spreads and `defineCLICommands` identifiers inside a command's `subcommands`.
- d3d8a98: Graceful shutdown ignores repeat signals. A second SIGTERM or SIGINT arriving while `beforeStop` and the service teardown are still running no longer falls through to the default handler and kills the process mid-cleanup. `@pikku/core/lifecycle` is a new entry point holding `onShutdownSignals`, `stopSingletonServices` and `pikkuServerLifecycle` (the latter two stay re-exported from `utils`), which the server runtimes now share.
- 658da50: `SecretService` gains an optional `setEncryptedSecret(key, sealed)` for stores that hold a sealing key, so a browser can seal a secret and the caller's process never sees the plaintext.

## 0.12.140

### Patch Changes

- f396538: Event-stream responses pass through `applyWebResponse` without being read, so an SSE route can proxy another stream. HTTP responses gain `onClose`, which `executeRoute` uses to tell an SSE route's event hub when the client leaves. `pikku all` wires the console's `/meta/stream` route to `console:streamMetaChanges`.

## 0.12.139

### Patch Changes

- a196a21: A call over HTTP that names an add-on in `x-pikku-addon` can only reach that add-on's own functions and the add-ons it lists in `uses`. `rpc.exposed` now refuses anything else, including host functions and an add-on nobody wired, and `AddonNotUsedError` answers 403.
- 53ac40d: An addon can ship screens: `wireAddon({ ui: true })` mounts what the package declares with `defineScreens`, the inspector reads them, `pikku all` emits the screens manifest and the installed-addons registry, and `x-pikku-addon` narrows a session to the addon's role. `pikku new addon --ui` scaffolds one; its tables must be prefixed `<name>_`.
- 443fd40: Local content uploads stream to disk instead of being buffered in memory, and a rejected or aborted upload leaves no file behind. A 300 MB upload and read no longer grows the server's memory with the file.
- 56c8047: Content services support `visibility: 'private' | 'public'` (default private). `ContentService` gains `getDownloadURL`, `deleteByPrefix` and `listFilesByPrefix`. `LocalContent` stores under `private/` and `public/` and serves public files unsigned at `<assetUrlPrefix>/_public/<bucket>/<key>`; unprefixed files from before still read as private, and a private bucket may not be named `_public`. S3 makes public objects `public-read` per object (the bucket must allow ACLs), Backblaze uses `publicBucketId` when set, and the scoped addon content service passes visibility through and keeps the new methods inside the addon's folder.

## 0.12.138

### Patch Changes

- 6f11bb5: A deployed Cloudflare Worker is always production. The adapter now pins `process.env.NODE_ENV` to `"production"` in the bundle, and core's `isProduction()` reads the literal `process.env.NODE_ENV` so that pin takes effect. Before, a Worker had no `NODE_ENV`, so `isProduction()` was false and every 5xx response returned the error message and stack trace to the client. `process.env.NODE_ENV` now wins over a variables service when it is set.
- 0c67e33: `@pikku/core` no longer imports `node:async_hooks`, so it is edge-clean end to end. The function abort scope that `beginChanges()` observes is now passed explicitly (agent tool `execute(input, { abortScope })` onto `wire.abortScope`, carried through nested `rpc` calls) instead of living in `AsyncLocalStorage`, which also means concurrent runs in one process or isolate cannot see each other's scope. `AgentToolDef.execute` gains an optional second argument; nothing else in the public API changes.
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
- 9b12c8a: Harden webhook signature verification. An empty or missing secret now fails closed at every call site (`verifyHmacSignature`, webhook source verification, `WebhookService.verify`, `verifySlackSignature`), including a signature computed over an empty key. HMAC verification now decodes the signature to bytes and compares with `crypto.subtle.verify('HMAC', ...)` instead of a pure-JS string compare, and a malformed hex signature is rejected. `verifyPublicKeySignature` accepts Ed25519 SPKI keys again.

## 0.12.137

### Patch Changes

- 0c865d9: Changes and changesets replace milestones. The changes commands run on a local queue when the checkout has no fabric project; `pikku changes next` routes to a changes, upgrade or knowledge agent and merges finished changesets. A changeset that creates or alters a table, or has 6 or more changes, needs a plan at `knowledge/plans/<changeset>.plan.json` (anything else goes to an optional judge at `PIKKU_PLAN_JUDGE_URL`), and `changes done` holds it to that plan. `pikku knowledge gaps` replaces `knowledge next`/`reconcile`, and also reports code a merged plan built that is gone and notes that were deleted.
- c36b066: Scenario coverage moves into OSS. `@pikku/core/scenario/coverage` adds `readScenarioCoverage`, which reports the lines no scenario reaches, the mutations no scenario drives, and the pages scenarios open. It is exposed through `pikku scenario coverage`, `console:getScenarioCoverage`, and a "Not tested by any scenario" card on the Scenarios page. `LocalMetaService.getRpcMeta` now reads the `.internal.gen.json` file that codegen actually writes.
- 0963b73: Every scope tree now records where it came from: `origin` on `ScopeDefinitionMeta` is `{ kind: 'app' }` for the app's own `defineScope`, `{ kind: 'generated' }` for a tree the CLI wrote into the project (a `.gen.ts`, or the `app` root derived from personas), and `{ kind: 'addon', package, displayName }` for one an installed addon declared. An addon's build stamps its own package and display name on its trees, and the host keeps that name while recording the package it actually installed. `MetaService.getScopesMeta()` reads the result, and the console's all-meta payload carries it as `scopes`.

  The console's Scopes page becomes **Permissions** and is grouped by that origin: the app's own permissions first, then what Pikku generated into the project, then one card per addon (Pikku's own before third-party, each alphabetical), each card folding to its header — the app's own starts open, every addon's starts folded, and any search or filter opens them all. Above the cards, two filters narrow the page to what one role is given (or to what no role is given yet) and to one source. A permission group no longer says "Not part of any role yet" above lines that are each given to a role.

## 0.12.136

### Patch Changes

- 149faae: Webhook `receive` steps lose their boilerplate. `pikkuWebhookReceive` (from `#pikku/trigger` or `#pikku/addon/trigger`) declares one: it is public, typed to the raw request with a required `http`, and never registered as an RPC, and the inspector rejects a `receive` declared with any other wrapper. `parseJson` (in `@pikku/core/utils`, generated as `#pikku/utils` and `#pikku/addon/utils`) parses text or bytes and answers a body that is not JSON with a 400. A webhook source whose `method` includes `'head'` answers HEAD probes itself with a 200.

  `receive` no longer returns `{ respond }`: a handshake returns nothing and writes its answer to `http.response`, like any other HTTP function. The webhook route no longer returns a fetch `Response` either. An HTTP function that returns nothing is now answered with whatever status its response has (200 unless it set another), no longer a forced 204. A webhook receive is also left out of contract versioning, since nothing but its own route calls it.

## 0.12.135

### Patch Changes

- ce3e5f5: Saga compensation for workflows. A function declares `compensate` inline; when a workflow step fails, completed steps are undone newest-first as durable `<step>:compensate` steps. New run statuses `compensating`, `compensated` and `compensation_failed`, `workflow.milestone(name)` to bound the unwind, `{ compensate: false }` to opt a call out, nested-workflow unwinding, and `PikkuWorkflowService.cancelRun` which unwinds too. Graph nodes replace `onError` with `recover` (`nodeId`, `nodeId[]` or `'ignore'`), exposing the error as `wire.graph.recoveringFrom`. **Breaking:** the DSL `onError` step option and the graph `onError` node field are removed; `getRunSteps` is now abstract on `PikkuWorkflowService`.
- fb36c37: Remove `WebhookSigningSecret` from `@pikku/core/hmac`: declare `verify` on `wireTriggerWebhookSource` instead, or use `hmacDigest`, `verifyHmacSignature`, `verifyPublicKeySignature` and `timingSafeStringEqual` directly. The trigger skill and the online-shop snippet now teach declarative `verify`, and the `verify` JSDoc describes bodiless requests correctly.

## 0.12.134

### Patch Changes

- 775b369: A webhook source's `verify` now also checks requests without a body. A bodiless request that is signed can dispatch events, such as Google Calendar and Drive notifications, which carry only headers. One that is not signed can still be answered, as before, so handshakes keep working.

## 0.12.133

### Patch Changes

- a16b0ba: The workflow run lease takes the app's `leaseService` (`holdLease(leaseService, 'workflow-run:<id>', …)`) in place of `pg_advisory_lock` / `GET_LOCK`, for DSL and graph runs alike. A message for a run already being orchestrated elsewhere wakes the run again a second later instead of failing, so a long pass never spends the retry budget the queue keeps for real failures. An inline run whose lease was lost after its body finished keeps the outcome it wrote. `PgWorkflowQueueOptions` and `RunLockHoldTimeoutError` are removed. `WorkflowService.withRunLock` is renamed `withRunLease`, since what it holds runs out unless renewed; a custom workflow service overriding it renames the method.

  Pass the lease service to the workflow service — `new PgKyselyWorkflowService(db, { leaseService })` — register the same instance as the app's `leaseService`, and migrate `pikku_lease`.

  A step lease is renewed by the same loop as the run lease. A graph node whose worker died is dispatched again once its lease lapses, instead of leaving the run waiting on it. A replayed step on Kysely now sees its lease, as `getStepState` does. The in-memory store refuses a superseded worker's outcome, as the database stores do. The MySQL workflow service can now record a workflow version; it used `ON CONFLICT`, which MySQL does not have.

  `pikku db generate` now writes the `pikku_lease` table for any project that runs workflows, not only one that reaches `leaseService`, since every persistent workflow service holds its runs and steps there.

- 21e9c3a: An SSE response stream ignores a send or close after the stream has already closed or the client has gone, instead of throwing `Controller is already closed` and taking the process down.
- a16b0ba: Give a running workflow step a lease, so a step whose worker dies can be claimed again

  A step moving from `pending` to `running` only proves it was dispatched; it says
  nothing about whether the worker holding it is still alive. A worker that died
  mid-step therefore left the step wedged in `running` forever: unclaimable by the
  next dispatch, and invisible to the stalled-run sweep.

  The dispatch that claims a step now stamps a lease on it, refreshes that lease on
  an interval for as long as it is working, and releases it when the step parks on
  a child run. A step whose lease has lapsed is claimable again, and counts as
  in-flight no longer, so the stalled sweep can pick its run back up. A step that
  keeps losing its worker fails with `WorkflowStepLeaseExpiredError` once its
  attempts run out, rather than looping.

  The lease duration is taken from the queue the step is dispatched through, so the
  lease and the queue lock never disagree about who owns the job.

  The refresh runs at half the lease and never later, even when that is under the
  one-second floor the interval otherwise respects: applying that floor as a
  maximum would renew a shorter lease for the first time after it had already
  lapsed, which is the double-claim the lease exists to prevent. A lease that
  short is logged once, pointing at the queue's `lockDuration`.

  The lease is written and judged on the database's clock, never the worker's,
  so a worker whose clock runs fast cannot claim a step another worker still
  holds. A dispatch whose step has since been claimed by another stops renewing,
  and says so: `refreshStepLease(stepId, leaseMs, attempt)` resolves `false` once
  the step is no longer that attempt's.

  The lease lives in a new `workflow_step.lease_expires_at` column, in epoch
  milliseconds (`bigint`). Run `pikku db generate` and `pikku db migrate` after
  upgrading: the runtime does not add columns, and every step read selects this
  one.

- a16b0ba: Persistent workflow services take a required `leaseService` (`WorkflowServiceOptions`) and lock runs and steps on it. The Postgres advisory and MySQL `GET_LOCK` step locks, and Redis's own `SET NX` run and step locks, are removed; `RedisWorkflowService` now takes `(connection, { leaseService, keyPrefix? })`.

## 0.12.132

### Patch Changes

- d327fa5: Two gaps from the August security sweep that never reached main:

  - The memoized middleware chains are capped per wire type. The key is the requested wire id, so a caller varying RPC names could otherwise grow the cache without limit.
  - The console's generated variable brokers require `pikku:console`. They are emitted into the application rather than the console addon, so the addon's scope never reached them and any signed-in user could read and overwrite variables through `/rpc`.

- 942ebdd: Add `LeaseService`: named leases shared by every process on the same store. A lease is not a mutex: a holder that stalls past its expiry loses the key without knowing, so whatever the body writes to should check the lease's `token` and refuse an older one. `acquire` never blocks and answers `null` while someone else holds the key; a lease lapses on its own if its holder dies; and each lease carries a `token` that rises every time the key changes hands, so a stale holder cannot refresh or release its successor's lease. `holdLease` refreshes the lease while its body runs, hands the body an `AbortSignal` that fires the moment the lease is lost, and throws `LeaseLostError` once the body finishes if the lease lapsed or changed hands meanwhile, so a caller never takes that result as produced under the lease.

  Ships as `InMemoryLeaseService`, `PgKyselyLeaseService` (`@pikku/kysely-postgres`), `MySQLKyselyLeaseService` (`@pikku/kysely-mysql`) and `KyselyLeaseService` (SQLite), all on `pikku_lease`. The Postgres and MySQL services judge every lease by the database's clock, so a worker whose clock runs fast cannot take a live lease or stretch its own; `KyselyLeaseService` reads the process clock and is for a single-host SQLite app. `pikku db generate` writes the table for any project that reaches `leaseService`.

  `RedisLeaseService` (`@pikku/redis`) keeps each lease in a hash Redis expires itself, with every check-and-set in one Lua script that reads Redis's `TIME`, so it too judges leases by the server's clock; its token counter outlives release, so the next holder always gets a higher token.

- 8ac25a8: An OAuth2 credential can set `scopeSeparator` for a provider that wants scopes joined by something other than a space (Twist wants a comma). A credential with no scopes already sent no `scope` parameter; that is now tested.
- 6606777: A webhook source can declare how its requests are signed, and the runner checks every request before `receive` runs:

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

  `verify` is an HMAC over the raw body, a shared token or a public-key signature in one header, or a function `(request, secret, services) => boolean` for anything else. A request is refused while the secret is unset or when the signature does not match. A request without a body reaches `receive` unchecked so handshakes still work, but it may only be answered: events from it are refused.

  Declaring `verify` declares the secret's credential too, so it needs no `defineCredential`. It is a singleton string named `<source>WebhookSecret` in camelCase (`microsoft-outlook` → `microsoftOutlookWebhookSecret`, see `webhookSecretCredentialName`), or whatever `credential` names, described by `credentialDescription`.

  `@pikku/core/hmac` gains `hmacDigest`, `verifyHmacSignature` and `verifyPublicKeySignature`. `WebhookSigningSecret` is deprecated.

## 0.12.131

### Patch Changes

- 58cccc1: `wire.getCredential('name')` is typed by the project's own credentials, and is always on the wire. Function types were written from the setup-only inspection, which never sees `defineCredential`, so every project fell back to an untyped map; `pikku all` now rewrites them once the credentials leaf exists. `getCredential` and `getCredentials` are no longer optional on `PikkuWire`, since the function runner always sets them. Without a credentials map, `getCredential<string>('name')` returns `string` rather than `unknown`.
- a26c60e: The workflow status stream sends a `suspended` frame with the run's reason when a run suspends, and stays open for the resume. It used to send nothing to say that no more progress was coming without action.

## 0.12.130

### Patch Changes

- dfcd351: The deploy planner now binds a unit to the units of the functions its functions call with `rpc.invoke('name')` / `rpc.remote('name')`. Before, a caller and callee split into different units (e.g. a no-service function in `svc-base` calling a DB function in `svc-kysely`) got no service binding and failed on the deployed stage with "No service binding for function". The inspector records literal RPC names per function as `invokes` (single, double or substitution-free template quotes; `rpc!`, `wire.rpc`) and warns on a computed name, which the planner cannot see (#1883).
- cf40182: Deployed units that call `rpc.startWorkflow('x')` now get x's meta, so the call no longer fails with `WorkflowNotFoundError`. The inspector records `startsWorkflows` for literal `rpc.startWorkflow(...)` calls. It warns when a handler computes the workflow name or passes `rpc` to a helper, because the planner cannot see those calls.

  With workflow queues, the deploy planner gives a starter unit the workflow meta and orchestrator queue meta only (new `--workflowMeta` filter), plus `workflow-state` and `queue` services. Without queues the start runs inline, so the whole workflow is bundled. Core's `startWorkflow` now requires the workflow registration only for inline runs; queued runs need only the meta.

- 5bce779: `pikku dev` registers webhook sources with their providers when `PIKKU_DEV_WEBHOOK_URL` is set. What it registered, signing secrets included, is kept in a git-ignored `.webhook-registrations.gen.json` next to `pikku.config.json`, so a database reset or `.pikku` wipe does not register again, and nothing reaches a provider while the url and events are unchanged. Registrations no source declares any more are warned about on every run, with the endpoint and label to delete by hand. The prefix defaults to `dev-<username>`; override it with `PIKKU_DEV_WEBHOOK_LABEL_PREFIX`. New in core: `reconcileWebhookRegistrations`.
- 5bce779: Webhook trigger sources are off until someone turns them on, and addons declare their own.

  An addon calls `wireTriggerWebhookSource` in its own package, and an app that wires the addon gets the source (its route included) without declaring it: named and routed after the addon's namespace, so two instances get one each. A source the app declares under the same name wins.

  Every source now has an `enabled` switch in the `triggerSourceStore`, off by default. `reconcileTriggerSources` registers only enabled sources and records each one's `baseUrl` and `labelPrefix`; a disabled source's route answers 404 without running `receive`. New in core: `enableTriggerSource` registers a source with its provider and `disableTriggerSource` stops it receiving, then tears it down, both at the recorded address unless one is given. The admin addon exposes them as `triggerSourceEnable` and `triggerSourceDisable`. The `pikkuTriggerSource` table gains `enabled`, `baseUrl` and `labelPrefix`: run `pikku db generate` for the migration.

## 0.12.129

### Patch Changes

- 1ab6eb4: Fix app functions reached through `rpc.invoke`/`rpc.exposed` (including the generated `/rpc/:rpcName` endpoint) running without their wire services. Since `singletonServicesOnly`, the forwarding `rpcCaller` built none and the callee inherited that, so any service from `pikkuWireServices` was `undefined`. The runner now resolves the callee's factory itself. Channels pass their per-connection set as the new `wireServices` option, which is reused and left open.

## 0.12.128

### Patch Changes

- 658f047: A function whose services are all singletons no longer builds wire services, so an addon's credential-bound wire factory does not run for, or fail, a webhook `receive` step that needs no connection. The inspector decides this from the `Services` type and records it as `singletonServicesOnly` on the function's runtime meta; the runner only reads the flag.
- de63ab2: Store a workflow's graph when a run is created, so a run suspended across a
  deploy that changes the definition resumes on the graph it started on instead
  of failing with `VERSION_NOT_FOUND`. Nothing called `registerWorkflowVersions`,
  so the versions table stayed empty and the replay fallback could never find a
  version.
- 658f047: A declared webhook source is a registered one. `reconcileTriggerSources` sets up every declared source with its provider (check, then setup where missing or drifted) and `teardownTriggerSources` removes named ones, recording what was registered in a `TriggerSourceStore` (in-memory, or `KyselyTriggerSourceStore` on `pikku_trigger_source`). The admin addon exposes list, reconcile, teardown and forget under the new `admin:triggers` scopes.
- 658f047: Webhook signing secrets live in the credential store. `WebhookSigningSecret.fromCredential(provider, credentialService, name)` reads the secret per delivery via `load()`, so a `setup` step (or a handshake) that stores a new one with `credentialService.set` takes effect without a deploy.

  Breaking: `setup` no longer returns `secret`, `wireTriggerWebhookSource` no longer takes `secret`, lifecycle outcomes drop `secretName`/`secret`, and `pikku webhooks setup` drops `--secretsOut`.

- 658f047: `WebhookSigningSecret` in `@pikku/core/hmac`: holds a provider's webhook signing secret in a singleton service and checks HMAC, shared-token and public-key signatures for a `receive` step, refusing everything when the secret was never provisioned.
- 658f047: A webhook source's `method` may be a list, mounting one route per method, for providers that verify the URL with a GET and deliver events with a POST (WhatsApp, Strava, Onfleet, Mailchimp), or a HEAD (Trello, Mandrill, SurveyMonkey).

## 0.12.127

### Patch Changes

- f02585e: `pikku audit` tags every advisory and update with `dependencyType: 'prod' | 'dev'`, walking `bun.lock` from each workspace's runtime dependencies without descending into peers or build tools (vite, esbuild, babel, the TanStack Start plugin, the pikku CLI). The console's security view counts only production advisories and folds dev-only ones into a collapsed section.
- 5586749: A suspended workflow's pause step now reads as `running` while the run waits, and only becomes `succeeded` when the run resumes past it — previously it was marked succeeded the moment the run paused.

## 0.12.126

### Patch Changes

- 44da33f: A scenario run records which version of the suite it ran against — the commit, and which attempt against that commit it is
- 44da33f: The scenarios screen and the runs screen are one surface: the declared suite is the document and a run is a lens over it. A scenario is filed as `running` the moment it starts, so a console watching a run in progress can tell what is on screen now from what is still waiting, and the run snapshots each scenario's title, description and cast so the record reads as prose.

## 0.12.125

### Patch Changes

- 5e93f30: Add `defineOutgoingWebhook({ event, title, description?, payload })` in `@pikku/core/webhook`. The CLI collects every exported declaration into `.pikku/webhooks/pikku-outgoing-webhooks-meta.gen.json` and `pikku-outgoing-webhooks.gen.ts`, which exports `OutgoingWebhooksMap`, `TypedWebhookService` and `typedWebhookService(service)`: `send` checks `data` against the declared payload for a declared event and accepts any other event unchanged. `MetaService.getOutgoingWebhooksMeta()` and the console addon's `outgoingWebhooksMeta` serve the declarations.
- 5e93f30: Add `wireTriggerWebhookSource({ name, method?, route?, secret?, events, receive?, check?, setup?, teardown? })` in `#pikku/trigger`. Each source becomes a `POST /webhooks/<name>` route whose events are validated against their schemas and queued on `pikku-incoming-webhooks` through `IncomingWebhookService`; a generated worker runs the matching `wireTrigger({ name: '<source>:<event>' })` and the queue retries it on failure. `pikku webhooks status | setup | teardown --url --labelPrefix [--previous]` registers the routes with the provider and prints one JSON line per source.

  `KyselyIncomingWebhookService` (with the `incoming-webhook` schema) records a receipt per event, drops a provider's redelivery of an event it already accepted, and keeps each dispatch's attempts and last error. `pikku dev` and `pikku serve` use it when a Kysely database is configured.

## 0.12.124

### Patch Changes

- 1394385: Carry the wired instance through a `ref('ns:fn')` an app writes. The wiring is
  the app's, so the reference arrives with no instance and the function used to
  run against the addon's declared secrets alone — the consuming app's
  `secretOverrides` and grants silently did not apply, and the app's own global
  middleware was denied secrets it owns.

## 0.12.123

### Patch Changes

- 50b59a3: Keep the agent runtime out of deployment units that hold no agent.

  `ContextAwareRPCService.agent` imported `agent-rpc.ts` directly, and every unit
  reaches that class through the function runner, so the agent runner, stream,
  memory and AGUI modules were pinned into every bundle — 51.8 KB raw / 15.7 KB
  gzip a unit. The facade is now resolved through state, registered by
  `@pikku/core/agent` on import, so only a unit that actually holds an agent
  bundles it. A unit that reaches `rpc.agent` without importing the agent entry
  point throws rather than silently pulling the runtime back in.

- 2b946e9: fix(dev): keep `import.meta` pointing at the real file in the hot-reload runner

  The dev module runner transforms each user file to `cjs` before compiling it,
  and esbuild's `cjs` output rewrites `import.meta` to an empty object. Any module
  that resolves its own neighbours through `createRequire(import.meta.url)` —
  sharp, onnxruntime-node, essentially every package with a native binding —
  therefore received `undefined` and failed with `Cannot find module
'@img/sharp-linux-x64/sharp.node' from ''`. sharp's own loader filters on
  `MODULE_NOT_FOUND` and reports its generic "could not load the sharp module"
  instead, so the empty referrer never appears in the error the developer sees.

  `import.meta.url`, `import.meta.filename` and `import.meta.dirname` are now
  defined to the file being run, so resolution behaves as it does under Node's
  ESM loader.

- bc488cf: fix(inspector): an explicit `auth: false` declares an exposed sessionless function public, so PKU574 no longer warns about it

  A genuinely public endpoint — a published programme, a health check — had no
  honest way to quiet PKU574: the only options were an always-true permission or
  `permissionsInBody: true`, both of which claim a gate that does not exist. The
  inspector now records `auth` on function meta exactly as written instead of
  dropping `false`, and the check treats an explicit `auth: false` as the author
  declaring the function public on purpose. A sessionless function that leaves
  `auth` out still warns.

## 0.12.122

### Patch Changes

- 3511717: A virtual user run refused for an unknown or acted-upon persona now answers 400, and one refused for a probing disposition in production answers 403, carrying the reason instead of a bare 500 errorId.
- 3511717: Enabling a virtual user schedule whose disposition production refuses is now refused when written (403), rather than saved and then failing on every tick with nobody watching. Disabling one, or editing one that is off, is always allowed.

## 0.12.121

### Patch Changes

- e84abd0: Add CredentialRejectedError: an upstream refused the stored per-user credential, so the user must sign in again or reconnect it.

## 0.12.120

### Patch Changes

- 4a9dcd2: `admin:listUsers` now pages, counts and can carry roles.

  `ListUsersInput` gains `offset` and `includeRoles`; `ListUsersOutput` gains `total`, and each `User` gains `roles` and `fields`. `total` is how many users match `search`, which is what a pager counts against — `users.length` never was, because it is capped by `limit`.

  ```typescript
  const { users, total } = await rpc.invoke('admin:listUsers', {
    search: 'example.com',
    limit: 50,
    offset: 50,
    includeRoles: true,
  })
  ```

  Paging only means something over a stable order, so the query now sorts newest first rather than however the database felt like returning rows.

  Synthetic principals — the platform credential owner, Fabric service users, scenario actors — are excluded by the query instead of dropped from the page afterwards. Filtering after the fact broke both halves of paging: `limit` had already counted the rows it then discarded, so a page came back short, and `offset` skipped synthetic rows as though they were people, so the same person could appear on two pages or on none.

  `includeRoles` is refused without `admin:scopes:read`. `admin:users:list` says who may see the directory; it does not say who may see what each of those users can do.

  `ScopeService` gains `listRolesForUsers(userIds)`, implemented in `@pikku/kysely`. It answers for every id asked for — an empty array for a user holding no roles, so a caller cannot read a missing key as "holds nothing" — and chunks its `in` list to stay inside the bound-parameter cap. A page of users used to cost one query per row, which on a database reached over the network is a round trip per row.

  ```typescript
  listRolesForUsers(userIds: string[]): Promise<Record<string, string[]>>
  ```

  Anything implementing `ScopeService` outside this repository has to add it.

- 5ab24ad: Scenario recordings can be followed by eye, at no cost to the run. The encode holds each browser step's starting screen, and the last frame, for two seconds (`E2E_VIDEO_STEP_HOLD_MS`, `0` to turn off). The step offsets in the run record account for the holds. Recordings are made at the viewport's own size instead of Playwright's 800px downscale, and they show a pointer that follows the mouse and jumps to each filled field. Drivers get an optional `ScenarioBrowserProvider.markVideoStep(actor)`, which returns a step's offset in the finished video. It is preferred over `videoStartedAt`.
- 42b7ac3: The app decides which of an addon's functions `rpc.exposed` reaches

  `wireAddon` takes `expose?: boolean | string[]`, mirroring `mcp`. Unset or
  `true` keeps the functions the addon declared `expose: true`; `false` exposes
  none of the instance's functions; a list names exactly the functions to expose,
  whether or not the addon declared them, typed against the addon's function
  names. A listed name the addon does not publish fails the build with PKU343, a value that is not written inline fails it with
  PKU344,
  and the deploy analyzer's per-addon unit carries only what the wiring exposes.

## 0.12.119

### Patch Changes

- e85f07e: A route declaring a numeric parameter could not be called over a query string. `coerceTopLevelDataFromSchema` converted an `array` from a comma-separated string and a `date-time` from text, but left numbers alone — and because the JSON Schema check runs before zod, `?year=2027` was rejected as `Instance type "string" is invalid. Expected "integer"` before the function ever ran. `z.coerce.number()` does not help: it runs after the schema has already refused. The shipped validator is spec-compliant and has no `coerceTypes` of its own, and `minimum`/`maximum` cannot stand in for one, being value constraints that apply only to instances that are already numbers.

  `integer` and `number` now coerce from a string, on the same path as the two existing cases — so query strings, path params and argv reach a numeric parameter.

  A string converts only when the number it produces prints back as the identical text. That rules out the readings that quietly rewrite the input — `007`, `+5`, `1e3`, `2027.50`, a padded `12` — and the values `Number` invents from nothing, where `''` and `'  '` both become `0`. It also rules out `9007199254740993`, which does not survive a double: a caller who sends an id as a string is usually doing so precisely because it does not, and rounding it silently would be data corruption. `NaN` and `Infinity` are refused for the same reason, and a fraction is refused where `integer` was asked for. Everything refused is left exactly as it arrived, so the validator reports the value the caller actually sent.

  Note that this applies wherever the existing coercions already applied, which includes a JSON body — a string `"2027"` for a numeric field is now accepted there too, consistently with how an array and a `date-time` have always been read. A union `type` such as `['integer', 'null']` is left alone, as the array and `date-time` cases already leave it.

## 0.12.118

### Patch Changes

- b4a895e: A scenario step row now carries where it fell inside each actor's recording, and a scenario result now says which feature it came from by id as well as by title.

  The video offset is recorded rather than estimated. Documentation built out of a run has to turn a step sentence into an exact moment — a chapter marker, or a still pulled with `ffmpeg -ss` — and the only number available until now was the scenario clock summed out of the ladder. That clock is not the video's: recording starts when the actor's browser context opens, which is somewhere after step one, and every RPC step before or between the browser ones burns scenario time while the file sits still. The two drift apart by however much of the scenario happened off camera, and a still forty seconds out is a picture of the wrong screen with nothing to say it is wrong.

  So `ScenarioStepRow.video` is stamped at the moment the step runs, from the driver's own clock: `ScenarioBrowserProvider.videoStartedAt(actor)` reports when that actor's context was opened with `recordVideo`, and the runner subtracts. It is a list of `{ actor, offsetMs }` rather than one number, because a video belongs to an actor and not to the scenario — one step touching two windows falls at a different moment in each, and an offset that does not name its file cannot be seeked to. A run without video, a step with no actor, and a step that never ran all carry nothing, which is what keeps the console's existing estimate as the fallback for runs recorded before this.

  `ScenarioResult.featureId` is the other half of the same problem. `feature` is a title written for people to read and rewritten whenever the wording improves, so nothing downstream could key off it; the id `addFeature` registered the feature under does not move. The runner threads it from the plan, which read it off the registry, instead of deriving it from the label. `scenarioName` already carried the registration id and keeps it.

- b4a895e: `pikku scenario guide` writes the user guide a scenario suite already contains. A feature reads as a page and a scenario as a section, and a run leaves screenshots behind with the captions their author took them under — the command joins that to the editorial prose a project checks in under `docs/` and writes markdown. It renders no HTML, ships no components, resolves no asset URLs and calls no model: an image is an ordinary relative `![caption](path)`, and whoever consumes the markdown rewrites the paths.

  A page cites a feature by leaving the marker pair where the block belongs:

  ```markdown
  ---
  title: Deployments
  ---

  A deployment is one tracked shipment of your app.

  <!-- pikku:guide feature=deploymentsFeature -->
  <!-- /pikku:guide -->

  ## Does my app go down during a deploy?
  ```

  That one line does both halves of the job. It says _where_ the block goes, which a frontmatter list cannot express, and it is what the coverage gate counts to decide _whether_ a feature is documented at all. The mapping stays many-to-many and falls out of the union of every marker in the tree. A rebuild rewrites exactly the regions between the markers, so every sentence a human wrote around them survives.

  **The steps are evidence, not content.** A generated block is the scenario's title, the description its author wrote, and the shots it filed — never a numbered Given/When/Then ladder, which is a test report and not something anybody arrives at a documentation page wanting. The sentences are still what the guide is kept honest against: `docs/.guide.lock` records a hash of each feature's step sentences and artifact ids, deliberately not of the image bytes. Restyling a UI changes every screenshot and no sentence; inserting or renaming a step changes what the prose was describing, and the page is reported stale. The lock is generated and checked in, so no hash is ever typed or merged by hand — and a tree whose lock is untracked reports every page as current forever.

  Every registered feature has to be cited by some page, and a feature that is pure plumbing says so rather than being written about — `pikkuFeature({ document: false })`, threaded through the inspector and `FeatureMeta`. An uncited feature fails the command by name; `--allow-undocumented` downgrades that one failure to a report. A page citing a feature id that is not registered stays an error either way.

  A guide is only written out of a run that can stand behind it. A run that failed or was killed halfway is refused, because a page is a claim that the product does what it says. So is a narrowed one: `pikku scenario run --flows`/`--features`/`--tags` leaves out scenarios the suite has, and a guide built from it would describe those flows as though they do not exist. `ScenarioRunRecord.selection` records the filters a run was selected with, since nothing in the results afterwards can tell a suite of forty from forty that were asked for.

  Results are joined to features by `featureId`, falling back to the display name only for records written before that field existed — a title is rewritten freely and two features may share one.

  Emission is deterministic — identical inputs give byte-identical output, and no timestamp goes in that did not come from the run record. Frontmatter the compiler does not own (`slug`, `draft`, `sidebar_position`, anything else a docs site reads) passes through untouched, and a source written with CRLF line endings is read as having frontmatter.

## 0.12.117

### Patch Changes

- 8a0ecb7: `pikku scenario run <env> --run browser --strict` now refuses every route off the run surface, rather than only reporting one at the end. An action step that would fall back to its `default` binding throws `ScenarioNoSurfaceBinding` even when it declares `default`, and a `then` witnessed only server-side throws the new `ScenarioUnwitnessedAssertion`. Without `--strict` nothing changes: the fallback still runs and the unwitnessed assertion is still counted into the coverage line.

  It exists because a run is becoming a source of documentation. A docs build runs the suite `--run browser --strict`, so a feature that cannot be driven end to end through the UI cannot produce a page — no flow where three steps are screenshots and the fourth quietly happened over RPC with nothing to show. The refusal names the step, the surface the run asked for and the surfaces that did bind it, which turns "what still has no browser binding" into a worklist the run prints rather than something to go looking for.

  `--strict` on `--run default` is accepted and does nothing, since nothing on the default surface can fall back or be witnessed elsewhere. `PikkuScenarioService.setRunSurface` takes the flag as a second argument, and `isStrictSurface()` reads it back.

## 0.12.116

### Patch Changes

- 87971bd: `browser.screenshot('the order, confirmed', { showcase: true })` marks one shot as fit to publish outside the run, and the artifact ledger carries the flag. A gallery, a docs page or a marketing card can then be built from the scenario run itself instead of a second browser pass configured somewhere else, and the author of the step — the only one who knows the page is at a moment worth showing a stranger — is who decides.

  Each filed screenshot also carries an `id`: the same shot under one key across runs. `path` leads with the order the run happened in, so inserting a step ahead of a shot renumbers it and anything meant to outlive one run (a caption override, a diff against last week's build) loses track of it.

  Two supporting fixes in `@pikku/playwright`: contexts open at a pinned `viewport` (1440x900, overridable per config or via `E2E_VIEWPORT_WIDTH`/`E2E_VIEWPORT_HEIGHT`) and screenshots are taken with animations disabled, so two runs of the same scenario photograph the same thing. `{ fullPage: true }` is available for shots of a whole scrollable page.

- b312867: A project can now serve several MCP endpoints, one per connector.

  Until now every MCP tool in a project was pooled onto a single `/mcp`, so a hub offering three connectors offered one endpoint listing all three connectors' tools at once. A client pointed at it saw tools it had no business calling, and the only way to give a connector an endpoint of its own was to give it a deployment of its own — three deploys, three bills, three service graphs.

  `wireAddon` gains `mcpEndpoint`. `true` serves that instance's tools at `/mcp/<name>`; a string is the path, used as given. Leaving it unset keeps the tools on the shared endpoint, which is where they have always been, so nothing existing moves.

  A surfaced instance now gets its own manifest (`.pikku/mcp/mcp.<name>.gen.json`, carrying the path it answers on), its own deploy unit (`mcp-<name>`, routed on that path), and its own MCP server — with its own tool list, so a client pointed at one endpoint never sees another's tools. The plumbing for the per-surface manifest and unit already existed in `deploy apply`; nothing had ever produced one.

  `pikku dev` mounts every endpoint the generated tree describes, not just the default one. Without that a project that moved its tools onto their own endpoints would have served nothing locally at all — the default manifest it reads is empty precisely because they moved — and the only way to try a connector would have been to deploy it.

  The node and bun transports take `mcpSurfaces` alongside `mcpJson` and mount each at its own path, longest path first. `/mcp` claims everything beneath `/mcp/`, so without that ordering the default endpoint answers `/mcp/weather` and the surface's tools are unreachable.

  OAuth discovery is split between the endpoints rather than duplicated across them. RFC 9728 folds a resource's path into its well-known route, so each endpoint's own document is already distinct, but the path-less `/.well-known/oauth-protected-resource` predates that and describes whichever resource answers it. Only the default endpoint claims it — otherwise every unit registers the same route and the provider's router decides which resource a client is told about, and in dev a client probing it is described whichever surface sorted first.

- 51bd35a: Document five public keys that carried no JSDoc: `wireChannel`'s `onDisconnect`,
  `wireRemoteAddon`'s `serverUrl` and `tags`, and `CoreUserSession`'s `userId` and
  `orgId`. A key printed as a name and a type is a shape; what a caller needs is
  what to put in it, and only the JSDoc where the type is declared carries that
  into the IDE, the console and the shipped surface doc at once.

## 0.12.115

### Patch Changes

- 238902c: A channel's `auth` flag now reaches its meta. The inspector already read it to mark the connect and disconnect functions sessionless, then dropped it, so nothing downstream could tell a public channel from a private one without reading the generated source.

  That matters in front of the channel rather than inside it. A `wireCLI({ auth: false })` program is reachable by anyone holding its address; a router or deploy that cannot see the flag either guesses or demands a token in front of a surface it was never protecting, locking out the clients the program was opened for.

  The flag is only recorded when the channel actually said. A channel that never mentioned `auth` leaves it absent rather than claiming a default it did not declare, which the runtime continues to read as requiring a session.

- 2fd2b22: Telemetry middleware now records `errorStack` alongside `errorMessage`, so an observability backend has the stack of a failed invocation and not only its message.

## 0.12.114

### Patch Changes

- cb8f57e: Global middleware now runs for a dispatch that belongs to an addon, not just for one in the root namespace.

  `combineMiddleware` read the global list out of a single namespace — the `packageName` the dispatch carried. For anything wired by the application itself that namespace is `null`, so it worked; for a wiring contributed by an addon (an MCP tool registered through `wireAddon({ mcp: [...] })`, say) it was the addon's own package name, and the application's globals were simply not in that list. The practical effect was that an addon's tools ran with no session middleware at all: every one of them refused with "authentication required" no matter who was calling, while the identical function reached through HTTP authenticated fine.

  Global middleware is application-wide by definition, and an addon's function is still running inside the host application, so the root namespace always applies. A dispatch in the root namespace resolves `[null]` as before; one in an addon resolves `[null, packageName]` — the host's globals first, then the addon's own. Globals registered by one addon still do not reach another's dispatches.

- cb8f57e: MCP clients can now discover that a server needs signing in to, and can see tools whose names carry a namespace.

  Three separate reasons a client ended up connected to a server it could do nothing with:

  - **The handshake was never challenged.** A client decides at connection time whether a server speaks OAuth, and all it has to go on is whether `initialize` came back `401` with a `WWW-Authenticate` challenge. Answering it `200` and then refusing every subsequent call told the client "no sign-in needed" and then gave it nothing — Claude's connector setup, for one, reported the server as open access. `initialize` is now challenged when `mcpEveryTargetRequiresSession()` holds, which is the only case where answering it openly is a lie; a server with even one open target still completes the handshake unauthenticated, as it should.
  - **Namespaced names were dropped on the floor.** MCP constrains tool and prompt names to `[A-Za-z0-9_-]{1,64}`, and pikku's namespace separator is `:`. Clients discard the names they cannot accept rather than failing the connection, so an addon's entire surface went missing with nothing more than a note about "tools with unsupported names". Names are now rewritten at the transport boundary (`mcpWireName`) and resolved back on the way in (`mcpResolveWireName`), so `bb2:getMe` is offered as `bb2_getMe` and calls to it dispatch correctly. The registry keeps its own spelling, since that is what dispatch keys on, and a tool genuinely registered under the wire spelling still wins over a rewritten match.
  - **An addon-only app generated no tool metadata.** `pikku all` decided whether to emit the MCP file from the set of source files calling `wireMCPTool`/`Resource`/`Prompt`. An addon that contributes its tools through `wireAddon({ mcp: [...] })` adds none, so an application whose only MCP surface came from addons got neither wirings nor meta — the tools were listed from `mcp.gen.json` and then every call failed to resolve, because `toolsMeta` (which carries the `pikkuFuncId`) had never been written. Content now decides; the file set only decides whether there are imports to serialize.

  Also in here: the resource URL advertised in the challenge honours `X-Forwarded-Proto` and `X-Forwarded-Host`, so a server behind a TLS-terminating proxy advertises the `https://` URL the client actually reached rather than its own internal `http://` origin — which the client would reject as a resource mismatch.

- 6db6a14: A wiring can now decide whether an addon's credential is per-user or deployment-wide

  `wireAddon`'s `credentialOverrides` takes an object as well as a rename string:

  ```ts
  wireAddon({
    name: 'gmail',
    package: '@pikku/addon-gmail',
    credentialOverrides: {
      gmailOAuth: { mode: 'wire' }, // each user connects their own
      calendarOAuth: { name: 'CAL', mode: 'singleton' },
    },
  })
  ```

  An addon author declares a default with `defineCredential`; the deployment decides, so one addon serves both a per-user product and a single team account.

  The wire credential service now resolves each credential by what it _is_ rather than by what a lookup returned: `wire` reads only the user's value, `singleton` reads the deployment's. A per-user credential can no longer pick up a platform-level value because the user has not connected — which, before, would have quietly run someone's request against the deployment's own account.

  A credential is never read from the secret vault. The wire credential service no longer takes a `SecretService` at all, so the only way a credential arrives is the one its mode names — the user's own value, or the deployment's.

  Modes are resolved at generation time into the credentials meta, so the console's connect flow reflects the wiring rather than the addon's default.

  Two credentials that resolve to one name are rejected unless they agree on the mode. Generation writes a single metadata entry per name, so a `wire` credential aliased onto a `singleton` one used to take whichever wiring was read last — a per-user credential served from the deployment's own account, or a deployment credential handed out per user. The inspector reports the collision against both wirings by name, and `buildCredentialResolutions` refuses it at runtime too.

  A mode-only override is checked against the credential it names. `{ mode: 'wire' }` renames nothing, so nothing was validated: an override naming a credential that does not exist was dropped in silence and the credential kept the mode its author declared.

  A credential the wiring resolves as `singleton` is no longer read out of the user's own store. Per-user values are imported first and a name already present is left alone, so a value stored under a singleton's name — from an earlier wiring, or a connect flow since rewired — decided what the deployment's own slot resolved to. It is now skipped by mode, the same way a `wire` credential is kept away from the deployment's value.

  The project's own credentials are registered into pikku state from the generated credentials file, so `wire.getCredential` resolves an app-level singleton the same way it resolves an addon's.

  `pikku new addon` no longer requires a `pikku.config.json` in the working directory. Scaffolding an addon is something you do before a project config exists, so the command now reads one when it is there and falls back to the working directory when it is not.

  An addon's `pikkuAddonWireServices` factory now declares the same service contract its singleton factory does: what it destructures off the parent's bag is required, and what it returns is built by the addon. Before, a service an addon built per wire was demanded from the consumer, and a wire-only addon declared no contract at all. A nested callback that names its own parameter after the factory's is no longer read as the factory's own: what it destructured went onto the addon's contract, so a consumer was asked for a service the addon never wanted from them.

  An OAuth2 credential now implies its app secret, so nobody hand-writes one. The client id and secret an OAuth app needs is the same shape every time — `OAuth2AppCredential`, which is what the runtime already reads it as — so the inspector registers a secret for each credential's `appCredentialSecretId`. A hand-written `defineSecret` covering that id still wins, so an author who wants their own description or `docsUrl` keeps it. The derived secret is optional, matching what every hand-written declaration chose: an addon that also authenticates by API key must still deploy without an OAuth app configured.

  `optional` now means a secret is not reported as missing. `getMissing()` filtered on "not configured" alone, so a secret whose declaration said absence was supported still showed up on the list of things a deployment had to go and supply — burying the ones that genuinely were. `getAllStatus()` still reports it, flagged `optional`.

  An OAuth2 secret carries its declaration's `optional` through code generation, to the app credential and to the token store alike: nobody connects without the client id and secret, so a deployment allowed to omit the app is never asked for its tokens either. That branch never looked at the flag before.

  `credentialOAuthProviders` treats an app secret that resolves `undefined` as unconfigured. An optional secret resolves rather than throws, so the absence arrived past the `catch` that was meant to skip the provider — and `.reveal()` on it threw a `TypeError` that took every `getSession` down with it, which is the exact failure that code exists to prevent.

## 0.12.113

### Patch Changes

- c842054: A pikku command never ends in a node internals warning, and a secret can be set from a script.

  `pikku fabric secrets set NAME` prompted for the value through readline in terminal mode. On a stdin that is not a tty that promise never settles at all, so the command printed `BETTER_AUTH_SECRET value:` and then node's "Detected unsettled top-level await", naming a line of `@pikku/cli`'s own bin — under bun it simply hung. The prompt now reads the first line of stdin when there is no tty, so `echo '<value>' | pikku fabric secrets set NAME` works, and refuses with the flag to reach for (`--value`) when stdin is closed or empty. `promptConfirm` gained the same backstop, so a caller that forgets its `isTTY` gate gets a refusal instead of a hang.

  Alongside it, the places a raw stack could still reach a user:

  - The `pikku` binary formats through `formatCLIError` instead of printing `error.message`, and installs `uncaughtException` / `unhandledRejection` handlers so nothing escaping a listener or a floating promise is dumped unformatted. A `CLIError` the runner already printed is no longer printed twice.
  - The generated local and channel CLI bootstraps do the same, rather than `console.error('Fatal error:', error.message)` — which dropped the stack even when one was asked for.
  - A missing `pikku.config.json` says where it looked and what to do, as a `PikkuCLIConfigError`, which is now a `PikkuError` along with `GitError` and every remaining plain `Error` raised by a `pikku fabric` command. A directory-wide test keeps it that way.
  - `pikku dev`'s watcher and the MCP schema loader log their causes through the logger at debug level instead of `console.error(err)` over the top of the output.

  Stacks are unchanged where they are the answer: an unexpected error still keeps its frames, and `--verbose` / `PIKKU_DEBUG` still prints the stack for a deliberate one. `formatCLIError` and `wantsStackTrace` are exported from `@pikku/core/cli` so every entrypoint that can be the last thing to catch an error prints it the same way.

- dfd7019: An MCP tool reads the claims its host verified

  `PikkuHTTP` gains an `authInfo` of the new `PikkuHTTPAuthInfo`: the token,
  client and scopes a transport that already verified a bearer token hands on.
  It is strictly pass-through — nothing in pikku derives it from a request's own
  headers, because verifying a token is the host's job. A function could always
  read the `Authorization` header itself; what this adds is what the raw header
  cannot carry.

  `PikkuMCPServer`'s server factory now carries the SDK's `authInfo` onto the
  wire beside the request, so the `authInfo` a host passes to
  `createFetchHandler` reaches the tool rather than stopping at the SDK.

  `pikkuCredentialOAuth` also names itself when it provisions the platform user.
  Every other pikku plugin passes a source to `internalAdapter.createUser`, and
  better-auth refuses a `user.validateUserInfo` gate that is handed none — so an
  app with that hook configured could not link a singleton credential at all.

- dfd7019: An MCP call that needs a session is refused with an OAuth challenge

  A tool fronting a session-requiring function used to answer an unauthenticated
  caller with `200` and `isError: true`, which a client reads as a tool that
  broke rather than one it has not authenticated for — so OAuth discovery never
  began. Such a call now gets `401` with a `WWW-Authenticate: Bearer` challenge
  naming the resource metadata, and `/.well-known/oauth-protected-resource` is
  served alongside the MCP endpoint.

  The endpoint is not gated as a whole. `mcpTargetRequiresSession` reads the
  declarations the runner already enforces — a `pikkuFunc` needs a session, a
  `pikkuSessionlessFunc` needs one only where it says `auth: true` — so public
  and private tools can share one server and only the private ones are
  challenged.

  `createFetchHandler` and `createHTTPRequestHandler` take an optional `auth`
  describing what to advertise (`authorizationServers`, `scopesSupported`,
  `resourceName`), surfaced on both servers as an `mcpAuth` option. Every field
  defaults from the request, because a pikku app is usually its own
  authorization server. Both handlers now also return `ownsPath`, because the
  discovery document lives outside `mcpPath` and a host routing on the endpoint
  alone would 404 the document its own challenge points at.

- 9b978e7: A failed SSE stream reports the error in the protocol its client is parsing

  An SSE route can now declare `streamProtocol: 'agui'`, and the generated agent
  stream and resume routes do. A function that throws mid-stream then ends the
  stream with a single AG-UI `RUN_ERROR` instead of Pikku's `error`/`done` frames,
  which an AG-UI client could only surface as a Zod parse failure with the real
  message nowhere in sight.

- 1469e73: The app names which of an addon's functions reach MCP

  `wireAddon`'s `mcp` takes a list as well as `true`. `true` still offers every
  function the addon declared `mcp: true`; a list names the tools this deployment
  offers, whether or not the addon declared them, and is typed against the
  function names that addon publishes — a typo is a compile error rather than a
  tool silently missing from the menu.

## 0.12.112

### Patch Changes

- 02eeffb: fix: hot reload reads the changed source instead of a leftover compiled copy

  `pikku dev` announced `Hot-reloaded: <fn>` and kept serving the previous
  implementation whenever a `.js` from an earlier `tsc`, `pikku dist` or bundler
  run sat beside the edited `.ts` — the reloader preferred that file, and dev
  never rebuilds it. The changed source is now what runs, and the module runner
  resolves and compiles the project's own TypeScript dependencies so a helper
  edited alongside its caller reloads with it.

## 0.12.111

### Patch Changes

- 78237ac: The console shows feature flags as a launch board, and analytics events as a
  declared catalog.

  A flag's state is four fields — `enabled`, `rolloutPercent`, `declared`,
  `backed` — and none of them is the question an operator actually asks, which is
  how far this has got. The board answers that directly: every declared flag sits
  in the lane its rollout has reached, `dark` → `rolling` → `live`, with
  `attention` for the flags that are not resolving in a way anybody chose.

  Attention is evaluated before every other reading, and that ordering is the
  whole point rather than an implementation detail. A flag declared in code with
  no row in the store fails open, and it reports `enabled: true` with no rollout
  limit — byte-identical to a deliberate full launch. Read the fields in the
  obvious order and the one production-severity state on the board renders as the
  healthiest one. `groupFlagsByLane` also returns all four lanes whether or not
  they hold anything, because a board read by shape must not rearrange itself the
  moment a lane empties.

  Selecting a flag opens its controls beside the board rather than over it: the
  switch, the rollout bucket, and the subjects pinned on or off past that bucket.
  They share one surface because they are read together — "off for everyone except
  these three" is a switch and an override row, and an operator who has to leave
  one screen to see the other is the operator who turns a flag on for everybody by
  mistake. The panel tracks the open flag by name and re-reads it from the list, so
  committing a rollout moves the card and the panel together instead of leaving the
  panel describing the flag as it was before the operator changed it.

  A board whose flags come from a `FeatureFlagSource` — a provider Pikku reads but
  does not own — says so and offers no controls, rather than offering controls that
  would fail.

  The analytics screen is a catalog of what the code declares, read from build-time
  meta: the events a client may emit and the props each carries, with every prop
  rendered as the schema source text the declaration wrote. It is deliberately not
  a volume report — nothing here counts what was emitted — and saying which of the
  two it is turned out to be the only design question the screen had.

  Turning a flag on while it carries no rollout limit now asks first. That press
  is the one irreversible thing the board can do — with no bucket left to hold
  anybody back it admits everyone the flag's capabilities allow — and it used to
  be a single click on a switch. The panel also reports what a mutation is doing
  and what it refused to do: the controls it is waiting on go into a pending
  state, and a failed write raises an inline `<Alert>` rather than reverting in
  silence. The console mounts no notification provider, so the feedback is inline
  where the action is, which is the idiom the rest of the console already uses.

  `@pikku/mantine`'s theme gains four aliases, and they close a contrast defect
  that predates this board:

  ```ts
  '--mantine-color-orange-light': 'var(--app-surface-warning)',
  '--mantine-color-orange-light-color': 'var(--app-amber)',
  '--mantine-color-teal-light': 'var(--app-surface-success)',
  '--mantine-color-teal-light-color': 'var(--app-green)',
  ```

  The theme already documents two colour tiers — TEXT must clear AA, GRAPHIC only
  3:1 — and already pulls Mantine's own variables into that contract rather than
  linting call sites. What it had not covered was Mantine's _light variants_:
  `<Alert color="orange">` renders #d9480f on #ffe8cc at 3.62:1, and
  `<Badge variant="light" color="teal">` at 4.33:1, neither reachable from an
  `--app-*` token because the component never asks for one. The ramp itself is
  deliberately untouched: Mantine conflates `--mantine-color-orange-filled`
  between `c="orange"` text and a `variant="filled"` background, so darkening it
  for light-mode text would make an existing filled badge unreadable in dark mode.
  Eight pre-existing `c="orange"` call sites moved onto the amber TEXT tier in the
  same pass.

  The analytics catalog is grouped by the file that declares each event, and its
  rows are real buttons rather than table cells carrying a tabindex.

  `ShellHeaderAction` gains `loading` and `testId`, and `ActionCluster` gains a
  `measurement` flag. `ShellHeader` sizes its actions by rendering them a second
  time off-screen, and that measuring copy was carrying the same `data-testid` and
  `data-help` as the real one — so every action on a page with a collapsing header
  resolved to two elements. The flags board also moved its two header actions from
  `actionsNode` (documented as the non-collapsing escape hatch) onto the structured
  `actions` array, which is what stopped them clipping off the right edge at 400px.

- add56d2: Reading webhook deliveries no longer throws when nothing persists them.

  `WebhookService.listDeliveries` and `getDelivery` return `[]`/`null` instead of `NotImplementedError`, so the console's webhooks page shows an empty list on an app whose service only delivers. `recordAttempt` still throws — a write that goes nowhere loses the caller's data.

## 0.12.110

### Patch Changes

- 1c9a55a: Analytics can fan out to several destinations, and carry the identity an ad
  platform needs.

  `fanOutAnalytics` composes any number of destinations into one
  `AnalyticsService`, so a single-destination app never meets it and a sink is the
  same class whether it runs alone or beside three others. Destinations are
  settled rather than awaited in sequence: `flush()` runs inside the invocation,
  so a slow vendor must not add its latency to the request and a vendor that is
  down must not cost the others their events.

  Each destination takes an optional `accepts` predicate. Which events a
  destination receives is the app's policy — a product-analytics tool wants
  everything, an ad platform wants three conversions — while what an event should
  look like once it arrives is the sink's, and belongs in its mapper rather than
  in a central mapping table that would push vendor trivia into every app.

  `AnalyticsIdentity` gains `vendorIds` and `consent`. GA4 keys on a `client_id`
  from the `_ga` cookie and Meta on `fbp`/`fbc`; neither is derivable from a user
  id, so a server-side sink without them does not degrade, it sends nothing
  usable. Both are resolved server-side through an `analyticsIdentity` resolver on
  singleton services, never read from the event body — the same rule the rest of
  the identity already follows, so a crafted client call cannot attribute an event
  to someone else. `cookieAnalyticsIdentity` covers the common first-party-cookie
  case; a consent tool that packs every purpose into one encoded blob writes its
  own resolver, which is why the resolver is a function.

  A resolver returns nothing off a wire with no browser behind it, so a cron task
  and a queue worker never invent a vendor id.

  The analytics leaf re-exports the runtime, so an app reaches the whole surface
  through `#pikku/analytics` — wiring where events go sits next to declaring them,
  and splitting that across two specifiers splits one concern across two names.

  Identity the browser owns is resolved server-side, and can now be created there
  too. `cookieAnalyticsIdentity` reads GA4's `client_id` and Meta's `fbp`/`fbc`
  off first-party cookies; `mintCookie` writes one that is not there yet, which is
  what lets an app collect nothing on the page at all. Both formats are public and
  server-side minting is documented by the vendors — it is the mechanism behind
  server-side tagging, offered here as a wired resolver rather than a second
  container to operate.

  Minting is gated on consent, because writing the cookie is itself the act
  consent governs — a minter that runs before the banner is answered has already
  done the thing the send gate was meant to prevent. `composeAnalyticsIdentity`
  exists to make that expressible: resolvers run in order and each sees what the
  ones before it produced, so the reader that finds consent necessarily precedes
  the minter that needs it. Every required purpose must be granted, not any.

  `anonymousAnalyticsIdentity` fills the gap that made anonymous product analytics
  dishonest. `pikkuUserId` is derived from a session and so is absent for exactly
  the visitor it would need to identify, which left a sink choosing between
  collapsing every anonymous visitor into one shared literal and dropping the
  pre-signup funnel entirely. The id is `httpOnly` by default: no browser script
  needs it, and a cookie scripts cannot touch is not subject to the seven-day cap
  browsers place on script-set ones.

  On the client, `createAnalytics` takes an `enabled` predicate checked at each
  flush. A boolean would be captured before anyone had answered the banner, so
  accepting mid-session would never start and withdrawing would never stop.
  Refused events are discarded rather than held, so changing your mind does not
  release a backlog.

- 1c9a55a: Review fixes across the feature-flag and analytics primitives:

  - An addon function's `featureFlag:` gate now reads the consuming application's
    flag source rather than the package's own services, which never carry one.
  - A flag named `__proto__`, `constructor` or `prototype` is rejected instead of
    being silently dropped from the generated metadata.
  - Two declarations of one flag with different descriptions are a hard error,
    rather than the inspector's traversal order deciding what operators read.
  - `subjectIdOf` falls through an empty organization id to the user, instead of
    resolving to no subject and skipping every override and rollout bucket.
  - `CachedFlagSource.invalidate()` retires the in-flight read, so a webhook that
    lands mid-fetch is not answered by the pre-webhook snapshot for another TTL.
  - The generated `/feature-flags` wire resolves against the compiled fallback
    when no source is wired, so a scope-gated flag is not reported to a caller
    who cannot hold it.
  - `pruneFlags()` rechecks `declared = false` in the delete and reports only
    what it removed, so a redeclaration between the two keeps its overrides.
  - A destination's `accepts` throwing no longer costs every later sink its batch.
  - The React analytics client drops events at collection time when analytics is
    disabled, so a later consent grant cannot send what was gathered before it.
  - The React flag client keeps its map when the wire answers a non-object.
  - `KyselyAnalyticsService` mints event ids from `crypto` rather than a
    timestamp with a short random tail.

- 1c9a55a: Feature flags, declared in source and resolved from two independent booleans.

  `defineFeatureFlags` declares a flag the way `defineScopes` declares a scope —
  the inspector collects it, the CLI emits a `FeatureFlagName` union, and a
  misspelled `featureFlag:` is a type error rather than a gate that silently fails
  open.

  A flag answers two questions that are not the same question. `capable` comes
  from the session's scopes and is per-user, advisory, and protects nothing — it
  hides UI. `available` comes from one global config snapshot, is caller-blind,
  and is the only half the runner enforces: `override(subject) ?? (enabled AND
bucket)`, so "off for everyone except these three organizations" is one row, and
  a kill is one write rather than a fan-out. Authorization stays where it was, in
  the function's own `scopes:` — enforcing capability would make a flag a second
  authorization path OR-ing against them. An unavailable feature throws 503, not
  403, because the caller was allowed; the feature was not on.

  `featureFlag:` is deliberately available on sessionless functions too. It reads
  the config, not the session, so the kill switch reaches a cron task, a queue
  worker and a webhook — which is where it matters most, since nobody is watching
  a UI to notice the feature is off.

  Refresh is pull-on-demand, so the TTL is the kill-switch latency. Where that is
  too long, `invalidate()` is public: a provider's change webhook lands on an HTTP
  wiring, drops the cache, and the next request does the read. It deliberately
  does not fetch — a burst of webhooks would be N round trips, and on a serverless
  runtime the isolate that took the signal may be gone before anything reads the
  result.

  Availability fails open through three layers: a fresh read, then the last good
  cached read, then the compiled declaration. The middle layer is load-bearing —
  dropping straight to the compiled fallback on a blip would switch on every flag
  that was deliberately dark.

  Backing stores split along what they can honestly do. `FeatureFlagSource` is
  read-only (`snapshot()`) and is what a third-party provider implements;
  `FeatureFlagStore` adds the write half and is for stores Pikku owns.
  `@pikku/kysely` ships the store, with declarations synced additively — a removed
  declaration is marked undeclared, never revoked, and a sync never re-enables a
  killed flag. Third-party providers implement the read-only half in the addons
  repository, over plain `fetch` rather than a vendor SDK — those poll on a timer
  belonging to a long-lived process, which a serverless isolate cannot hold
  between requests.

  A client asks for its flags once per session rather than per flag:
  `scaffold.featureFlags` generates a `GET /feature-flags` returning every
  declared flag resolved for the caller, keyed by this app's `FeatureFlagName`.
  Generated into the app rather than shipped in an addon precisely for that union
  — an addon never sees the host's, and could only answer
  `Record<string, boolean>`. It returns `show` alone: sending `available` apart
  from `capable` would tell every visitor which features exist but are dark.

  The write half is the operator's, and lives in `@pikku/addon-admin` beside the
  scope RPCs, under a new `admin:flags` scope. `flagList` reports `writable:
false` rather than failing when flags come from a provider, because a provider's
  own UI is its operator surface and a console full of buttons that 500 is worse
  than a read-only tab. It still lists the flags: a source may report its declared
  set through `declaredFlags()`, and each row carries `backed`, false where the
  provider has never heard of a declared flag. That row is the one worth seeing —
  an absent row fails open, so a dark launch nobody created in PostHog is already
  live for everyone, and a store pikku owns can reconcile that on deploy where a
  provider cannot.

  On the client, `createFeatureFlags` fetches that map once and `useFeatureFlag`
  reads it synchronously after, through the same provider the analytics client
  hangs off. It takes a `bootstrap` map so a server-rendered page hydrates onto
  the answer it already computed: without one there is a gap in which neither
  default is right, since false hides a feature the user has and true flashes one
  they do not. A failed refresh keeps the map already on screen rather than
  relabelling every flag on a blip.

## 0.12.109

### Patch Changes

- 54138b1: Product analytics moves into core behind a `scaffold.analytics` generator.

  An app declares what it measures, and nothing else:

  ```ts
  import { defineAnalyticsEvents } from '#pikku/analytics'

  export const analyticsEvents = defineAnalyticsEvents({
    page_viewed: z.object({ path: z.string() }),
    todo_created: z.object({ priority: z.enum(['low', 'medium', 'high']) }),
  })
  ```

  The definer reaches an app through the generated `#pikku/analytics` leaf, the
  way `defineFeatureFlags` reaches it through `#pikku/scopes` — an app declares
  what it measures without importing out of core. The leaf is written on every
  run, whatever `scaffold.analytics` says: the declaration is how a project names
  what it measures, and the scaffold only decides whether an ingest wire is
  generated for it. Its path is `analyticsTypesFile`, defaulting to
  `<outDir>/analytics/pikku-analytics-types.gen.ts`. It carries the sink surface
  as well as the definer — `AnalyticsService`, `AnalyticsRecord`,
  `AnalyticsIdentity`, `AnalyticsClientContext`, `AnalyticsLog`,
  `LoggerAnalyticsService` — because writing the destination events go to is the
  other half of the same job, and both halves should come through one door.

  The name is the key, so it is never repeated as a `z.literal` inside the
  schema. Declare in as many modules as suits the project — a feature declares
  its events beside its functions — and the CLI unions them into the generated
  `/analytics` ingest and its schemas. The inspector finds the declarations the
  way it finds every other wiring, so there is no path to configure.

  Where events go is not part of the declaration. `services.analytics` is the
  request-scoped buffer a function records into, typed against the declared
  names:

  ```ts
  await analytics.record({ name: 'todo_created', priority: 'high' })
  ```

  It stamps identity, trace and wire fields from the invocation, buffers for the
  length of the call and flushes once when it ends. Identity is always
  server-side and never read from a request body, which is what makes the
  unauthenticated ingest safe to expose.

  The transport behind it is an `AnalyticsService` on singleton services — the
  one swappable slot. With none wired the runner installs
  `LoggerAnalyticsService`, so an app that turns the scaffold on can watch events
  arrive without first choosing a store; a platform injects its own through
  singleton services, and an app that wants neither sets `analyticsService` in
  its own `services.ts`, which runs last and wins. There is no process-global
  sink registry and no noop: events are never silently dropped.

  The generated wire is added to the set of scaffolds the inspector reads.
  Nothing imports it — it is a wiring, not a module anyone calls — so without
  that the route was written and never registered: no HTTP wiring, no entry in
  the fetch client, an endpoint that 404s.

  No middleware is emitted with the wire: an origin lock rejects every native
  client and is forgeable anyway, so guarding the route is the project's call.

  `name` belongs to the event, not to its props. The generated union rebuilds
  each member from the declared schema's shape and attaches the literal name
  last, so a declaration that happens to carry a `name` prop of its own cannot
  displace the discriminator the union is built on. Props schemas are typed to
  require that shape, so a schema that has none — a union, a primitive — is
  refused at the declaration rather than in generated code.

## 0.12.108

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

## 0.12.107

### Patch Changes

- b28a8c0: An addon's exposed functions get their own deployment unit

  `collectFilterNames` adds the `/rpc/:rpcName` scaffold name to every unit holding an exposed function, so that unit can serve its own `/rpc/<funcName>`. `filterInspectorState` read that same string back as "this unit is the generic dispatcher" and kept every wired addon's declaration for it, so almost every function unit imported each addon's whole package bootstrap — and the node-only modules it reaches.

  No unit retains a wired addon on the strength of a catch-all route any more. Instead the analyzer emits a unit per addon carrying that addon's exposed functions, and the unit serving `/rpc/:rpcName` dispatches to it over a service binding rather than bundling it. Granularity is per addon rather than per function because an addon publishes a single prebuilt bootstrap that registers all of its functions at once.

  `node:child_process` joins `node:fs` as a stubbed builtin: Workers have no implementation of it under any compatibility flag, and it is reached from the console addon's audit tooling.

  `DeploymentUnit` gains `dispatch`, an RPC-name → unit-name map for calls whose target unit isn't the kebab-cased RPC name. `rpc.exposed(name)` falls through to the deployment service for a namespaced name with no local metadata, and Cloudflare function units with a `dependsOn` now get a `deploymentService`, which previously only gateway units had.

## 0.12.106

### Patch Changes

- bbb9e3b: Add a `scaffold.remoteJobs` flag that generates HTTP routes an external dispatcher posts to, so a runtime holding neither a queue consumer nor a clock still runs its queue workers and scheduled tasks. The runners and the secret guard live in `@pikku/core`; the scaffold only wires them.

## 0.12.105

### Patch Changes

- 1ab831e: Fix hot reload silently keeping old code on Bun for any file importing a relative sibling.

  Inside a `pikku dev` that has been running for a while, Bun stops honouring `createRequire`'s referrer: a file importing `./sibling.js` reloads as `Cannot find module './sibling.js'` even though it resolves fine in a fresh Bun script, so the reload aborts and the process goes on serving the previous version of a function whose source has visibly changed. Bun's own resolver still answers correctly when handed the importer's directory outright, so the module runner now resolves each specifier to an absolute path before requiring it, and the referrer never has to survive the trip. Specifiers Bun's resolver declines — builtins among them — fall through unchanged, and non-Bun runtimes keep the plain `createRequire`.

## 0.12.104

### Patch Changes

- f10162a: `send()` now reports the delivery id it wrote, not only the broker's job id.

  `KyselyWebhookService.send()` returned `{ jobId }` straight from `queueService.add()`, and callers handed that to `getDelivery()`. That only worked because every queue in the test suite echoed the requested `jobId` back. A broker is free to assign its own identity — the JetStream queue returns a stream sequence — so on those the read-back looked up an id that was never written and 404'd.

  `SendWebhookResult` gains an optional `deliveryId`, which store-backed implementations always populate.

## 0.12.103

### Patch Changes

- 206dc04: `--json` now serialises the result of any command, not only the eleven that ship a renderer of their own.

  The flag swapped in the JSON renderer only when a command-specific renderer existed, so on the other 94 commands it fell through to the program's default renderer — which prints forwarded log lines and drops anything else. `pikku info functions --json` therefore exited 0 and printed no JSON at all, which reads as "this command has no output" rather than as an unsupported flag.

## 0.12.102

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

## 0.12.101

### Patch Changes

- e92e30b: Print a CLI failure as its message, not as a JS stack trace.

  Every error that reached the top of `executeCLI` was logged with `console.error('Error:', error)`, which node renders as the full stack — and prefixed it a second time, so a refusal read `Error: Error: Persona 'guest' missing guest…` above ten frames of pikku internals. A `PikkuFetchError` was worse: node inspects an error's own properties, so the whole `Response` came out with it, headers and body stream included, to say `502`.

  An expected failure — a `PikkuError`, or anything carrying `expected: true` — now prints its message alone, and a fetch failure prints `502 Bad Gateway from <url>` without touching the response. Anything else keeps its stack, because a `TypeError` with its frames removed is undiagnosable. `--verbose`/`-v`, or `PIKKU_DEBUG=1` where the flag cannot be typed, adds the stack back to an expected failure.

  The refusals behind the examples — a persona whose roles have drifted, a sign-in the stage rejected — are raised as `PikkuError` so they are classed as deliberate.

- 781797c: Drive a persona's agent turn over the SSE route. The plain `POST /rpc/agent/:name` buffers the entire run before sending a byte, so any run longer than undici's 300s headers timeout failed with `UND_ERR_HEADERS_TIMEOUT` — which is most conversational agents.
- ccab6ed: Verify a persona's roles against the app's own `getMyScopes` RPC before better-auth's `user.role`. In an app that authorizes on scopes that column is a projection — kept in step for better-auth's own admin endpoints, and absent entirely from an app that declares no such field — so a persona holding exactly what it should was refused for "roles drifted". Configurable via `rolesRpc`; `false` reads better-auth only.
- 4d0a548: Provision the declared personas from the fabric plugin instead of the server lifecycle.

  `provisionPersonas` was documented as a call an app makes from `pikkuServerLifecycle`'s `afterStart`. That hook is invoked by `pikku serve` and `pikku dev` and by nothing else — no deploy runtime calls it — so on any stage deployed to Workers or a serverless target the provisioning never ran, and every persona signed in holding no roles.

  `pikkuFabric` now takes `personas`. The operator endpoint resolves the address the caller wants to act as; a miss provisions the declaration and looks again. On a stage that already holds the persona that is one query, and the pass only runs when there is genuinely something absent to create.

  Sign-in no longer creates accounts of its own. `OperatorSignInOptions.createMissing` and `PIKKU_PERSONA_CREATE_MISSING` are gone, and an address no declaration claims stays a 404 however many times it is asked for. `provisionPersonas` is no longer exported — the plugin is the only caller.

  `pikku persona sync <environment>` is unchanged: it still reports who an environment will provision and why anyone was skipped, and still writes nothing.

## 0.12.100

### Patch Changes

- a0ed1e8: Derive a persona's session and operator paths from the mount its sign-in path names.

  Both `sessionRoles()` and the Fabric operator handshake asked for a fixed
  `/auth/…` no matter where auth was mounted. An app serving better-auth under
  `/api/auth` while keeping its RPCs at the root cannot put the mount in
  `apiUrl`, so it moves `signInPath` — and the other two stayed behind.

  For the session read that meant a 404, which returns `null`, which means "this
  stage does not report roles": every `pikku persona run` on such an app warned
  "running unverified" and lost the one thing that tells a permissions finding
  from seed drift. For the operator handshake it was worse — `HttpPersona`
  reused the _actor_ path verbatim, so an operator token was posted to the actor
  endpoint and came back as a validation error about a missing email and secret,
  which reads like a broken persona rather than a wrong URL. The browser provider
  had the same fixed default.

  All three now follow `signInPath`, and `environments[].sessionPath` in
  pikku.config.json overrides the session read for a stage that reports it
  elsewhere.

## 0.12.99

### Patch Changes

- ee9da9e: Reading an optional secret that is not set no longer makes `hasSecret` report it as set. `TypedSecretService` caches `undefined` to remember the absence, and the cache probe read that as a value.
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

- ee9da9e: the surface gate measures the surface it actually ships

  The doc-quality gate went in with ceilings of 112, 823 and 10 beside a surface
  that measured 160, 1210 and 15, so it never passed on any build. Re-baselined to
  the real measurements, and the key-documentation floor earned its way from 76%
  to 79% by documenting what a caller has to put in `defineSecret`, the gateway
  message shapes, and the scorer and judge configs.

## 0.12.98

### Patch Changes

- 80eb5c0: Remove the `addMiddleware` alias of `addTagMiddleware`.

  The CLI inspector decides what registers tag middleware by matching the call's
  identifier text, so `addMiddleware(...)` compiled, exported and registered
  nothing — no error, no warning, and the middleware simply never ran. The name
  was also the one the concept-mapping skill taught.

  `addTagMiddleware` is the newer name and the scope-matched sibling of
  `addGlobalMiddleware`; the alias was reintroduced after the rename that
  established that pair.

- 2252016: Decide whether a virtual-user run is against production from the configured
  environment rather than `NODE_ENV`.

  A deployment whose staging is a production mirror runs `NODE_ENV=production`
  there too, so the old check refused every disposition on the one environment
  they exist to be used on. `startVirtualUserRun` now takes the `environments`
  generated beside the personas and the environment this process is (`PIKKU_ENV`
  by default), which is the same signal `personaEnvironmentRefusal` already
  checks at sign-in; the generated scaffold passes them. An environment that
  cannot be resolved is treated as production. `NODE_ENV` remains the answer for
  a project that configures no environments at all.

## 0.12.97

### Patch Changes

- 8154b1c: Restore the `SecretService.getSecret` JSDoc noting its failure mode, and state the `optional` carve-out `defineSecret` already documents: a key declared `optional` resolves `undefined` when absent rather than throwing. The line was on `main` and was removed by mistake in a comment cleanup on #1411 — the PR that changes what that throw says — leaving `getSecret` the only one of the interface's methods without its documented failure mode.
- 6d9c09c: Resolve a variable's declared default instead of dropping it.

  `defineVariable` takes a schema, and a schema can carry a default — `z.enum(['https://api.github.com']).default('https://api.github.com')` is the shape most addons declare their base URL with. Nothing read it. `variables.get('GITHUB_BASE_URL')` returned `undefined` on a host that had not set it, and the `as string` at the call site hid that until a request went to `undefined/repos/...`.

  The default now resolves in `TypedVariablesService`, which is the layer that knows what was declared — `VariablesService` only knows what a host put in it. A stored value always wins; a schema with no default still resolves to `undefined`.

  `VariableStatus` gains `hasDefault`, and `getMissing()` no longer lists a variable that defaults: it has a value, just not one anybody has to supply. `isConfigured` still means what it said — that a host set it.

  For this to work the generated `TYPED_VARIABLES_META` now carries the schema as a value rather than only `z.infer`-ing its type, so the schema module is retained in the emit instead of being elided.

- 239332b: Move first-party product analytics out of application code and into the framework.

  `createAnalytics<Event>({ endpoint })` in `@pikku/react` is the buffered beacon client: it is typed against the app's own event union, flushes on an interval, on size and on `pagehide`/`visibilitychange` (via `sendBeacon`, so the abandon-point events survive unload), never surfaces a failure to the user and never retries. It also carries the delegated `data-analytics-click` listener, registered in the capture phase so a component calling `stopPropagation()` cannot silence instrumentation, and merging `data-analytics-meta` from ancestors with nearest-wins. Put the client on the Pikku instance and `usePikkuAnalytics<Event>()` reaches it from the provider, alongside `usePikkuFetch` and `usePikkuRPC`.

  `requireOrigin()` in `@pikku/core/middleware` is a server-side origin lock for any unauthed route, and is re-exported from the generated `#pikku/middleware` leaf alongside `cors`. Unlike `cors()` — which only sets response headers a non-browser client ignores — it rejects with a 403 before the function body. Comparison is exact on the parsed origin, so `https://evil-myapp.com` cannot suffix-match `myapp.com`, and a missing `Origin` is rejected because a real browser always sets one on a cross-origin-capable POST. Allowed origins default to the request's own host and can be extended with a list or a resolver over services. `isAllowedOrigin` and `toOrigin` are exported for direct unit testing.

  Together these let an app keep only its event registry and its wiring, instead of a few hundred lines of copied transport.

## 0.12.96

### Patch Changes

- 88629af: Say why a hot-reload import failed instead of only that it did.

  The dev module runner caught every failure bare and returned `null`, and the reloader turned that into a single line: `Failed to import: … (keeping old code)`. Keeping the old code is the right call, but it leaves the running process disagreeing with the file on disk, and the only symptom is a function returning stale output while the editor shows the new source — `tsc` passes, every import resolves, and there is nothing anywhere to explain it.

  `run` now returns `{ ok: true, exports }` or `{ ok: false, error }`, so the failure case cannot be read past, and the reloader prints the error's message and stack under the existing line. A failure matching pikku's own documented limitation — a file using top-level `await`, which the `cjs` emit cannot express — says so outright, because in that case nothing is wrong with the file and re-reading it will never reveal that.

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

## 0.12.95

### Patch Changes

- 1cc50ef: Queue a workflow step that names another workflow, instead of running it inside its parent.

  `dispatchStep` decided by reading `workflowQueued` off `rpc` meta, but `addWorkflow` never registers there, so a child workflow could never be queued. It always took the inline path: the parent started the child with `inline: true` and then sat in an unbounded `awaitRunEnd` poll, holding its run lock and that lock's connection until the child ended — and the child, being inline, ran its own `sleep` as a real in-process wait rather than a suspension. A parent whose child polled for fifteen minutes held two lock connections for fifteen minutes, and enough of them exhausted the lock pool and stalled every other run behind it.

  A step naming a workflow now queues whenever a queue service exists, reaching the `ChildWorkflowStartedException` path that already unwinds the parent and resumes it when the child completes. An inline parent still runs its children inline.

- a3deea4: Stop the scheduler declaring `auth: false` for every task.

  A task whose middleware sets a session runs a session-taking function, and the
  hardcoded `auth: false` made the runner log "requires a session but auth was
  explicitly disabled — use pikkuSessionlessFunc instead" on every single run.
  Nothing else changes: a task with no session still throws `MissingSessionError`
  when its function needs one.

- 2a02288: Let a virtual user run against a deployed stage.

  Until now the scaffolded run could only sign its personas in with
  `SCENARIO_ACTOR_SECRET`, which only `pikku dev` serves — so a run against a
  deployed target failed before its first turn. `runVirtualUser` now takes an
  optional short-lived Fabric operator token, handed in by whoever starts the run
  and passed through to `createPersonas` as `operator`.

  Handed in rather than fetched on demand: a stage that could ask for a token
  would be holding a credential able to mint admin sessions for itself for as long
  as the box lives. It holds one receipt, for one run, and the receipt expires. It
  is never written to the run record — only `FABRIC_OPERATOR_TOKEN` in the
  environment is read, and only as the fallback for a run nobody handed a token to.

  `HttpPersonasConfig.signInPath` now applies to the operator path too, so an app
  that mounts auth under `/api` can say so once.

  The framework's own virtual-user RPCs no longer enter a virtual user's
  catalogue. A persona whose role carries `virtualUser:*` could otherwise start
  further runs, read back every run's transcript — an adversarial run's steps are
  working exploits against the same app — and put a persona on a schedule that
  outlives it.

  The scheduled tick now runs as the platform user, and starts its runs through
  the same door a person uses.

  The scaffolded `startVirtualUserRun` RPC is gone — not the `startVirtualUserRun`
  helper `@pikku/core/virtual-user` now exports, which is the shared record-writer
  `runVirtualUser` calls. The RPC existed only so the tick could record a run
  without holding a session, which meant the persona checks, the
  production-disposition rule and the record lived in two places that would
  eventually disagree. The tick calls `runVirtualUser` over RPC instead, and the
  scaffold emits `virtualUserPlatformSession` to give it an identity:

  ```ts
  wireScheduler({
    name: 'virtualUsers',
    schedule: '0 * * * *',
    middleware: [virtualUserPlatformSession],
    func: tickVirtualUserSchedules,
  })
  ```

  `pikku-platform` is the platform's own principal and already exists for exactly
  this — a reserved user row created with no credential account of any kind, so no
  sign-in method can resolve it, and one the user directory already filters out, so
  unlike a seeded service account it costs no phantom member in any list, seat
  count or bill.

  The middleware is attached to the task rather than declared as tag middleware
  over `/rpc`, which cannot set a session at all: `runScheduledTask` builds its
  wire with a `sessionService`, so the session set here is the one the function is
  frozen with. A tick wired without it is refused for want of a session, and one
  carrying the wrong scope is refused on `virtualUser:run` — both now covered by
  tests.

  A Fabric operator can now actually start the run it signs in to start.

  `fabric()` granted its operator row `admin` and nothing else. `admin` is this
  package's own root — pikku's parent-grant rule walks down from a root that is
  held, and the virtual-user scaffold declares `virtualUser` as a root of its own
  precisely so a role can carry `virtualUser:run` without also implying
  administration. So the operator was refused by `runVirtualUser`, the one
  function the operator sign-in exists to reach.

  The operator is now granted the roots in `OPERATOR_SCOPE_ROOTS`
  (`admin`, `virtualUser`) rather than a bare `admin`. Listed rather than
  collapsed to `*`, which would make every operator a superuser on every app for
  the sake of one function: an operator still holds nothing in the application's
  own domain, and a root the app never declared is skipped rather than stored.

  The grant is also re-checked on every operator sign-in instead of only when the
  row is created. It is deliberately logged rather than thrown, so a single
  failure used to leave that operator permanently unprivileged with nothing to
  retry it, and a root added to the set later would never have reached the
  operators that already existed.

  The scaffolds no longer keep their logic inside the CLI's template strings.

  Code written as text inside a template literal is never compiled, never linted,
  and testable only by matching the source the CLI emits — so a dead branch or a
  duplicated loop survives there indefinitely. Five scaffolds were carrying real
  logic that way, and it now lives in `@pikku/core` alongside the types it uses,
  leaving each serializer to emit only what is genuinely per-application.

  - **virtual-user** — 677 lines: the run driver, the persona and disposition
    rules, the schedule writer and the serializers, now
    `@pikku/core/virtual-user`. The guarantee that an operator token never
    reaches the run record used to be a regex over emitted text; it is now
    structural, because `startVirtualUserRun` has no parameter to pass one to.
  - **workflow** — the two status streams were an ~80-line poll loop each,
    identical apart from three fields, now one `streamWorkflowRunStatus` told
    whether to be detailed. Fixes three latent bugs both copies shared: a
    `setInterval(async …)` whose poll threw produced an unhandled rejection; a
    poll that threw left the channel open rather than ending the stream; and the
    interval fired whether or not the previous poll had returned, so a slow store
    put two polls in flight and sent the init frame twice.
  - **emails** — ~190 lines of HTML escaping, trusted-root allowlist and
    single-pass substitution, now `renderEmail` in `@pikku/core/services`. This
    was the security-sensitive one, and compiling it surfaced a bug the template
    string had been hiding: `{{ content }}` was written unescaped in every render
    rather than only in the layout it is the slot for, so a caller passing
    `data.content` to a template that named it got raw HTML out. Nested lookups
    also used `in`, which walks the prototype chain; nothing inherited actually
    reached the output — every step past a prototype hit lands on a function,
    which is neither traversed nor written — so that one is a closed door rather
    than a fixed leak.
  - **agent** — both callers built the same options object; now
    `agentCallOptions`, typed against `AgentInput` rather than a second copy of
    its shape.
  - **console** — two branches that could only survive uncompiled: a catch block
    identical to its try, and an if/else whose arms were the same call.

  Behaviour is unchanged throughout, and the emitted modules are the same modules
  — the emails scaffold's ten escaping tests pass untouched through core. The five
  serializers shrink from 1,936 lines to 1,281, and what they used to emit is now
  covered by 75 tests that run the code rather than by regexes over the text.

## 0.12.94

### Patch Changes

- 0b1bf53: Provision the app a persona signs into as a grant, not just a declaration.

  `CorePersona.app` decided where a browser run navigated and nothing else, so
  "which frontend may this person reach" was a fact only the test runner held and
  the deployment could not enforce. It is now a scope: the CLI derives an `app`
  tree from the apps the personas name, and `provisionPersonas` grants
  `app:<name>` alongside the roles.

  Carried as a scope rather than a per-app column so it resolves at the session
  boundary like every other grant — revocable at runtime from the console, not
  inherited by a restricted API key, and one query for which apps a user may
  reach instead of a migration per frontend. A single-frontend product declares
  nothing and is unaffected.

  `app` is reserved as a scope root: a `defineScope` call that also declares it
  now fails the build rather than shadowing the derived tree.

## 0.12.93

### Patch Changes

- 4058c3a: `addFunction` accepts a config carrying its schemas. It typed the parameter with
  two type arguments where the schema-carrying overloads of
  `CorePikkuFunctionConfig` need five, so every generated scenario registration
  failed to typecheck — invisible until a real project was compiled in CI.
- 4058c3a: authBearer, authCookie and authAPIKey now come from `#pikku/middleware`, so nothing needs `@pikku/core`
- 4058c3a: `pikku doc` takes several topics at once, so an agent that needs two exports
  spends one round-trip rather than two.

  A variadic positional validated at runtime but not in the types: `[files...]`
  resolved to a key literally named `files...`, so declaring one was a type error.

- 4058c3a: `pikku doc` keeps a door screen to a door: exports, what each is for, and either
  its signature or a pointer to its keys — never the keys themselves. `#pikku/function`
  was 9.4k tokens and is now under 1k.

  Error classes carry their registered HTTP status again. The scrape read only the
  program, and a surveyed project consumes pikku as `.d.ts`, which has no statements —
  so all 49 came back bare.

- 4058c3a: Give every export `pikku doc` lists a line saying what it is for, and gate it at zero
- 4058c3a: Point the doc's examples at real template source instead of restating it. An `@example snippet: name` names a `// @snippet start name` region in `templates/functions` or `templates/function-addon`, and the surface build resolves it — so every example the doc shows is code that compiled, and renaming an option breaks the build rather than the docs. `wireHTTP`, `wireChannel`, `wireScheduler`, `wireQueueWorker`, `defineSecret`, `defineVariable` and `addError` now carry one.
- 114c079: Answer 401, not 403, when a function requires a session and no session exists.

  `MissingSessionError` has been in the error table at 401 since forever and was never thrown — the runner threw `ForbiddenError('Authentication required')` instead, so "you are not signed in" and "you are signed in but not allowed" both came back 403. The two mean opposite things to a client: the first is worth retrying after re-authenticating, the second never is.

  That made pikku's own recovery unreachable. `HttpPersona` re-logs-in once on a 401 mid-run, for exactly the case its comment describes — a long run outliving its session. Against a stage using `betterAuthStatelessSession`, the signed cookie cache expires on the app's `cookieCache.maxAge` (5 minutes is the common setting), and from that moment every RPC in the run failed with 403 "Authentication required" while the retry watched for a 401 that could never arrive. A 32-minute scenario run failed everything after its first five minutes.

  Permission and scope denials are untouched and stay 403.

- 4450b2a: Name the missing key when a secret is not found.

  Every `SecretService` threw a bare `Requested secret not found`. In a deployed
  runtime the stack is minified, so the message was the only evidence there was —
  and it identified neither the key nor the service. Each implementation now names
  the key it looked for; the better-auth middlewares that skip on an absent secret
  match the prefix through one shared predicate instead of the whole string.

- 4058c3a: Every `@example` in the public surface now names a snippet from `examples/online-shop`,
  and `@pikku/cli` ships the regions themselves as `snippets.json` beside `surface.json`.

  One running application is the only source: the code a reader is shown is code that
  compiles, migrates and passes `pikku` in CI, and it cannot drift from the API it
  illustrates. 80 of the 85 app-entrypoint callables now carry an example, up from 34.

- 4058c3a: Say what each wiring key is for, and gate it so it stays said

  The public surface doc listed keys as a name and a type. `schedule: string`
  is a shape; what a caller needs is that it wants a cron expression. Written
  as JSDoc where the type is declared, it reaches `pikku doc`, the IDE and the
  console at once — 31% of keys carried one, now 64%.

  `CoreHTTPFunctionWiring` was six near-identical union branches, so its keys
  could not be documented once. It is now a shared object intersected with the
  two unions that are genuinely correlated: `auth` with the kind of function it
  admits, and the method with `sse` and `query`.

  A test reads the shipped surface and holds three numbers: keys that say what
  they are for can only go up, and references to a `Core*` internal or to a type
  the doc never describes can only go down.

  Drops `eventChannel` from HTTP wirings and `graph` from triggers; nothing read
  either.

## 0.12.92

### Patch Changes

- b521f1b: Resolve the persona to impersonate during the fabric operator sign-in.

  `POST /sign-in/fabric` now takes an optional
  `actAs: { email, name?, create?, role? }`
  and returns `actAs: { userId }` — the stage's own id for that address, looked up
  before creating and created only when asked.

  It has to happen there. Impersonation names a user id, a persona only knows an
  email, and since better-auth's `admin()` plugin was dropped no HTTP endpoint
  lists users — so the two calls the scenario runner made to resolve one
  (`/auth/admin/list-users`, then `/auth/admin/create-user`) had nothing left to
  reach and every deployed persona failed with `YOU_ARE_NOT_ALLOWED_TO_LIST_USERS`.
  The adapter is already in hand on the sign-in request and the operator token has
  already been verified, so the lookup is free and gated by the same check that
  mints the session.

  A created row gets a `role` only when the caller names one. pikku has no `role`
  column of its own any more, but an app may still run better-auth's `admin()`
  plugin and constrain that column, so the persona's first role is passed through
  for those.

  `OperatorSignInOptions.adminPath` is removed; nothing points at it any more.

  A Fabric operator row now also satisfies the default impersonation gate.
  `fabric()` grants the `admin` scope only when handed a `ScopeService`, and no
  app template wires one — so the operator signed in holding nothing and every
  impersonated request fell back to the operator's own session. The `fabric`
  column is written by nothing but that sign-in, after an RS256 verification
  against the stage's public key, so the row's existence is the authorization.
  The scope half of the gate still fails closed.

## 0.12.91

### Patch Changes

- 09aff02: Let personas run against a deployed stage.

  A persona could only ever sign in through the actor plugin, which is
  passwordless and therefore a local-development mechanism — so the scenario
  suite had no way to reach staging or production, including the parts of it
  that never assert anything about a logged-in user.

  `HttpPersonasConfig` now takes `operator` as an alternative to `secret`. Given
  Fabric operator credentials, a persona signs in at `/auth/sign-in/fabric` and
  acts as its account through the `x-pikku-impersonate-user-id` header, which is
  gated on the umbrella `admin` scope rather than `user.role`. Nothing on the
  deployed side holds a test credential: the stage verifies operator tokens and
  cannot mint them.

  Provisioning stays opt-in (`createMissing`), so pointing a run at a live
  environment never quietly writes user rows into it.

## 0.12.90

### Patch Changes

- 3c0012c: Gate console agent-thread reads and deletes on thread ownership, claim MongoDB workflow steps atomically, and reach the deployment fallback from `rpcWithWire`

  `getAgentThreadMessages` and `deleteAgentThread` in the console addon took a
  caller-supplied `threadId` straight to storage, while their siblings
  `getAgentThreads` and `getAgentThreadRuns` already filtered to what the session
  owns. Both now carry an `isThreadOwner` permission: an admin reaches any thread,
  everyone else only their own, and a missing thread is refused rather than 404'd
  so it is indistinguishable from someone else's.

  `MongoDBWorkflowService` claimed a step by reading its status and then writing
  it, under a `withStepLock` that is a pass-through — so two dispatches racing for
  the same step could both proceed and run a side-effecting step twice. The claim
  is now a single status-guarded update, atomic on one document.

  `rpcWithWire` threw `RPCNotFoundError` for any unresolved namespaced call
  instead of falling through to the deployment service, so a namespaced RPC that
  `rpc()` would have dispatched remotely failed when called with an explicit wire.

- 05e47cf: fix(personas): sign a persona in before it converses, not after a 401

  `HttpPersona.converse` left authentication to `postAgent`'s 401-retry, which
  only fires on a route that refuses an anonymous caller. An agent route wired
  without `auth: true` never refuses one: turn one is accepted and the thread is
  minted under a fresh anonymous id, turn two arrives under a different anonymous
  id, and the persona is told the thread belongs to somebody else — intermittently,
  because it depends on which turn the retry happened to run on.

  The persona now logs in before the first turn if it has not already. A persona
  is a declared account with real credentials in every case, so there was never a
  run where conversing as nobody was what was wanted; the sign-in is the same one
  `call` has always done, just no longer conditional on the server pushing back.

- cfd364a: Remove the last `@pikku/core/ecosystem` references and guard against new ones

  `@pikku/kysely`'s workflow-service test still imported `StepState` from
  `@pikku/core/ecosystem/workflow`, a subpath that no longer exists in
  `@pikku/core`'s `exports`. Nothing caught it: the import is type-only, so tsx
  erases it before it can fail at runtime, and the package tsconfig excludes
  `**/*.test.ts`, so `yarn tsc` never saw it either. It now imports from
  `@pikku/core/workflow`.

  A new guard test in `@pikku/core` scans the repository for the dead specifier
  and fails if one comes back, so the next stale import is a red test rather than
  a silent `any`.

- 05e47cf: fix(virtual-user): offer agents under the name the server can resolve

  `reachableAgents` named each offered agent `agent.name ?? id`, where `id` is the
  key the agent is registered under and `agent.name` is the display label from its
  config. Those are the same string only by coincidence. `addAgent` stores the
  export's own name and `resolveAgent` looks the call up by it, so an agent
  exported as `adminAgent` and declaring `name: 'admin-agent'` was advertised to a
  virtual user as `admin-agent` — a name nothing has ever registered. The persona
  took the offer on its first turn, the stage answered
  `500 AI agent not found: admin-agent`, and the run died there. Every fixture in
  the tests happened to use one string for both, so nothing caught it.

  The offered name is now always the registration key. `AgentReachability.name` is
  gone rather than ignored, so there is no longer a display label sitting in the
  shape inviting the same mistake.

- 05e47cf: feat(virtual-user): keep the transcript a run already produced

  The engine returns `intents` and `steps` on every run — what the user set out
  to do, and every turn it took getting there — and `VirtualUserRunOutcome` kept
  neither. The record held counts and findings, so the one question anybody
  actually asks of a completed run ("what did it _do_?") had no answer anywhere,
  even though the answer had been computed and thrown away a moment earlier.

  `VirtualUserRunOutcome` now carries both, and `VirtualUserRunStore` gains a
  `steps(runId, options?)` read. Intents ride on the run record: there are a
  handful of them and every read of the run wants them. Steps get their own
  `virtualUserRunStep` table, because a run at a 500-step budget carries more
  transcript than every other column together and `list()` would pay for it on
  every row.

  Three things the kysely store had to get right, all of them driver differences
  rather than design:

  - steps are inserted in chunks of 50, because a bare sqlite driver binds at
    most 999 variables per statement and ten columns times a 500-step budget is
    five thousand — an un-chunked insert fails on long runs, which are the
    interesting ones;
  - `ok` is stored as 0 or 1, since a bare driver cannot bind a boolean at all
    and `SerializePlugin` is not installed everywhere;
  - `response` is stored JSON-encoded, because a truncated API response usually
    starts with a brace and `SerializePlugin` would otherwise read it back as an
    object rather than the string the engine saw.

  Completing a run that does not exist no longer writes steps: there is no
  foreign key to refuse them and nothing would ever read or reap them.

  **This adds a table to the `virtualUser` schema**, and the runtime creates
  nothing: a database that already has `virtualUserRun` gets the store's own
  refusal at startup until `pikku db generate` writes the migration and
  `pikku db migrate` applies it. Landing it now costs nothing, because
  `scaffold.virtualUser` is not yet switched on anywhere.

- 05e47cf: feat(virtual-user): put each persona on its own clock

  A budget says where one run stops. Nothing said how often a persona should use
  the application, so in practice each one ran whenever somebody remembered — and
  what actually tells you about a product is the same user coming back over a
  fortnight.

  Each persona now gets a row rather than a bigger budget. `virtualUserSchedule`
  holds `enabled`, the disposition and goals to run with, an interval **range**,
  and `nextRunAt`. `tickVirtualUserSchedules` acts on whichever rows are due:

  ```ts
  wireScheduler({
    name: 'virtualUsers',
    schedule: '0 * * * *',
    func: tickVirtualUserSchedules,
  })
  ```

  The tick is generated and wired by nobody, deliberately. A scaffolded
  `wireScheduler` would start spending an application's model budget the moment
  somebody ran `pikku all`, on a host that may not run schedulers at all. Tick
  resolution bounds how late a due persona is, never how often it runs.

  Three things it does that are easy to leave out:

  - The next due time is written **before** the run is dispatched, so a tick that
    dies halfway cannot hand the same persona to the next one. A dispatch that
    throws waits a full interval instead of retrying every minute for a week.
    That write is a compare-and-set against the `nextRunAt` the tick read, so it
    is also how a tick _wins_ the persona: two processes on the same cron see the
    same due row, and only the one whose claim lands dispatches.
  - A persona whose previous run is still `running` is skipped, not queued. Two
    copies of the same user acting at once is a different test, and its findings
    do not reproduce.
  - A run still `running` after two hours is failed. Without that, one restart
    mid-run blocks that persona's schedule permanently — which is where the
    stranded-record cost of not using a queue finally gets paid.

  Reschedule-on-completion was the other candidate and is worse in exactly one
  way, fatally: a crash between finishing and scheduling ends the persona forever,
  and the evidence is an absence.

  New: `VirtualUserScheduleStore` in core (with the tick, `isDue` and `nextRunAt`
  as pure functions), `KyselyVirtualUserScheduleStore` and its own schema —
  its own rather than a third table in `virtualUserSchema`, and owned by its own
  store, so a project that records runs and never wants them unattended carries no
  cadence table. `scaffold.virtualUser` gains `setVirtualUserSchedule`,
  `listVirtualUserSchedules` and the tick, behind a new `virtualUser:schedule`
  scope: starting a run spends money once with a caller watching, while writing a
  schedule spends it repeatedly with nobody there.

  The console's Virtual Users screen gains a **Run now** button beside a persona's
  run history, gated on `pikku:console:virtualUsers:run`. It dispatches the
  project's own `runVirtualUser` rather than starting a run itself, so a run the
  application would refuse — an acted-upon persona, a non-accountable disposition
  in production — is still refused.

## 0.12.89

### Patch Changes

- 32616af: Carry the trace id across a remote RPC hop

  `ContextAwareRPCService` sent the wire's trace id as `x-trace-id`, but the HTTP
  runner on the receiving end reads `x-request-id` — the header every other sender
  uses, including `buildRemoteHeaders`, which every deployment service goes
  through. The receiving side therefore ignored the incoming id and generated a
  fresh one, so a trace broke at each remote RPC boundary instead of spanning it.
  Remote RPC now sends `x-request-id` too.

- 6848cd9: fix(workflow): back off the stalled-run sweep, and skip runs that cannot move

  `sweepUndispatchedSteps` has always consulted a per-run backoff so a genuine
  queue backlog is not amplified by a tick that keeps firing at the steps the
  backlog is already delaying. `sweepStalledRuns` — its sibling, doing the same
  re-drive through the same orchestrator queue — had none, and re-resumed every
  stalled run on every tick. A resume does not clear whatever wedged a run, so
  the same runs came back on the next tick and the next: in production seven
  permanently stuck runs refilled a purged orchestrator queue at seven messages a
  minute, and a backlog of six thousand could never drain because each pass added
  work the previous pass had not finished. It now takes the same backoff, and
  both sweeps share one instance — the record belongs to the re-drive, not to the
  signal that asked for it, so a run the relay nudged a moment ago is not nudged
  again by the sweep.

  `runWorkflowJob` also now returns immediately for a run in a terminal state
  instead of taking the run lock and replaying the workflow body. The orchestrator
  queue is at-least-once and the relay re-dispatches on purpose, so a message for
  a run that already settled is routine — and replaying one could park the body on
  a wait that nothing would ever satisfy, holding the run lock, and the pooled
  connection under it, until something external gave up. `suspended` is
  deliberately not included: it ends a pass, not the run.

## 0.12.88

### Patch Changes

- 4712e73: fix: collect working memory from a delegate-mode parent agent

  A delegating parent's `text-delta` events were dropped at the outermost output
  channel, above the working-memory hook, so every `<working_memory>` block it
  wrote from its first hand-off onward was discarded before anything could read
  it. The parent's text is now routed through the working-memory hook and into a
  sink instead of being dropped outright, so the blocks are collected while the
  client, the thread history and user channel middleware still see nothing.

  The resume path built no delegate filter at all and streamed a delegating
  parent's text to the client after an approval; it now suppresses text the same
  way the initial path does.

  The AI SDK rejects a system message inside `messages` outright, so the working
  memory prompt the framework injects as one failed every run that enabled
  working memory at all. The runner now lifts system messages onto the `system`
  option, after the agent's own instructions.

- 082403f: fix(agent): make working-memory array semantics explicit

  `deepMergeWorkingMemory` replaced arrays wholesale as a side effect of its
  object-recursion guard, so nothing in the code said whether that was the
  contract or an accident. The merge now handles arrays in an explicit,
  documented branch. Replace is kept over append: the full state is echoed back
  every turn, so appending would duplicate every item whenever the model re-emitted
  the array.

  `buildWorkingMemoryPrompt` now states that contract to the model rather than
  leaving "only include changed fields" to be read as permission to send a partial
  array. This is defensive: measured against `gpt-4.1-mini` the wording changes
  nothing, because that model already re-emits the whole list. It is there for
  models that do not.

## 0.12.87

### Patch Changes

- 9687ad1: fix: hand agent middleware the singleton services its type promises

  `PikkuAgentMiddlewareHooks` typed its `services` parameter as the project's full
  wire `Services`, while every runtime call site has only ever passed the singleton
  services. A middleware that destructured a wire service typechecked and silently
  received `undefined`.

  The hooks are now bounded by `CoreSingletonServices` in core, and the generated
  `pikkuAgentMiddleware` defaults to `WiredSingletonServices` like the other
  middleware definers. Nothing changes at runtime: agent middleware hooks a _run_,
  and a run is not a request — it can start from a scheduler or a workflow with no
  wire behind it. A tool the run calls is an ordinary function call and still gets
  its own wire services through `runPikkuFunc`.

- 2d21628: fix(kysely): claim a workflow step atomically in every SQL dialect

  The workflow engine's "atomic claim" was a read-then-write guarded by
  `withStepLock`, and `@pikku/kysely` inherited a silent pass-through for that
  lock — so on every dialect but Postgres and MySQL a redelivered queue job could
  claim a step another dispatch was already running, executing a side-effecting
  step twice.

  `@pikku/kysely` now claims the step with a status-guarded `UPDATE` and reads the
  affected-row count, which is atomic in every SQL dialect without an
  advisory-lock primitive. Relay redispatch is enabled for all Kysely dialects as
  a result, not just Postgres and MySQL.

- 985b87b: Follow through on the variable `required` → `optional` rename: regenerate the
  core API report and update the inspector's `defineVariable` gating-flag test,
  both of which #1369 left describing the deleted `required` flag.
- 3a83f85: Stop re-exporting package internals through entry points

  66 names reached consumers only because an `export *` in an entry point swept
  them up. Each one is referenced solely inside its own package, so the star is
  now an explicit named re-export listing what is genuinely public. The
  declarations themselves are untouched — this narrows the entry point, not the
  module.

## 0.12.86

### Patch Changes

- 5a1a962: cors: stop naming the first allowlist entry for a disallowed origin, and add jsonb binding helpers

  `cors()` with an array `origin` used to fall back to `origin[0]` whenever the
  request origin was not in the allowlist, so every response carried a
  valid-looking `Access-Control-Allow-Origin` naming an origin the caller was not.
  Browsers still blocked the request, but as an origin _mismatch_ rather than
  "origin not allowed", and `curl` showed the same fixed origin for every request
  including bogus ones — which sent people debugging the wrong layer. A request
  origin that is not on the list now gets no `Access-Control-Allow-Origin` and no
  `Access-Control-Allow-Credentials` at all, plus a debug-level log naming the
  rejected origin. A request with no `Origin` header is not a cross-origin request
  and likewise no longer receives a fabricated one. Wildcard and single-string
  `origin` behaviour is unchanged.

  `@pikku/kysely-postgres` now exports `jsonbText`, `jsonbValue` and `jsonbMerge`.
  postgres.js infers a bound parameter's type from the cast that follows it and
  JSON-encodes anything it believes is jsonb, so a hand-written
  ``sql`coalesce(...) || ${JSON.stringify(patch)}::jsonb` `` arrives
  double-encoded and merges into a two-element array instead of an object. The
  helpers route the value through an intermediate `::text` cast, which is correct
  on every driver.

## 0.12.85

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

- 375c1ff: A `ref()`-wired addon route now reads the function's schemas, services and permissions from the addon's package rather than the consuming app's.

  Resolving a namespaced target by namespace re-pointed the function's config and metadata into the addon's package state but left every other package-scoped lookup on the wire's package. The addon registers `SignDataInput` under its own package, so the runner looked it up under `main`, and the route answered 500 for every input it was given — along with the addon's package singleton services, which is what left its credentials unreachable.

  The wiring itself is still the consuming app's, so middleware, addon tags, addon auth and addon scopes keep resolving against the app: those read the declarations the app made about the addon, and moving them would put back the unrun credential and session middleware that resolving by namespace was introduced to fix.

- 02a70cd: fix(core): a scenario assertion is attempted once, not six times

  `given`, `when` and `then` already opted out of the workflow-wide retry
  default, with a comment saying why: retrying a failed assertion is the wrong
  behaviour for a test primitive. The `expect*` family did not. It passed its
  options straight through to the step engine and inherited
  `DEFAULT_STEP_RETRIES`, so every `expectError`, `expectService`,
  `expectEventually` and `expectScore` got six attempts.

  What that buys is not resilience:

  - `expectError` re-invokes the RPC it is asserting against, five more times,
    after it has already done the thing it was not supposed to do.
  - `expectEventually` restarts a poll that has already spent its own `within`
    deadline, so a 30s bound is really 3 minutes.
  - `expectScore` re-runs an LLM judge until a grade lands inside the band. That
    is the one that found this: a judge scored a deliberately useless answer a
    full 1, and the scenario went green on the next attempt.

  An assertion now defaults to `retries: 0` like every other scenario step, and
  a caller that genuinely wants attempts still asks for them. The unit tests for
  these helpers had each been passing `retries: 0` by hand to make a failure fail
  promptly; those workarounds are gone.

  A scenario that was only passing because an assertion was retried will now
  report it.

- aeef159: fix(cli): let commands that seed a project run outside one

  Every `pikku` invocation loaded `pikku.config.json` before the command was
  dispatched — `createConfig` in the CLI's service factory called
  `getPikkuCLIConfig` unconditionally. In a directory that is not a Pikku project
  the upward search stops at the repo root and throws `Config file
pikku.config.json not found`, so the command never ran. That is right for
  commands that read a project, and wrong for `pikku skills install`, whose entire
  job is to write agent skills into a repo that has no Pikku config yet. The
  command needed the thing it exists to precede.

  `executeCLI` now passes the resolved command path to `createConfig`, and the CLI
  treats `skills` as config-free: it still uses a project config when one is there,
  so behaviour inside a project is unchanged, and falls back to an empty config
  when there is none. Commands that read a project are untouched and still refuse
  to run without one.

  Also stops a lie in the failure path. A config that was found but could not be
  loaded — a missing field tripping the resolver, malformed JSON — was reported as
  `Config file not found: <path>`, naming a file that was sitting right there and
  sending the reader to look for it. It now reads `Failed to load config file`.

- a281de6: A CLI option's type now drives how it is parsed, and it comes from the command function's input schema rather than a second hand-written declaration.

  `CLIOption` gains `type?: 'string' | 'number' | 'boolean' | 'string[]'` (replacing the never-honoured `array` flag). Declared, it wins over whatever the schema says; left unset, the parser reads the type off the command function's input schema — the same schema the function is validated against — falling back to `default` and then to `'string'`. A `'string[]'` option consumes one token and splits it on commas; every other non-boolean option consumes the next token verbatim, so values that begin with `-` (base64url tokens, negative numbers, dash-leading name patterns) parse correctly. A boolean option is a flag: it consumes the next token only when that token is an explicit literal (`true`/`false`/`1`/`0`/`yes`/`no`), so `--watch false` still turns a default-on flag off instead of leaving `false` behind as a positional.

  Because the schema is now what types an option, `pikku serve --console --port 4077` no longer reads `--port` as the value of `--console`, and a numeric option arrives as a number instead of a string. An explicit `type` is mostly needed for options that belong to no function input — the `pikku all` filters, which the config factory reads straight off the CLI data, are declared `string[]`, and the CLI's ad-hoc `parseCommaSeparated` normalisation is gone.

  An array option takes either one comma list or the flag repeated. It never consumes more than one token, because `--tags alpha beta` cannot be told apart from an option followed by a positional; the stray token is reported as an unexpected argument rather than dropped.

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

- 02a70cd: fix(core): a denied tool call still reads as denied after a reload

  The result stored for a denied approval was a bare sentence written for the
  model. A client has no way to tell that apart from a tool that succeeded and
  returned prose, so it could only show the denial from what it had just done
  itself — the optimistic `{ approved: false }` it writes when the deny button is
  clicked. The moment the thread re-rendered from storage, that local knowledge
  was gone and the denied call came back as a successful one, green badge and all.
  In a delegated run, where the parent keeps streaming after the denial, this was
  the only state a user ever saw.

  The stored and streamed result now carries `approved: false` alongside the same
  sentence, so the denial survives the round trip and both readers get what they
  need. The action was never actually performed in either case; only the reporting
  of it was wrong.

- 786dae5: Bump every dependency whose latest release is a major across the monorepo, and
  port the code the majors broke: `cookie` 2's `parseCookie`/`stringifySetCookie`
  API in `@pikku/core` and the three runtime HTTP adapters, and assistant-ui 0.15's
  store client in `@pikku/assistant-ui`.
- 6eef0a0: Bump every dependency to its latest compatible minor/patch across the monorepo.
- 3561d67: feat(graph): per-item `forEach` fanout for declarative workflow graphs

  A graph node can now run once per element of an upstream array:

  ```ts
  postVideo: {
    forEach: 'getMyVideo',              // or (ref) => ref('getMyVideo', 'rows')
    mode: 'sequential',                 // optional, defaults to 'parallel'
    input: (ref, template, $item) => ({ url: $item('URL VIDEO') }),
  }
  ```

  Each element runs as its own step instance (`postVideo[0]`, `postVideo[1]`, …)
  and the node's result is the ordered array of per-item results, so a fanned node
  chains straight into another `forEach`. Downstream nodes wait for every item. A
  non-array source fails the run loudly instead of coercing.

  The change is additive: `forEach` and `mode` are new optional node fields, and
  `$item` is appended after `template` so existing `input: (ref) => …` and
  `input: (ref, template) => …` nodes are unchanged.

- a91c433: HTTP routes wired with `ref('ns:fn')` now record the addon function id as their own `pikkuFuncId`, the same way the CLI and channel wirings already do, instead of minting a per-route wrapper function and linking it back through `refTarget`. The `refTarget` field is gone from `HTTPWiringMeta`, and the runtime resolves a namespaced route function against the addon package's own metadata.
- 02a70cd: fix(core): a judge grades the run, not just the sentence it ended with

  The prompt built for an LLM judge carried the user's question, the agent's
  answer and, for a reference-based judge, the answer key — but never the tool
  calls, although `ScorerInput` has always carried them and heuristic scorers
  read them.

  An answer produced from a tool and the same sentence invented by the model are
  identical in the output alone; they differ only in what the run did to get
  there. Asked to grade a todo agent that had just listed the user's todos
  correctly, a judge given only the answer called it "a plausible-looking list"
  that "offers no real access to your actual list, making it effectively a guess",
  and scored 0.2 what it scored 1 on other runs with near-identical answers. It
  was applying its rubric correctly to the evidence it had; the evidence was the
  problem.

  The default prompt now names the tools the run called, and marks the ones that
  failed. `pikkuAgentJudge` takes a `toolCalls` option for how much of the
  trajectory to disclose:

  - `names` (default) — which tools ran and which failed. No arguments, no
    results, no error text. Enough to settle whether the run had real access,
    which is what the 0.2 was doubting.
  - `full` — arguments and results too, truncated so one fat result cannot crowd
    the answer out of the judge's context. For a judge that grades the answer
    _against_ what the tool returned.
  - `off` — no trajectory at all.

  A judge is a third-party model, and a tool's arguments and results are the most
  sensitive thing a run touches, so the default discloses the least that fixes
  the bug. Output middleware still has its pass first either way: a scorer sees
  the post-middleware snapshot, so anything a `modifyOutput` redacted is already
  gone before `toolCalls` is consulted.

  A run that called nothing gets no section rather than an empty one, and a
  scorer supplying its own `prompt` is unaffected. `ScorerJudgeConfig.toolCalls`
  is required — `pikkuAgentJudge` resolves the default, so only code building
  that type by hand is affected.

- 9537f74: Every definer an app calls is now reachable through its `#pikku` leaf.

  `defineCredential` had no generated door, so a credential file had to name
  `@pikku/core/credential` directly — the one import in an otherwise
  `#pikku`-only wiring that reached past the leaf. It is now generated into the
  project's own `.pikku` alongside `defineSecret`, `defineVariable` and
  `defineScope`, and `cors` joins the names the `#pikku/http` leaf carries.

  A leaf index re-exports every entry file the leaf has rather than only the
  first, so the definer and the typed service map are both reachable through
  `#pikku/<leaf>` instead of one of them being left behind a relative path into
  `.pikku`.

  The definition types are also generated before the leaf indexes are written,
  not after. They read only `config`, so nothing held them back to the inspected
  pass, and running them there left the first codegen after an upgrade with a
  `#pikku/credentials` that resolved but was missing `defineCredential`.

- 2b57ca8: A persona can name the `app` they sign into, and a browser run takes a url per app (`--app-url <app>=<url>`, or `appUrls` on the environment). Each actor's browser context navigates against its own app's base, so a product that is more than one frontend can be proved in one run — including a scenario that crosses from one app to the other. A run whose personas name an app nobody gave a url for is refused rather than browsing the wrong app's pages.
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

- 83683a0: Give the scenario test surface its own `#pikku/scenario` entry

  Scenario files are app code, so they belong inside the generated alias — but
  they are a distinct surface from wiring, and folding ~11 test-only names into
  the main hub would crowd it for every app that never writes a scenario. They
  get their own sub-entry instead.

  The generated scenario barrel now re-exports the helpers a step file reaches
  for — `requireScenarioEnv`, `createCookieJar`, `pollUntil`,
  `createScenarioRunner`, `postScenarioJson`, `readScenarioHttpResponse` and the
  types beside them — so a scenario file has one specifier to import from and
  never has to know whether a helper is typed against this project or shipped by
  the framework. The names come from the `@pikku/core/scenario` and
  `@pikku/core/persona` subpaths that own them.

- 456c88b: Scenario runs are now kept, and the console reads them back.

  Every `pikku scenario run` files a record: the run's outcome and counts, each
  scenario's result with the prose of the steps as they read at the time, and the
  screenshots and video it left behind. The steps are snapshotted rather than
  referenced, so a run still reads correctly after the scenario that produced it
  has been rewritten.

  `ScenarioRunStore` is the interface, `FileScenarioRunStore` the on-disk
  implementation the CLI writes to — one folder per run, `run.json` beside its
  artifacts, under `<outDir>/scenario-runs`. It is a store in its own right rather
  than a corner of the workflow service, so a hosted console can keep the same
  records in a database and its footage in object storage without the functions
  that read them knowing the difference.

  The console's Scenarios page gained a Runs view (`?view=runs`) listing past
  runs, with a run's results, its step ladder, failures, and the screenshots and
  video inline. Reading and deleting runs are gated by the new
  `pikku:console:scenarios:read` and `pikku:console:scenarios:manage` scopes.

- 456c88b: Scenario runs now record video by default and keep the footage that is worth watching.

  Playwright decides recording when a window opens, which is before anyone knows
  whether the scenario passed — so `--video failed` (the new default) records every
  scenario and discards the passes. `--video all` keeps everything, `--video off`
  records nothing. Recording costs ~0.1-0.5s per actor context, nearly all of it
  finalising the file on close; only kept videos are encoded, so a green run pays
  no encoding at all.

  Kept recordings are filed under `<run>/<scenario>/<actor>` alongside that
  scenario's screenshots, rather than landing in one flat folder under
  Playwright's own generated filenames.

  Encoding is now h264/mp4 rather than VP9/webm: measured on scenario footage it
  runs ~11x faster and lands ~30% smaller, and mp4 plays in every browser.

  `--screenshots` is unchanged and still opt-in.

- c127273: fix: type `wire.getCredential` from the generated `CredentialsMap`

  `wire.getCredential('slack')` now resolves its value type from the project's
  credentials codegen, the way `services.credentials.get('slack')` already did.
  `PikkuWire` takes a `TypedCredentials` parameter and the generated function
  types bind `CredentialsMap` into it; a name the map does not know stays callable
  with an explicit type argument.

## 0.12.84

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

## 0.12.83

### Patch Changes

- 02c4fe5: fix(core,inspector): let a host grant an addon secrets it could not declare

  Scoping an addon's `SecretService` to its `declaredSecrets` left generic addons
  with nothing readable: `declaredSecrets` is derived from the addon package's own
  source, but the secrets an addon like `@pikku/addon-graph` reads are named by the
  consuming app's workflow nodes at runtime. Every authenticated `graph:httpRequest`
  threw.

  `wireAddon` now takes `secretGrants: string[]` and `credentialGrants: string[]`,
  completing the grant family alongside `secretOverrides` (grant + rename) and
  `globalSecrets` (grant everything, with a reason). Grants name the secret as the
  addon reads it, since the scope check runs before the override map renames it —
  which is also why an override's key grants and its value does not.

  A grant naming a secret the project does not declare is an `INVALID_VALUE`
  critical at codegen, resolved through the override map before lookup.

- 438b776: Move the scenario and feature surface off `@pikku/core/workflow` and onto
  `@pikku/core/scenario`. Scenarios extend workflows, so the production workflow
  wiring no longer names a scenario module in its import graph. Feature and
  scenario types are declared in their own `scenario.types.ts` rather than in
  `workflow.types.ts`. Import `requireActor`, `requireScenarioEnv`, `pollUntil`,
  `createCookieJar`, `addFeature`, `ScenarioHttpResponse` and the rest from
  `@pikku/core/scenario`; `HttpPersonasConfig` now comes from
  `@pikku/core/persona` rather than `@pikku/core/services`.
- 438b776: Remove the `@pikku/core/internal` entry point. It aliased the same file as
  `@pikku/core/ecosystem`, so the two published an identical set of names under
  two specifiers. Import from `@pikku/core/ecosystem`.

## 0.12.82

### Patch Changes

- 063f43a: api-report.md reports public signatures, one member per line

  The report was built from `declaration.getText()`, so a class arrived as its own
  source — private fields and method bodies included — flattened onto a single
  line. `PikkuWorkflowService` was 40,603 characters of one line.

  That made the file unmergeable. One line is one conflict hunk, so two branches
  touching different methods of the same class conflicted on a line neither had
  meaningfully changed, and the repo paid for it every rebase.

  Now each member is its own line and stops at its signature, with private members
  dropped and inferred return types filled in from the checker. The file is a
  quarter smaller, and every declaration in it parses as TypeScript — 42 of its 50
  code fences previously did not, because collapsing a multi-line object type threw
  away the newline that was serving as the member separator.

  Also adds the report to `.prettierignore`: prettier pads the summary tables to
  their widest cell, so one changed count rewrote all fifty rows, and it reflowed a
  file that `api-report.test.ts` compares byte-for-byte.

- ce66bf8: A channel message handler that returns nothing no longer tries to send it.

  `local-channel-runner` sent the message handler's result unconditionally, so a
  handler with nothing to say produced `send requires a non-empty message` on every
  inbound message. The connect path directly above it has always guarded this; the
  message path did not.

  Gateway websockets hit it every time — `wireGateway` generates a message handler
  that returns `undefined` by design — which showed up as a chat gateway accepting
  a connection and then erroring on each message rather than delivering it.

  Found while testing a webchat gateway in a template. Note that fixing this is
  necessary but not sufficient for that case: codegen does not emit the channel a
  websocket gateway registers, so route resolution finds no handler and falls back
  to the empty inline `onMessage` the gateway wires as a placeholder. That gap is
  still open.

- d0307a8: Stop the runner overwriting a status the route set

  A function that calls `response.redirect()` has nothing left to return, so it
  returns `undefined` — and the HTTP runner read that as "no content" and
  overwrote the 3xx with a 204. The `Location` header survived, but a browser
  does not follow `Location` on a 204, so the redirect silently became a dead
  end: the user sits on the page that sent them, waiting for a hop that never
  comes. This is the whole OAuth/app-install callback shape, where the redirect
  back to the app is the last step of the flow.

  The same clobber applied to a body: a route that set `201` and returned a
  value was answered `200`.

  The runner's 204 and 200 are now defaults rather than overrides — they apply
  only when the route left the status alone.

- ce66bf8: MCP calls now carry the caller's HTTP request, so an MCP tool can require a session.

  Every auth middleware opens with `if (!http?.request) return`. The MCP runner
  never put an `http` on the wire, so all of them bailed on their first line and
  an MCP call reached the function with no session — no cookie, no bearer token,
  no API key, whatever the app had registered. A tool fronting a session-requiring
  `pikkuFunc` could therefore only ever answer `Authentication required`, and a
  tool fronting a sessionless one was callable by anyone who could reach the mount.

  Almost nothing was missing. Global middleware already ran for MCP wirings, and
  the runner already built a `PikkuSessionService` and the middleware session wire
  props. Only the request was being dropped — twice: `RunMCPEndpointParams` had
  nowhere to put one, and `createFetchHandler` received the caller's `Request` and
  discarded it.

  `RunMCPEndpointParams` gains an optional `http`, which the runner places on the
  wire, and the fetch handler wraps the incoming `Request` in a
  `PikkuFetchHTTPRequest` and threads it through tools, resources and prompts. The
  request is cloned before wrapping, because the MCP transport reads the body and
  both would otherwise compete for one single-use stream; only headers and cookies
  are wanted, since a tool's input arrives in the JSON-RPC params.

  Transports with no request to offer — stdio, and the long-lived stdio/SSE server
  paths — pass nothing and stay anonymous. That is a property of those transports
  rather than a default chosen here, and it is now visible in the type.

  The generated auth middleware moves from `addHTTPMiddleware('*')` to
  `addGlobalMiddleware`. Carrying the request is necessary but not sufficient:
  session middleware registered as HTTP middleware runs for HTTP wirings only, so
  an MCP call still met no middleware and still had no session. Both entries —
  the Better Auth session and the console bearer token — resolve a session from
  whatever request the call arrived on, which is not an HTTP routing concern.
  Wirings with no request are unaffected, since each middleware returns
  immediately without one.

  That move also retires a hazard the old shape carried: the two entries had to
  share a single `addHTTPMiddleware('*')` call because the inspector keys
  route-middleware groups by pattern, so a second `'*'` registration from another
  file would silently displace the first. Global middleware is an append-only
  list.

  **Regenerate the auth scaffold after upgrading** — an app still carrying the
  `addHTTPMiddleware('*')` form keeps anonymous MCP calls.

  Two consequences worth planning for:
  - **A tool fronting a session-requiring function starts working.** It previously
    could not run at all.
  - **A tool fronting a sessionless function is unchanged and still anonymous.**
    Scopes and permissions now apply to MCP calls exactly as they do elsewhere, so
    audit any tool that mutates state and give it the scope its HTTP sibling has.

  `PikkuHTTP` is now exported from `@pikku/core/http`; it is part of this contract
  and was previously only reachable as a type on other exported shapes.

- 3ad2131: Name models by what they are for, and switch them all in one place

  A `models` table in pikku.config.json maps an alias to a provider-qualified
  model, so a declaration can say `model: 'cheap'` and the project repoints every
  use of that tier at once instead of editing each agent. A model containing `/`
  is still concrete and used exactly as written, which is how an agent that needs
  one specific model pins it — aliases are opt-in.

  The table is baked into codegen rather than read at runtime, so it applies to
  deployed units and not just local runs, and `pikku dev`/`pikku serve` take
  `--model cheap:openai/gpt-5-nano` to repoint a tier for one run without editing
  the config.

  Because the inspector already holds every agent's model literal, a bare name
  with no matching alias now fails the build (PKU146) naming the aliases that do
  exist, rather than reaching a provider as an unknown model.

  Aliases resolve for every modality, not just agents: image, speech,
  transcription, embedding and reranking all reach a provider through the same
  point in the Vercel runner.

- b930dca: Remove the `secretBroker` escape hatch and scope addon secrets and credentials

  `secretBroker` let three named console functions receive the real `SecretService`,
  against the rule that a function never sees one. It is gone: the inspector allowlist,
  the `FunctionRuntimeMeta` flag, the runner branches, and the `WiredSecretBrokerServices`
  type. Console secret administration moved into the console addon, where a
  `SecretAdminService` holds the `SecretService` and the functions hold none.

  Addons are now scoped rather than trusted. The CLI emits each package's declared secret
  keys, and the host wraps the `SecretService` in a `ScopedSecretService` and the
  `CredentialService` in a new `ScopedCredentialService` before the addon's service factory
  runs — so an addon reads only what it declared, cannot write secrets, and cannot enumerate
  the app's users. `wireAddon({ globalSecrets, globalCredentials })` waives this, taking the
  reason as its value; only the consuming app can grant it, and the deploy manifest reports
  every grant under `unscopedSecretAddons` / `unscopedCredentialAddons`.

- b95e77d: fix(core): persist working memory on streamed agent runs

  Working memory was never persisted when an agent streamed. The working memory
  middleware strips the `<working_memory>` block from the outgoing deltas, and the
  channel that accumulates the reply sits downstream of that strip — so the text
  later handed to `modifyOutput`, the only place that calls `saveWorkingMemory`,
  had already had the block removed. It now persists from the stream hook, at the
  step's `usage` (or `done`) event, where the raw text is still reachable.

  With that dependency gone, `modifyOutput` no longer runs at all on a streamed
  run: nothing on that path could act on what it returned, since the text has
  already reached the client and each step is flushed to storage as it goes. A
  middleware that rewrites in `modifyOutput` without a `modifyOutputStream` — a
  redaction hook, typically — was silently ineffective while streaming, and is now
  warned about once per agent.

- fd9d834: Stop publishing internals that only their own package or file used. The declarations stay; only the entrypoint re-export is removed, so nothing that imported a name from where it is declared is affected.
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

## 0.12.81

### Patch Changes

- e110c55: Give a finished agent run one finalization seam, and make a failed tool call
  distinguishable from a tool that returned text saying "Error:".
  - Tool results carry `error` as its own field, from the runner through the
    stream event and the run's step record into persisted messages.
  - `modifyOutput` receives the run's tool calls and may return a rewritten list,
    which is redistributed back onto the steps it came from.
  - Streamed runs accumulate their tool calls across steps, and every completion
    path — streamed, non-streamed, and resumed after a tool approval — now
    finalizes through `finalizeAgentRun`. A tool that fails after being approved
    leaves a record on the run instead of vanishing.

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

- e110c55: Add runtime scoring for AI agents: `pikkuAIScorer` for heuristic grades and
  `pikkuAIJudge` for LLM-judged ones, graded off the request path on two queue
  lanes so a slow judge cannot starve the cheap checks. Grades are sampled
  deterministically per `(run, scorer)` and persisted to `ai_run_score`.
- acc8077: Enforce a CLI command's declared `auth`/`permissions`, and mask CLI channel
  errors in production.

  A command's declared `auth`/`permissions` were accepted by the types but dropped
  in `registerCLICommands`: when the command wrapped a function-config object,
  `unwrapFunc` kept only the inner func's fields, so a command-level access-control
  declaration was a silent no-op. They are now merged into the config passed to
  `addFunction` — command-level winning, falling back to the handler's — so the
  function runner enforces them.

  The CLI raw channel runner returned the raw exception message to the remote
  client. It can carry internals (a stack, a DB error, a path), so it is now logged
  server-side and replaced with a generic `Command failed` in production; dev keeps
  the message inline.

  CWE-862 / CWE-209.

- 905f737: Restrict a graph workflow's `startNode` to its declared entry nodes.

  The scaffolded public route `POST /workflow/:name/graph/:nodeId` passes `:nodeId`
  straight through as `startNode`, and `validateGraphReferences` only checked that
  the node exists. A caller could name any dependency-free node — one whose input
  reads only `trigger` — and fire its RPC directly with chosen data, skipping every
  upstream eligibility, validation or approval node. These node RPCs are internal,
  so the public `/rpc` endpoint refuses them; this route was the only outside path
  to them.

  `startWorkflow` — the boundary the public route and triggers enter through — now
  rejects a `startNode` that is not in the graph's `entryNodeIds`. Internal
  resume/replay drives `runWorkflowGraph` directly and keeps full node targeting,
  so the check sits at the trust boundary rather than in the low-level runner.

  CWE-20 / CWE-863.

- 3cc6428: Run a templated MCP resource's middleware for concrete request URIs.

  `runMCPResource` resolves a templated resource's `pikkuFuncId` via the template
  key, but `runMCPPikkuFunc` then re-looked-up the resource meta by the concrete
  request URI (`resource://users/123`), which no meta is stored under — so meta was
  `undefined` and the resource's merged middleware, including any tag-derived auth
  gate, was silently dropped. A templated MCP resource was reachable with its gate
  skipped.

  The meta key — the template for a templated match, the URI otherwise — is now
  carried through to the meta lookup, so the declared middleware runs.

  CWE-863 / CWE-306.

- c524adf: fix(cli,core): make scenario captures reachable, filed per scenario, and findable

  `--screenshots` and `--video` were read by `scenario run` but never declared as
  options, so both flags were rejected as unknown and silently ignored — capture
  could not be switched on from the command line at all.

  A provider's `beginScenario` was never called, so every capture in a run was
  filed under one shared label instead of the scenario that produced it. It is now
  part of `ScenarioBrowserProvider` and called after the per-scenario reset, once
  the previous scenario's context is closed and its video finalised.

  The run also never said where it wrote anything. It now reports `Captures → …`
  after the browser closes, which is the point at which a video exists.

- e110c55: fix(core): persist working memory on streamed agent runs

  Working memory was never persisted when an agent streamed. The working memory
  middleware strips the `<working_memory>` block from the outgoing deltas, and the
  channel that accumulates the reply sits downstream of that strip — so the text
  later handed to `modifyOutput`, the only place that calls `saveWorkingMemory`,
  had already had the block removed. It now persists from the stream hook, at the
  step's `usage` (or `done`) event, where the raw text is still reachable.

  With that dependency gone, `modifyOutput` no longer runs at all on a streamed
  run: nothing on that path could act on what it returned, since the text has
  already reached the client and each step is flushed to storage as it goes. A
  middleware that rewrites in `modifyOutput` without a `modifyOutputStream` — a
  redaction hook, typically — was silently ineffective while streaming, and is now
  warned about once per agent.

## 0.12.80

### Patch Changes

- 41c1a95: Move the adapter surface to `@pikku/core/ecosystem` so the root can promise stability

  The types and helpers a runtime adapter, a service package, the code generator and the CLI implement against sat on the package root, mixed in with the API application code uses. That made the root impossible to commit to: `runPikkuFunc` was reshaped repeatedly over the last year while every field on `PikkuWire` survived untouched, and promising stability on both would mean promising the weaker of the two.

  They now live on `@pikku/core/ecosystem`. The root is what 0.13's compatibility promise covers.

  Not `/internal`: generated bootstrap files import from here, so the specifier lands in the user's own `.pikku` directory — telling someone they are touching internals when the code generator put it there is both wrong and self-defeating. Not `/runtime` either: that reads as runtime-versus-compile-time, `packages/runtimes/*` already claims the word, and the CLI is the largest consumer.

  `./internal` remains as an alias to the same module, because the pinned bootstrap CLI still emits it.

  Breaking for adapter authors; appropriate pre-0.13.

- ce96383: A child workflow now inherits the `pikkuUserId` its parent was running as

  `PikkuWorkflowService` filled parts of the wire it builds for a workflow body and for a child run from the RPC service it had been handed — `rpcService.wire?.session`, `rpcService.wire?.rpc`, `rpcService.wire?.pikkuUserId`. `PikkuRPC` has no `wire`, and neither does the object the RPC service actually returns, so every one of those reads was `undefined`; the `rpcService: any` parameter type is what kept it quiet. The visible consequence was that a child workflow started from a step ran as nobody.

  Those reads now come from the run record, which is durable and survives the process boundary a queued step crosses. `session` and `rpc` are not copied at all: `runPikkuFunc` attaches `rpc` lazily per invocation and resolves the session from the session store, so both were overwritten moments later regardless. The wires these paths build are typed `PikkuRawWire`, which is what they have always been.

  `PikkuRPC` also now declares `rpcWithWire`, which the RPC service has always returned and the workflow service has always called.

- 7e60867: Delete exports nothing references

  A sweep of the `@pikku/core` surface for exports with no consumer anywhere in the repo — no package, template, verifier or e2e project imports them: `ExtractFunctionOutput`, `CLICommandDefinition`, `RequestHeaders`, `HTTPFunctionsMeta`, `HTTPWiringMiddleware`, `JsonRpcError`, `TriggerSourceInfo`, `getMCPResources`, `getMCPPrompts`, `onGraphNodeComplete` and `InputRef`.

  Every one was a compatibility promise with nothing on the other end of it. Removing them narrows what 0.13 has to keep stable.

  `isRef` looked like the twelfth, and isn't. It is the type guard that reads what `createRef` writes — the `__isRef` brand marking a graph node input as "substitute another node's output here". Nothing imported it because neither it nor `RefValue` was reachable from any entry point, so the one consumer that needed it, the inspector's graph serializer, had reimplemented the same four conditions privately as `isRefValue` along with its own structural copy of `RefValue`. Deleting `isRef` would have made that duplicate permanent, with the brand's shape asserted in two places free to drift apart.

  So `isRef` and `RefValue` are exported from `@pikku/core/workflow` instead, and the inspector imports them rather than keeping its own copy.

- f8f1244: Fix `onConnect`/`onDisconnect` wrapper handlers, and correct `wireChannel`'s generic arguments

  `CoreChannel` accepts three shapes for a handler: a function config, a simple wrapper (`{ func, middleware }`), and a wrapper around a function config (`{ func: { func }, middleware }`). `wireChannel` unwrapped the third shape for `onMessage` and `onMessageWiring`, but registered `onConnect` and `onDisconnect` as-is — so the registered config's `func` was an object, and the function runner threw when it tried to call it. All three shapes now register a callable config on every handler.

  `wireChannel`'s type arguments were also misaligned with `CoreChannel`'s parameter list: `PikkuPermission` was being passed into the `ChannelConnect` slot and `PikkuMiddleware` into `ChannelDisconnect`, which made `wireChannel({ onConnect: { func } })` fail to typecheck with "not assignable to `CorePikkuPermission`". End users did not see this — the CLI's generated `wireChannel` wrapper casts before calling core — but anyone importing `wireChannel` from `@pikku/core/channel` directly did. The signature is now `wireChannel<In, Channel>(channel: CoreChannel<In, Channel>)`; the three surplus type parameters were never used for anything correct and are gone.

- dcf20cb: Pin the public API, and declare which modules have import-time side effects

  Nothing caught a change to what `@pikku/core` publishes. An export could appear, vanish, or have a member's signature change, and the only signal was a downstream break after release.

  `public-surface.json` now pins every runtime export reachable through a `package.json` `exports` subpath, and `api-report.md` pins the API at **member** level — a method added to an interface is the change that breaks a consumer's build, and an export list cannot see it. Both regenerate from the code and are asserted against it, so widening the API is a visible diff rather than a side effect of an `export *`.

  The report is written to state what the API _is_ rather than merely list identifiers, so the diff is readable by a reviewer.

  `sideEffects` is declared as an allowlist rather than `false`: core genuinely has some. The error registry is built by `addError` calls that run on import, so claiming `sideEffects: false` would let a bundler drop it and leave `getErrorResponse` unable to find any error. A test detects the modules that actually have side effects and fails if the allowlist disagrees.

- 6512384: feat: give scenarios a `scenario.context` their `before`/`after` hooks can read

  A hook only ever received the run's _input_, so teardown could not reach an id
  the scenario body minted — which is exactly what a failing run needs to clean
  up. `wire.scenario.context` is a per-run scratch object shared by `before`, the
  body and `after`. It is typed as a `Partial` of the scenario's output, because a
  run that failed early has none of it.

  ```ts
  pikkuScenario<void, { projectId: string }>({
    func: async (_services, _data, { scenario }) => {
      const { projectId } = await scenario.when('creates a project', 'createsProject', …)
      scenario.context.projectId = projectId
      …
    },
    after: pikkuScenarioHook<void, { projectId: string }>(
      async (_services, _data, { scenario, actors }) => {
        if (scenario.context.projectId) {
          await actors.admin.invoke('deleteProject', { projectId: scenario.context.projectId })
        }
      }
    ),
  })
  ```

  Deliberately not a world: it is scoped to a single run, and scenario _steps_
  cannot reach it — state still flows between steps as return values.

  Feature-level `before`/`after` get the same member, scoped to their feature, so
  group setup can hand group teardown what it created. It is a separate object
  from the scenarios' contexts: one bag shared across a group is the invisible
  coupling a Cucumber world had.

- e3b4c14: Remove the `addTagPermission`, `addHTTPPermission` and `ZodLike` compatibility stubs

  Tag- and HTTP-route-level permissions were removed in #972; `addTagPermission` and `addHTTPPermission` survived only as throwing stubs so the pinned bootstrap CLI could resolve their imports at build time. `@pikku/cli@0.12.96` — the currently pinned bootstrap version — emits neither name, so the stubs and the `packages/cli/build.sh` rewrite rules that fed them are gone.

  Declare permissions on the function instead: `pikkuFunc({ permissions })`, or app-wide with `addGlobalPermission`.

  `ZodLike` was an alias for `StandardSchemaV1<T, T>` kept for generated code that no longer references it. Import `StandardSchemaV1` from `@standard-schema/spec` directly.

- efd0ed1: **An explicitly-`undefined` property no longer kills a step.** JSON Schema
  cannot describe such a property, so the validator rejected the whole instance
  rather than the field — `{ a: undefined }` threw
  `Instances of "undefined" type are not supported`. Whether a payload could
  contain one depended on how the call travelled: `JSON.stringify` drops those
  keys over HTTP, while an in-process dispatch hands the object over intact, so
  `workflow.do('step', 'rpc', { retries: data.maybeRetries })` failed only when
  the step ran inline. `validateSchema` now strips them first, and an
  explicitly-undefined _required_ field reports as the missing property it is.
- cba98fb: Security hardening sweep
  - **Content uploads require a signature**, matching reads. `handleUpload` previously validated the path and the size limit and then wrote the file, so an unauthenticated `PUT` to the upload prefix landed on disk. The express server, which verified nothing at all, now verifies both uploads and reads.
  - **The remote-RPC prefix is matched case-insensitively.** The router matches routes case-insensitively, so `/Remote/RPC/fn` reached the same handler while a case-sensitive `startsWith('/remote/rpc/')` let it past the mesh trust gate and the token's `fn` binding.
  - **Dev quick-login refuses proxied requests.** The gate checked the hostname only, so a request forwarded with `Host: localhost` was auto-provisioned a root-admin session. Proxy markers (`forwarded`, `x-forwarded-*`) now refuse regardless of what they claim, and dev login is inert in production.
  - **Logout clears the session cookie** instead of re-signing an absent session into a fresh, unexpired one.
  - **Short-flag cluster parsing is bounded**, closing a CLI-over-channel denial of service.
  - `allowedHosts` is carried into secret definition meta.

- ce96383: Split `pikku-workflow-service.ts` into composable modules and report missing workflow metadata as such

  `PikkuWorkflowService`'s module carried its error catalog, run-engine interfaces, queue routing and queue wiring alongside the class. Those now live in `workflow-errors.ts`, `workflow-run-engine.types.ts`, `workflow-constants.ts`, `workflow-meta-resolver.ts`, `workflow-queue-routing.ts` and `workflow-queue-wiring.ts`, with the approval and recovery paths in `workflow-approval.ts` and `workflow-recovery.ts`. The `@pikku/core/workflow` entry point exports the same names as before.

  Typing the workflow meta resolver surfaced a crash: a run whose workflow had no generated metadata threw `TypeError: Cannot read properties of undefined` from deep inside the runner, or `WorkflowNotFoundError` — neither of which points at the actual cause. It now throws `PikkuMissingMetaError`, matching how the queue and trigger runners already report the same condition.

- f8f1244: Tighten several public types that `as any` was masking
  - `AIStreamEvent`'s `approval-request` variant now declares `runId: string` rather than `runId?: string`. Every emitter already set it, and `AIAgentResult['pendingApprovals']` has always required it — the optional let `undefined` reach a field consumers rely on to resume a suspended run.
  - `PikkuWire` gains an optional `logger`. The no-op audit service already read `wire.logger` before falling back to the singleton, but nothing declared it, so a host had no typed way to attach an invocation-scoped logger.
  - `pikkuAuth`'s marker is now the exported `AuthBranded` type instead of an untyped property, so the brand that agent tool filtering depends on is visible to the type system at both the site that sets it and the sites that read it.

  Internally this takes core's non-test modules from 108 `as any` casts to none. Each is replaced by an assertion to the type actually wanted, or by a change to the surrounding types that makes the assertion unnecessary. A test holds the count at zero.

- f8f1244: Declare `CoreUserSession.readonly` and `ChannelMeta.gateway`, which the runtime already used

  The function runner throws `ReadonlySessionError` when a session is marked `readonly` and the function is not, but `CoreUserSession` never declared the field — so there was no typed way to build a readonly session, and even core's own test had to cast. Likewise `wireGateway` writes `gateway: true` onto a websocket channel's meta, which `ChannelMeta` did not admit. Both are now declared.

  The gateway websocket path also wrote channel meta without `input`, `disconnect` or `messageWirings`, all of which `ChannelMeta` requires and `channel-handler` indexes without a guard. It now writes a complete record.

- 6e93a35: Give each wire an explicit set of crossovers

  `wire.rpc.agent` was implemented inline in `rpc-runner.ts`, which put the agent turn logic — run, stream, resume, interrupt, approve — inside the RPC primitive. It moves to `ai-agent/agent-rpc.ts`, next to the runner and stream code it delegates to; `rpc-runner` imports it and the getter stays, so a request that never touches an agent never builds the facade.

  The wires (`http`, `channel`, `queue`, `scheduler`, `cli`, `rpc`, `ai-agent`, `workflow`) previously imported each other ad hoc, so an accidental edge was indistinguishable from a designed one. Each wire now declares the crossovers it is allowed, and a test walks the import graph to hold it — failing both on an undeclared edge and on a declared crossover that no longer exists, so the declaration cannot rot into a rubber stamp.

  `unsupportedChannelRemote` moves from `channel-rpc-service.ts` to `channel-rpc.types.ts`, alongside the error it throws.

  The shared storage conformance suite splits from one 1216-line module into one module per service, so a backend author can read the contract for the service they implement. `defineServiceTests` is unchanged for callers.

- 6dada45: fix(workflow,ai-agent): make a run's owner, entry node and step function authoritative

  A graph run may only start at a node the graph declared in `meta.entryNodeIds`, and
  the generated `POST /workflow/:workflowName/graph/:nodeId` route that let an HTTP
  caller pick the entry node is gone. `startNode` stays for `PikkuTriggerService`,
  which names a declared entry node anyway.

  `StepState` now records the `rpcName` the workflow dispatched a step with, and the
  step claim rejects a queue message naming a different function with
  `WorkflowStepFunctionMismatchError` before mutating any status — a step runs under
  the run owner's identity and without the `expose` gate, so the message must not
  choose what runs.

  `approveStep` takes the caller's session, and the generated status routes and
  streams assert the same `assertWorkflowRunOwner` check: a run started through a
  session may only be read and approved by that session's user. A run with no
  recorded owner (trigger, scheduler, unauthenticated route) has nobody to compare
  against and is still gated by the entrypoint's own `auth`/`permissions`.

  `AIRunStateService.resolveApproval` is now a compare-and-swap returning whether
  _this_ caller made the claim, and both agent resume paths run a tool only for the
  approvals they claimed — concurrent approvals of one tool call no longer all
  execute it.

## 0.12.79

### Patch Changes

- e848eb2: Add `relayUndispatchedSteps()`, which re-drives steps whose queue or scheduler
  dispatch was lost.

  Arming a step is two writes to two systems — the step row lands `pending`, then
  a job is published — and nothing spans both, so a crash in between leaves a
  durable row nothing will ever pick up. The run then neither finishes nor fails.

  The step row is the outbox record and this is the relay. It is safe to
  re-dispatch a step that already has a live job because `executeWorkflowStepInner`
  claims the step under `withStepLock` before invoking anything: the loser reads
  `running` and returns. Stores opt in by overriding `findUndispatchedSteps`; the
  default returns nothing, so a store without an atomic step lock gains no
  re-dispatches. Opted in: `kysely-postgres` and `kysely-mysql` (real locks) and
  in-memory (inline, single-process, no queues). Not opted in: `mongodb` and
  `kysely-sqlite`, whose `withStepLock` is a pass-through.

  Not self-starting — call it from a scheduled task.

- b170489: Gateway handlers now run under the metadata their author actually wrote, instead
  of a fabricated meta object.

  `registerGatewayHandler` used to synthesize `{ sessionless: true,
inputSchemaName: null, outputSchemaName: null }` for every gateway handler, so a
  function declared with `pikkuFunc` — which records "session required" in meta
  rather than through an `auth` property — was silently made sessionless, and its
  input schema was never validated. It now inherits `sessionless`, the schema
  names, `scopes` and tag middleware from the function the gateway was wired with,
  falling back to the old sessionless default only when nothing was declared (a
  gateway wired by hand rather than through codegen).

  Tag middleware also reaches gateways for the first time. `addTagMiddleware('x',
…)` combined with `wireGateway({ tags: ['x'] })` previously resolved to nothing
  at all — the inspector computed the middleware and no runtime path read it — so
  a tag that read like a gate applied none.

  **Both are tightening changes.** A gateway whose handler declared a session
  requirement, or whose tags name registered middleware, now enforces what it
  already said it enforced.

- ae4e898: Carry a secret's `allowedHosts` through code generation, and close three gaps in
  the SSRF guard.

  `allowedHosts` was declared and enforced but never survived codegen: the
  inspector did not read the property off the `defineSecret` literal, and the meta
  builder rebuilt its objects without it. Enforcement in `assertSecretAllowedForHost`
  then always saw `undefined`, so the egress restriction was a no-op by default —
  and, with `secrets.requireAllowedHosts` set, threw for every secret including the
  ones that correctly declared hosts. Both stages now carry the field, and the
  secrets verifier asserts it against the generated JSON rather than a hand-written
  meta literal, which is why the existing tests stayed green.

  `isPrivateHost` now checks an explicit CIDR table instead of ad-hoc octet
  comparisons. It previously missed `100.64.0.0/10` — which contains Alibaba
  Cloud's `100.100.100.200` metadata endpoint — along with `192.0.0.0/24`,
  `198.18.0.0/15`, `192.88.99.0/24`, the TEST-NETs, multicast and reserved space.
  IPv6 gains a real parser, so `fec0::/10`, `ff00::/8`, and NAT64 (`64:ff9b::/96`)
  and 6to4 (`2002::/16`) forms wrapping an internal IPv4 address are caught.

  `safeFetch` takes an optional `resolveHost`, checked on the initial URL and every
  redirect hop, so a _public_ hostname pointing at a private address is refused —
  the `169-254-169-254.nip.io` shape a literal-only check cannot see. Core cannot
  resolve DNS itself (Workers has no DNS API), so the Node resolver ships as
  `@pikku/core/node-host-resolver` and the Node server runtimes install it during
  `init()`. The connection is not pinned to the address that was checked, so a
  rebind between check and connect is still possible.

  The graph addon's `httpRequest` node called bare `fetch`, bypassing the guard
  entirely; it now goes through `safeFetch`.

## 0.12.78

### Patch Changes

- f5ce870: Recover workflow runs stalled by a crash mid-dispatch.

  Arming a step is two writes to two systems — the step row, then the queue or
  scheduler job — so a process that died between them left a run `running` with
  nothing in flight. It parked on a step that would never complete and never
  error, so the run neither finished nor failed, and nothing swept it up.

  `workflowService.recoverStalledRuns()` re-drives those runs through
  `resumeWorkflow`. Replay is memoized per step, so resuming a run that was not
  actually stuck changes nothing; runs mid-sleep or with a step in flight are
  excluded outright. It is not self-starting — call it from a scheduled task.

  Stores opt in by overriding `findStalledRunIds`; implemented here for the
  Kysely and in-memory services, and a no-op elsewhere.

## 0.12.77

### Patch Changes

- 3df4f95: Scaffold virtual user runs as RPCs, backed by a run store.

  `pikku persona run` could already turn a declared persona loose on a running
  stage, but only from a terminal, and the result only existed in that terminal's
  output. There was no way for CI, a console, or a scheduled job to start a run —
  and nothing kept what a run found, so this week's findings could not be compared
  against last week's.

  `scaffold.virtualUser` now generates two RPCs and the function behind them:
  - `runVirtualUser({ persona, goals?, memory?, disposition?, budget?, seed? })
-> { runId }`
  - `getVirtualUserRun({ runId }) -> { status, findings, tally, memory, … }`

  They are gated on separate scopes — `virtualUser:run` and `virtualUser:read` —
  because an adversarial run's findings are working exploits carrying live ids,
  which makes reading them the more sensitive of the two. Production refuses every
  disposition but `accountable`, checked against the effective one so the
  per-run override cannot smuggle another in.

  **A run is not a workflow and not a queued job.** It explores, so no two
  attempts take the same steps and there is nothing to replay; and the record
  already carries the progress a queue would only be holding on the way to the
  same place. `runVirtualUser` writes the record, dispatches without awaiting, and
  returns the id. The cost is stated on the type: a restart mid-run strands a
  record at `running`, so a run older than its budget window and still `running`
  is dead rather than working.

  `@pikku/core` gains `VirtualUserRunStore` (with `virtualUserRunStore` on
  `CoreSingletonServices`), and `@pikku/kysely` ships
  `KyselyVirtualUserRunStore`, which creates its own table on first use like the
  audit sink — the runtime never needs it, so it arrives with the feature that
  fills it rather than in every database.

  Also in core: `prepareVirtualUserRun`, which derives the catalogue, intents,
  scopes and reachable agents in one place. `pikku persona run` reads the
  inspector state and the generated RPC reads `metaService`, and the two have to
  agree — otherwise the same persona and seed explore a different API depending on
  how the run was started. `personaScopes` moved here from the CLI for the same
  reason and is still re-exported from its old home. `PRODUCTION_DISPOSITION` is
  now exported from `@pikku/core/virtual-user`, which it should always have been.

## 0.12.76

### Patch Changes

- 62ea4cc: The audit trail is now readable — in the generated meta, through an RPC, and as
  a page in the console.

  `audit: true` reaches `FunctionRuntimeMeta.audit` as its resolved form
  (`{ durability }`), so which functions record anything is answerable without
  running them. It is informational: the runner still resolves audit from the live
  function config, so meta and runtime cannot disagree.

  `AuditService` grows an optional read side — `query(AuditQuery)` and `facets()`.
  Optional because a sink can legitimately be write-only: a queue producer that
  hands events to another system has nothing to read back, and a reader that finds
  these absent should say the trail is not readable here rather than that it is
  empty. The two are very different answers to give someone auditing a system.

  `KyselyAuditService` implements both, newest first with offset paging, filtered
  by user, action and time window. Two things it now gets right that are easy to
  get wrong: an empty filter array means "match nothing" rather than "no filter",
  and results are read by physical _and_ camelCase key, because `CamelCasePlugin`
  is on most pikku Kysely instances and renames result keys on the way out — the
  mismatch does not throw, it returns a page of `undefined`. `init()` creates the
  `audit` table for projects that do not migrate it themselves, from a new
  exported `auditSchema` that stays out of `pikkuSchemas` because the runtime does
  not need it.

  The console addon exposes `console:getAudits` and `console:getAuditFilters`
  behind a new `pikku:audit:read` scope, and forwards the application's `audit`
  service into the addon's own services — without that last part every install
  reported the trail as unreadable, whatever sink it had configured.

  The console gets an Audit trail page: an infinite list filtered server-side by
  user and action, and a row that opens the whole event, metadata rendered as a
  JSON tree. Refused, unreadable and empty are three different screens, because
  "you may not read this", "nobody can read this" and "nothing happened" are three
  different facts.

  Events name the person who caused them. The trail records a user id — the only
  thing stable enough to record, since a name can change after the event — so
  `getAudits` resolves those ids against better-auth's user directory at read
  time, and the page shows the name while keeping the recorded id on the event.
  The filter follows: pick a colleague by name, filter by the id. A scenario
  actor is labelled as one, so synthetic traffic is not mistaken for real, and a
  caller who was signed out shows the wire identity pikku resolved for them
  rather than being credited to the system.

  **Breaking, for anyone already reading `AuditEvent`:** `actor` is now
  `userIdentity`, and its type `AuditActor` is `AuditUserIdentity`; `AuditQuery`
  takes `userIds`/`orgId` in place of `actorUserIds`/`actorOrgId`, and
  `AuditFacets` returns `userIds`. In pikku an _actor_ is a synthetic person a
  scenario drives, flagged on the user row — so naming the causer of an event
  `actor` made the synthetic case unsayable (`actor.actor === true`) and implied
  every recorded action was a test. The overwhelming majority are ordinary
  customers. The `audit` table follows: `actor_user_id` / `actor_org_id`
  are now `user_id` / `org_id`, and a `pikku_user_id` column joins them so the
  wire identity of a caller who never signed in survives the round trip — the
  sink was dropping it, which left the console's Session field permanently
  blank. A project that already migrated the table needs to rename the two
  columns and add the third; `KyselyAuditService.init()` creates the new shape
  for anyone who did not.

- 9dddff8: Split a column's at-rest form out of its classification.

  `security: 'encrypted'` sat beside `'secret'` as though the two were
  alternatives, which made the field unanswerable: a token hash and a live bearer
  token are both secret, one must never be encrypted — the digest _is_ the lookup
  key — and the other must always be. A column now carries a second, independent
  `form: 'plain' | 'hashed' | 'wrapped' | 'sealed'` saying how the bytes are held.

  Declaring a form other than `plain` makes the column's INSERT/UPDATE type
  nominal — `WrappedValue`, `SealedValue`, `HashedValue` — so a plain string no
  longer compiles there and the only way to write the column is with something an
  encrypt, seal or hash call produced. `envelopeEncrypt`, `envelopeRewrap` and
  `wrapDEK` now return the brand, and a new `hashToken` produces `HashedValue`, so
  the round trip needs no casts; `column-form.ts` exports deliberately-named
  `unsafeAs*` assertions for backfills, fixtures and values sealed elsewhere.
  Reads are unaffected — the brands widen to `string` and compose with the
  classification brand as `Secret<WrappedValue>`.

  `wrapped` and `sealed` stay distinct because a sealed value is one the
  application cannot read back; storing one where the other belongs is a row
  nobody can open.

  A `secret` column that has not declared a form now warns (PKU483), and a form on
  a non-text column warns and is dropped (PKU484). Both are warnings, so existing
  projects keep migrating — `pikku db --fail-on-warn` opts into the ratchet, and
  an explicit `form: 'plain'` is the acknowledgement that silences it. The legacy
  `security: 'encrypted'` keeps working and now expands to the pair it always
  meant, `secret` + `wrapped`.

- 78b29f0: `SecretService` now returns a `SecretValue<T>` rather than the bare value, so a
  vault secret cannot reach a sink by accident.

  `SecretValue` is nominally typed, which means it is not assignable to `string`
  (or to any other concretely-typed field). Every sink with a real type — a
  database column, an email body, a session payload — rejects it with no lint
  rule involved. The sinks typed `any`, `unknown`, or a free generic — the logger,
  queue payloads, webhook and email inputs, and a function's own output — are
  guarded with `Safe<T>`, which collapses a `SecretValue` found anywhere inside
  `T`, however deeply nested, to `never`.

  Unwrap deliberately at the point the secret reaches the wire:

  ```ts
  const secret = await secrets.getSecret('BETTER_AUTH_SECRET')
  betterAuth({ secret: secret.reveal() })
  ```

  Two behaviours cover what types cannot see. Structured serialization redacts —
  `JSON.stringify` and node's inspect both yield `[secret]`, so an audit or log
  write stays honest without crashing the request. String coercion throws
  `SecretCoercionError`, because a template literal is always a leak.

  `AuditLog.write` is guarded the same way as the logger, since an audit event
  carries `input` and `metadata` as `unknown` and nominality alone cannot stop a
  secret landing in one.

  `.reveal()` is the deliberate escape hatch, and what it hands back is an
  ordinary string as far as every sink signature is concerned. **PKU953** closes
  that gap: under `pikku all --security` the inspector reports a revealed secret
  that flows into a logger, an audit, a queue, an email or a webhook — `console` included.

  This also fixed a real one: `remote-addon-auth.ts` called `String(token)` on an
  `unknown` and wrote the result straight into an `Authorization` header.

## 0.12.75

### Patch Changes

- 32277d5: Make a voice conversation with an agent something a chat surface can turn on, rather than
  something each consumer reassembles.

  The server half already worked — `voiceInput` transcribed, `voiceOutput` synthesized a
  sentence at a time, and the AG-UI mapper forwarded the audio. What was missing was the
  turn's own words. The client sends audio, so only the server ever knows what was said,
  and nothing carried that back: a spoken turn rendered as an empty user bubble followed by
  an answer to a question nobody could see, and thread history recorded the base64 audio
  blob instead of the transcript — megabytes of unreadable data in place of the only
  readable record of the turn.

  `voiceInput` now records what it heard, the stream emits it as a `transcript` event ahead
  of the run (the reply starts within a few hundred milliseconds, and a question that
  appears after its answer reads as the wrong question), and it reaches the browser as
  `pikku:transcript`. Both run paths persist the transcribed message rather than the one
  that arrived on the wire. `audio-delta` also carries the sentence it says, which is what
  a barge-in needs to report the part the user actually heard — a reply cut off after "I'll
  delete the staging database and" is answered very differently depending on whether the
  model knows the sentence never landed.

  `@pikku/voice-agents` gains the two things a voice UI needs and could not get: a live
  input level, attached to the source rather than to a detector so it keeps reading on the
  Silero path, and the microphone list — re-readable on demand, because device labels are
  empty until permission is granted and nothing fires when it is. `VoiceSession` also
  learned manual turn boundaries, so push-to-talk is a mode rather than a detector fought
  to a standstill: holding the key through a three-second pause is someone thinking, and
  any endpointer worth having would cut them off.

  `<PikkuAgentChat voice />` puts a microphone beside the send button, promotes it to
  primary when nothing is typed, and opens an indicator with a live level bar, a device
  picker and a hold-to-record toggle. It plays the agent's speech, and cancels the run on
  barge-in — talking over the agent should stop the bill, not just the sound.

  Opt-in, because the component cannot check the two things it depends on: the agent has to
  be wired with `voiceInput` for the audio to be understood and `voiceOutput` for anything
  to come back.

- ea8aabf: Serve `LocalContent` uploads and signed reads under Bun.

  `LocalContent` hands the browser a `PUT <uploadUrlPrefix>/<key>` upload URL and a signed
  `GET <assetUrlPrefix>/<key>` read URL, but it is a `ContentService` and cannot answer
  either — something in the serving path has to. Only `@pikku/node-http-server` did. The
  same project served under Bun handed out upload URLs that 404ed, with nothing naming the
  cause: the config was accepted, the service was constructed, and the URLs looked right.

  `@pikku/core` now exports `createLocalContentRequestHandler` from
  `@pikku/core/services/local-content-request-handler` — the server half of `LocalContent`,
  expressed in Web `Request`/`Response` so every runtime shares one implementation of the
  signature check rather than each re-deriving it. It returns `null` for anything that is
  not a content request, which is the caller's signal to carry on with its normal routing.

  `PikkuBunServer` accepts `config.content` and a `contentSigningJWT` option, mirroring
  `PikkuNodeHTTPServer`, and answers both prefixes ahead of static mounts and routing.
  `BunServerRunner` was dropping `contentSigningJWT` on the floor, which silently disabled
  signed asset reads for every Bun project even once the prefixes were served — the config
  arrived, the service that verifies its signatures did not.

  Signed reads are refused unless every claim matches, the path included: without that, a
  signature minted for one asset would read any other.

- 33e96ab: Make a CLI served over a channel typecheck in a real project.

  Both of these are unreachable for a hand-written `wireChannel`, whose routes are usually
  bare identifiers, and unavoidable for a CLI one, whose routes are command ids.

  `ChannelsMap` emitted route and message keys unquoted. A command id is a kebab or dotted
  name far more often than not — `app-smoke`, `registry.search`, `package.upgrade-pikku` —
  and each one ends the property early, so the generated map is not parseable TypeScript at
  all. One project's map came out with 107 syntax errors from a single CLI channel. Keys are
  now quoted when they are not bare identifiers, and left alone when they are, so existing
  generated output is unchanged.

  `executeRawCLIViaChannel` typed its renderers `Record<string, CorePikkuCLIRender<any>>`,
  whose services parameter defaults to `CoreServices`. The renderers a generated client
  passes are the app's own, typed against its `SingletonServices`, and a function taking
  those is not assignable to one taking `CoreServices` — so the generated client failed to
  compile for any app that adds a service, which is every app.

  Rather than widen the type, it now says what is actually true on that side of the socket:
  a renderer running on the client gets a logger and nothing else, because there is no
  service container there to resolve anything from. `CorePikkuCLIClientRender` and
  `ClientCLIRenderServices` are new exports of `@pikku/core/cli/channel`. They are not
  expressible as `CorePikkuCLIRender`, whose `Services` parameter is constrained to
  `CoreSingletonServices` and so demands a `config`, `variables` and `secrets` the client
  cannot invent. The one cast from the app's renderer type to that shape is localised to the
  generated client, where it is sound: generation refuses to emit the file at all if a
  renderer reaches for a service other than `logger`.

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

- fd72e58: Make personas a first-class surface rather than a detail of the test runner.

  A persona is now read in three places — the knowledge base resolves `persona:`
  URIs against it, scenarios cast it as an actor, and a virtual user runs as it —
  so it gets its own page at `/personas` under a new **People** section in the
  rail, alongside Users. The card is a profile: avatar, name, job title, computed
  address, the system roles they hold, and how many scenarios cast them. Opening
  one expands each role to the scopes it confers, which is the half of the picture
  that explains a 403.

  `definePersonas` takes an optional `avatarUrl` — any URL a browser can load.
  Nothing is derived from the address: a persona's address is synthetic, so a
  derived identicon would be the same shrug for everyone. Omitted, the console
  keeps drawing the deterministic colour-and-icon avatar from the persona's id.

- fd72e58: Read the actors that are not people on the personas page.

  The platform — the app acting on itself, what `pikkuPlatformScenarioStep`
  declares — now has a row of its own, alongside one per addon whose system a
  step makes act. They sit behind a People / System / All filter that opens on
  the people: a subject holds no roles and signs in as nobody, so leading with it
  would put the rows nothing is authorized through above the ones that are.

  The platform row is built in rather than derived. A project that has never
  written a platform step still has a platform, and a card that appeared the
  moment somebody declared their first step would read as a feature they had
  switched on.

  Also: PKU680 now counts `expectService`, `expectError` and `expectEventually`
  as assertions. They are inline steps and carry no phase, so a scenario whose
  only witness was a recorded service call was being told it never asserts.

- 894b2f8: `defineScope` and `defineSystemRole` accumulate across call sites again. Only `definePersonas` is one-per-codebase.

  The previous release made all three single-declaration constructs, which no project scaffolding user-admin could satisfy: the CLI generates a `defineScope` of its own in `user-admin.gen.ts` carrying the whole `admin` tree, and `@pikku/addon-console` spells the same tree out again, so a second hand-written declaration failed the build with PKU583 — and the losing file's scopes were dropped from the metadata rather than merged.

  Exempting generated files would have reinstated exactly the ambiguity the rule removes, only for the files nobody can read the rule from. The real fix is for `admin` to be a default scope nobody declares, at which point the rule can come back for scopes and roles.

  `definePersonas` is unaffected: nothing generates one, so its single call site stands.

- dd19aa7: Drop `scopes` from sessionless functions, rename `selfAuthenticated`, and make both
  escape hatches opt-in.

  **`scopes` are gone from `pikkuSessionlessFunc`.** They are AND-ed and `verifyScopes`
  fails closed on a session that does not exist, so every scope listed on a sessionless
  function rejected the anonymous caller it exists to serve. `CorePikkuSessionlessFunctionConfig`
  now states this once in core, and the generated `pikkuSessionlessFunc` / `pikkuVoidFunc`
  configs derive from it — so the field is absent rather than subtracted.

  `@pikku/addon-console`'s `installAddon` and `installOpenapiAddon` are now `pikkuFunc`.
  Both set `auth: true` and `scopes: ['admin']`, and a test exercises that gate, so the
  scopes were load-bearing — they only compiled as sessionless because the config accepted
  a field it could not honour. No behaviour change: both already required a session.

  **`selfAuthenticated` is now `permissionsInBody`.** It never described authentication:
  what it records is that the permission check lives in the function body rather than in a
  declared `permissions` entry.

  **Both escape hatches must be opted into**, via a new `allow` block in
  `pikku.config.json`:

  ```json
  "allow": { "permissionsInBody": true, "complexWorkflows": true }
  ```

  Unset means unavailable, and using the feature is a build error naming the flag that
  would permit it — PKU576 for `permissionsInBody`, PKU643 for `pikkuWorkflowComplexFunc`.
  Both trade something the tooling can inspect for something only a reader can verify: a
  permission check buried in a body, or workflow steps that cannot be serialized into the
  graph, replayed, or migrated. Both are occasionally right, and both are the path of least
  resistance whenever the declarative form is merely inconvenient. Whoever owns the project
  makes that call once, in writing, instead of every author making it silently at the call
  site.

  **PKU574's message no longer contradicts any of this.** Every function it reports is
  sessionless — that is how the population is selected, not a finding — yet it opened by
  reporting that they "require neither a session", then advised adding scopes. It now names
  them as sessionless and recommends only gates an anonymous caller can meet:
  `permissions`, `auth: true`, `wireAddon({ auth: true })`, or dropping `expose: true`.
  `permissionsInBody` is deliberately absent from that list: a diagnostic should not
  advertise its own escape hatch.

- 50ec500: Make `defineScope`, `defineSystemRole` and `definePersonas` single-declaration constructs
  — exactly one call site per codebase, the rule `pikkuBetterAuth` has always had.

  Each of the three already takes a keyed object, so one call declares as many entries as
  you like. Spreading the calls across files bought nothing and cost the thing that matters:
  there was no answer to "where do I add a persona?", so downstream tooling and agents had
  nowhere unambiguous to read from or append to. The only duplicate handling that existed
  caught a narrow case — the same id declared twice with different content — and said
  nothing about the same id declared twice in two files.

  A second call now fails the build with `PKU583` (`defineScope`), `PKU584`
  (`defineSystemRole`) or `PKU585` (`definePersonas`), naming both source files and saying
  to declare them all in one call. A second call in the _same_ file is refused too: "the
  file" is not an answer either when the file holds two calls.

## 0.12.74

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

## 0.12.73

### Patch Changes

- c984df6: Give an agent's tools back the descriptions their authors wrote

  A tool's description is what the model is told the tool does, and the main
  thing it chooses between tools on. It was not reaching the model. `description`
  is classed as a verbose field, so it is stripped from the metadata bundled into
  the generated bootstrap — the copy `pikkuState('function', 'meta')` is built
  from. `buildToolDefs` read the description from there, found it always
  undefined, and fell through to the tool's own name. Every agent has been
  choosing between bare identifiers. The same fallback was offering an addon's
  MCP tools under their names, for the same reason.

  Tool definitions now resolve descriptions through `metaService`, which reads
  the verbose metadata and falls back to the minimal copy, so the authored text
  is recovered wherever the generated `.pikku` directory is readable. Where it is
  not — no `metaService`, or a deployment shipping only the stripped copy — a
  tool falls back to its name, which is what it did before. Addon metadata is
  likewise loaded verbose-first. `title` is no longer part of the chain: a title
  labels a tool in a UI, it does not tell a model when to reach for it.

  An addon has to ship the verbose file for any of this to reach it. `tsc` only
  emits the JSON it sees imported and nothing imports the verbose meta, so the
  bundled addons now copy it into `dist` explicitly.

  `ref()` is resolved at build time. It used to be pushed through codegen as an
  opaque string, so `ref('todos:doesNotExist')` generated cleanly and failed only
  when the agent ran. The inspector now resolves each reference against the
  project's functions, or — using the namespace-to-package mapping `wireAddon`
  already provides — against the addon's own metadata, and reports an unwired
  namespace (`PKU152`) or a missing function (`PKU153`) at codegen. An addon that
  has not been built yet contributed no metadata and is skipped rather than
  reported missing.

  New `pikku --strict-meta` additionally fails the build on any agent tool with
  no description (`PKU154`), including tools reached through an addon. It is off
  by default, so nothing that builds today stops building; turn it on to hold a
  project to the metadata its agents actually run on.

- 63ff32b: Run a CLI's commands on the server, over the connection the client opened

  A CLI that talks to a service has to ship the service's command tree, so the
  two versions drift: the binary someone installed months ago still believes in
  flags and commands the server has since changed. This makes the command tree
  the server's, and leaves the client holding only a socket.

  `wireCLI` gains `auth`, and a program wired with a channel entrypoint now
  generates a `__raw` route: the client forwards argv untouched, the server
  parses it, runs the command, and streams the output back as it happens. The
  terminating frame carries the exit code, so a failed remote command still exits
  non-zero locally. Renderers stay on the client and are matched by the command
  id the server reports; an unrecognised command falls back to JSON rather than
  failing.

  Every channel gains `channel.remote(...)`: calling a function on the peer at
  the other end of the connection and waiting for its answer. A channel is
  otherwise fire-and-forget in both directions, so this is what reaches a peer
  that has no address of its own — a CLI on a laptop, a browser tab, a sandbox
  behind NAT. It is on `channel` rather than `rpc` because it is bound to one
  connection: which peer answers is the socket the call goes out on, not
  something the RPC map could resolve. Any `wireChannel` gets it — a client
  registers what it is willing to answer to, and a name outside that list is
  refused.

  Requests are correlated by id, time out, and fail fast when the socket closes
  rather than waiting out the timeout. Replies are taken off the socket ahead of
  routing, so a channel needs no route for them and an answer can never be
  mistaken for a new message; the transport is created on first use and released
  when the channel closes, which is also what fails anything the departing peer
  still owed an answer to. Channels that only flow one way — SSE, an agent's
  output stream, a locally-run CLI — refuse the call outright instead of waiting
  for an answer that was never going to come.

  What a peer answers with is its word, so it is checked before a caller sees it
  — against the schema codegen already generated from the function's declared
  return type, the same one an agent tool or an HTTP response is checked against.
  A capability is declared with `pikkuRemoteChannelFunc`, which takes the usual
  `title` / `description` / `input` / `output` but no `func` — this side owns the
  contract, the peer owns the body. It registers under its name like any other
  function, so `channel.remote` is typed off the same generated map as
  `rpc.remote` and no caller has to cast, and a local call throws rather than
  missing: reaching it locally means a command asked the server for something
  only a client knows. A client on an older build fails the call it answered
  rather than the caller failing later somewhere with no reason to expect a bad
  shape; a name with no declared contract is left alone. Both frame guards
  validate the whole envelope rather than the action tag alone, and a failure
  payload with a non-string name or message falls back rather than being attached
  to an `Error`.

  The arguments going the other way are checked too, against the schema for the
  capability's declared input, before anything is registered or sent. That is not
  a boundary — the peer runs the code and has to check what it was handed, and a
  caller that meant harm would send arguments that pass. It catches drift, where a
  server built against a newer capability signature calls a client that predates
  it, and fails it here rather than inside someone else's process.

  A channel-driven CLI command uses this to ask its caller for machine-local
  facts mid-run — a git sha, a working tree, a local file. The CLI wire's own
  channel is synthetic (it exists so a command can stream progress without
  knowing where that goes), so it delegates `remote` to the connection the
  command actually arrived on.

  Because that runs code on someone's machine at a remote caller's request, the
  capability map says what _can_ run and approval says whether a particular call
  _should_. A capability may be declared `{ execute, needsApproval }`, sharing
  `ApprovalPolicy` — `needsApproval` and `approvalDescriptionFn` — with
  `AIAgentToolDef`, which has carried both since before channels could call back:
  both are an allowlist of named callables invoked by something other than the
  code that wrote them. The runtime around them is deliberately not shared, since
  an agent suspends its run and resumes it later while a reverse call is a live
  await with a person at the other end.

  A capability written as a bare function is unclassified, and unclassified means
  approval is required — the annotation nobody got round to writing is the one
  most likely to matter, so it fails closed. Declare
  `{ execute, needsApproval: false }` for a capability that may run unattended.
  Nothing infers this: core cannot tell a read-only capability from a destructive
  one, so `needsApproval: false` is the author asserting it, and the assertion is
  the only thing standing between a remote caller and the machine.

  The default is the opposite of `AIAgentToolDef`'s, where absence means "do not
  ask" — a tool is written by the same people who run the server it executes on,
  and a capability is not.

  `executeRawCLIViaChannel` reads `--auto-approve` and
  `--dangerously-auto-approve` out of argv (or `PIKKU_AUTO_APPROVE` /
  `PIKKU_DANGEROUSLY_AUTO_APPROVE`) and strips them before argv reaches the
  server — what may run on this machine is this machine's decision, and a flag
  the server can see is one the server could act on. `--auto-approve` permits the
  classified-safe set and refuses the rest; `--dangerously-auto-approve` permits
  everything and says so once on stderr. Interactively the user is asked per
  call, with `y` / `n` / `a`, where `a` is remembered for that one capability for
  the rest of the run and never written to disk — widening it to the session
  would quietly turn an interactive run into `--dangerously-auto-approve`. A run
  with no terminal and no flag refuses rather than assuming yes, because CI is
  exactly where an unattended `git push` would otherwise happen. The tiers are
  meaningful here in a way they would not be for an agent: the caller is a
  deterministic program whose source can be read, so "these calls are always
  fine" is a claim someone can actually justify.

  A peer that is asking a human sends a pending frame first, which stops the
  caller's timeout. Without it any approval slower than the timeout would fail
  the call and then discard the decision when it finally arrived. The call is
  still failed the moment the socket drops — what actually happens when a peer
  dies mid-prompt — and a peer that sends the frame dishonestly can do nothing
  but keep its own call waiting. A refusal is sent as an answer, so a denied call
  fails its command immediately rather than hanging.

  Fixes found on the way, each of which broke this path:
  - A websocket upgrade wrote middleware headers (CORS, on every request)
    straight onto the socket, so the first bytes a client saw were headers rather
    than `ws`'s `101` status line and the handshake failed to parse. Header
    writes are now buffered and flushed behind a status line only when the
    upgrade is actually being rejected.
  - An upgrade socket had no error listener while the channel opened, so a client
    that gave up mid-handshake took the whole server process down with an
    unhandled `ECONNRESET`.
  - `onConnect` and `onDisconnect` never saw the session established during the
    upgrade, so a channel could not tell who had just connected.
  - Setting the routing key on a channel result mutated the value in place, which
    throws for a primitive under ESM strict mode.

- ba6cc08: fix: stop leaking internal error detail and bound the request body size

  HTTP error responses no longer forward an error's `payload` or its raw `message` for
  registered 5xx errors — those responses carry the registered error message instead, so an
  internal error that happens to hold a `payload` cannot leak it to the client. Errors
  registered with a 4xx status keep their message and payload, and `exposeErrors` still
  surfaces the full detail outside production.

  `PikkuFetchHTTPRequest` now caps how much of a request body it buffers, rejecting the
  declared `content-length` up front and measuring the stream as it arrives so a lying or
  absent header cannot exhaust memory. Exceeding the limit throws `PayloadTooLargeError`
  (413). The ceiling defaults to 10MB and is configurable via the new `maxBodySize` option on
  the constructor and on `RunHTTPWiringOptions`.

- d007191: `cors()` takes an `exposeHeaders` option.

  Without `Access-Control-Expose-Headers` a cross-origin caller can read only the
  CORS-safelisted response headers, so any header the client is meant to act on was
  invisible to it. The cross-site session relay in `@pikku/better-auth` is the case that
  surfaced it: the client cannot read `x-pikku-cross-site-set-cookie` off a cross-origin
  response without being told it may.

  Defaults to none, so nothing new is exposed unless it is named.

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

- f7567ad: Add `defineSystemRole()`: roles that ship with the product, declared in code.

  A system role is to a console-composed role what an AWS managed policy is to a
  customer-managed one — the console may show and grant it, but not rename,
  re-scope or delete it. The CLI extracts declarations by AST and generates a
  `SystemRoleName` union, so naming a role that does not exist fails the build,
  and a role granting a scope no `defineScope` declares fails it too.

  Removal is additive on the same terms as `defineScope`: deleting a declaration
  leaves an inert row rather than revoking everyone's grant mid-deploy.

  `ScopeService` gains `syncSystemRoles`, `findStaleSystemRoles` and
  `pruneSystemRoles`; `Role` gains `system` and `declared`. Implementations
  enforce immutability through the shared `assertRoleIsMutable` /
  `assertRoleNameAvailable` guards rather than each inventing the rule.

- ba6cc08: Security hardening: removed the gopass secret service and stopped MCP internal errors leaking stack traces.

  **Breaking:** `GopassSecretService` and the `@pikku/core/services/gopass-secrets` subpath export are gone. The service shelled out to the `gopass` binary and its key validation accepted `../`, so a caller-supplied key could traverse out of the configured prefix namespace and read secrets outside it. Rather than harden a shell-out that few projects used, the service is removed. Anyone importing it should implement `SecretService` against their own secret backend. Pre-0.13 breaking changes still ship as a patch.

  MCP internal errors (JSON-RPC `-32603`) previously always attached `data: { message, stack }`, handing any MCP client an internal stack trace. That payload is now gated on `exposeErrors`, which defaults to `!isProduction()` — the same convention `handleHTTPError` already uses. In production a client receives a bare `Internal error` with no `message` and no `stack`; `RunMCPEndpointParams` accepts an explicit `exposeErrors` to override the default.

- a2e21e5: Keep the persona runtime off the production barrels

  `@pikku/core/services` exported `HttpPersona`, `createHttpPersonas` and
  `readScenarioHttpResponse` as values, and `@pikku/core/workflow` exported
  `readScenarioHttpResponse` and `postScenarioJson`. Both are barrels a production
  server imports, and `http-personas` reaches the actor-flow conversation runner
  and through it the agent runner — so signing-in-as-a-persona machinery sat in the
  module graph of every app that imported services.

  Tree-shaking only removes that if you bundle. An unbundled Node or Lambda deploy
  loads whatever the graph names, which is the case this matters in.

  The values now come from `@pikku/core/persona`, which is where the rest of the
  persona API already lives. **Types stay exactly where they were** — `import type`
  erases, so it costs a bundle nothing, and moving them would put core in a cycle
  with the code that describes its own function types.

  `serialize-personas` generates the new import, so a regenerated
  `pikku-personas.gen.ts` picks it up with no edit. Anything importing these four
  values from `@pikku/core/services` or `@pikku/core/workflow` changes the
  specifier to `@pikku/core/persona`; the names and signatures are unchanged.

  A test walks each barrel's value-import graph and fails if scenario runtime
  reappears, so this cannot regress quietly.

- 457cb25: Let a persona do a real job in production, and say where it may act.

  A persona was only ever a test subject: something you pointed at a stage to find
  out what the product does wrong. But the same declaration — a name, a job, the
  roles it holds and what it is trying to get done — describes a teammate doing
  the work for real, and nothing about the engine cared which one it was.

  Four changes make that difference explicit and enforced.

  **`environments` moves to the top level of `pikku.config.json`**, out from under
  `scenarios`. It was never a scenario's anything: `persona run` targets one, and
  now so does `persona sync`. An environment may be flagged `production: true` —
  a flag rather than a reserved name, because projects call it `prod`, `live` or
  `eu-prod`, and more than one environment can be production.

  **A persona may name its `environments`.** Omitting them means every configured
  environment _except_ the production ones, so nothing reaches production by being
  forgotten. Naming a production environment requires `disposition: 'accountable'`.
  The rule is checked twice, on purpose: the inspector refuses to generate a
  declaration that breaks it, and sign-in re-checks against the environment
  actually resolved — the build check trusts the file, and the run check does not
  trust which artifact got deployed. An unresolved environment fails closed.

  **`disposition: 'accountable'`** is that production disposition. It sits opposite
  `adversarial` on the intent axis rather than the care axis: what it changes stays
  changed, every call is recorded against its name, and it stops to ask rather than
  acting and reporting afterwards. Alongside it, **agents now appear in a persona's
  computed catalogue**, gated by the same scopes as the RPCs — an agent is reached
  rather than declared, so a persona finds the specialists its roles unlock and
  chooses between calling the API itself and handing the work over. That also fixes
  a latent gap: `talkTo` was wired at the target but never advertised in the
  instructions, so it was never used.

  **`pikku persona sync <environment>`** provisions them: it creates each account
  and applies the roles it declares, additively, and never revokes. Seeding is test
  data and `db seed` does not run in production; a teammate doing a real job still
  needs an account and its grants. It needs both halves of an environment — its API
  to sign the person in, its database to write the grants — and `--dry-run` reports
  who would be provisioned, with what, and why anyone was skipped.

  In the console, a virtual user now says where it may act — the environments it
  named, or the rule when it named none — and its dossier carries the `sync`
  command alongside the `run` one, because the account is not a by-product of a
  run. `accountable` reads as a disposition like the rest.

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

- 0e0f6eb: Add virtual users: LLM-driven synthetic users that work a real stage in
  character.

  A scenario proves a path somebody thought of. A virtual user works the same
  ground without the script — it signs in as a declared persona over the app's own
  auth, is handed the scenarios' BDD prose and the schema of every endpoint it may
  reach, and decides for itself what to do. It asserts nothing; a run produces
  findings, and their absence only ever means "not this time, not with this seed".

  There is nothing extra to declare. A persona with a `disposition` is a virtual
  user, and running it is what makes it one — see the `definePersonas` changeset
  for the declaration itself. Listing, describing or running one never loads the
  app: the inspector reads the literal declaration, the CLI writes
  `scopes/pikku-personas-meta.gen.json`, and `MetaService.getPersonasMeta()`
  serves it.

  **Dispositions are engine dials, not prose.** Each carries its own intent weights
  (continue / suspend / resume / abandon), temperature, re-read and repeat rates,
  and switches: `careless` puts things down and picks them up in the wrong order,
  `newcomer` starts with no memory, `auditor` is never offered a mutation,
  `adversarial` is shown the catalogue its roles do not cover — being offered a
  call it should not be able to make is the test — while those roles stay live as
  the oracle, so a success outside them is authorization drift rather than a pass.

  **Nothing is retrieved against.** The whole reachable catalogue goes into the
  instructions (~8k tokens on a 430-RPC project, cached for the run), because a
  ranking function would make the user only as adventurous as the ranking and lose
  exactly the endpoints worth stumbling into. Schema first: an endpoint must be
  described before it may be called.

  **No money in core.** The engine counts steps, calls, mutations and tokens; what
  they cost is the app's to decide through `stop(tally)`.

  CLI: `pikku persona list` and `pikku persona run <environment> [name]`, with
  flags overriding a declaration for reproduction (`--seed`, `--steps`,
  `--disposition`). Spending is a run flag too — `--steps`, `--mutations` and
  `--duration` bound a run, because how much you will spend today is not a fact
  about a person. Console: a Virtual Users screen beside Scenarios, built out of
  core's own derivation functions so it shows a run's actual inputs rather than a
  second implementation of them.

  `dev-ai-runner` now ships its own `@pikku/ai-vercel` and
  `@ai-sdk/openai-compatible` instead of requiring them from the project. Behind a
  proxy one openai-compatible provider answers for every prefix, so there was never
  a per-vendor package worth making somebody install; the project's copies still
  win when it has them, and both load from the same place or neither does.

## 0.12.72

### Patch Changes

- 384e484: Apply schema defaults, which nothing was ever filling in

  A `default` on an input property reaches the generated JSON Schema and keeps
  that property out of `required`, so a call that omits it validates. Nothing
  then filled it in: JSON Schema validators are pure by specification, and
  neither `@cfworker/json-schema` nor Ajv (without `useDefaults`) annotates the
  instance being checked. The function received `undefined` for a property its
  own generated type declares as present.

  That is the worst shape the mismatch can take. Validation permits the omission,
  the type promises a value, and the body reads `undefined` — so it surfaces far
  from its cause, as `const offset = (page - 1) * limit` evaluating to `NaN` and
  `.limit(undefined)` reaching the database on a paginated call made with no
  arguments.

  Defaults are now filled in before validation, on every path. Deliberately not
  gated on `coerceDataFromSchema`, the flag guarding the neighbouring coercion
  step: that flag is about decoding transport-encoded values (a query string's
  `"1,2"` into an array) and is absent on a direct RPC invocation. A default
  belongs to the schema rather than to the transport a call arrived on, so
  gating it there would fill defaults over HTTP and skip them on RPC.

  Filling is by presence rather than truthiness, so a supplied `0` or `false`
  survives, and a call made with no arguments at all still gets its defaults.
  Values are cloned, because an object or array default would otherwise be a
  single mutable instance shared by every request in the process — one request's
  `push` showing up in the next.

  Nothing needs to change in generated types or call sites: both were already
  written as though defaults worked. This makes them true.

- b5a73fb: fix: stop leaking internal error detail and bound the request body size

  HTTP error responses no longer forward an error's `payload` or its raw `message` for
  registered 5xx errors — those responses carry the registered error message instead, so an
  internal error that happens to hold a `payload` cannot leak it to the client. Errors
  registered with a 4xx status keep their message and payload, and `exposeErrors` still
  surfaces the full detail outside production.

  `PikkuFetchHTTPRequest` now caps how much of a request body it buffers, rejecting the
  declared `content-length` up front and measuring the stream as it arrives so a lying or
  absent header cannot exhaust memory. Exceeding the limit throws `PayloadTooLargeError`
  (413). The ceiling defaults to 10MB and is configurable via the new `maxBodySize` option on
  the constructor and on `RunHTTPWiringOptions`.

- 6be5ab0: Security hardening: removed the gopass secret service and stopped MCP internal errors leaking stack traces.

  **Breaking:** `GopassSecretService` and the `@pikku/core/services/gopass-secrets` subpath export are gone. The service shelled out to the `gopass` binary and its key validation accepted `../`, so a caller-supplied key could traverse out of the configured prefix namespace and read secrets outside it. Rather than harden a shell-out that few projects used, the service is removed. Anyone importing it should implement `SecretService` against their own secret backend. Pre-0.13 breaking changes still ship as a patch.

  MCP internal errors (JSON-RPC `-32603`) previously always attached `data: { message, stack }`, handing any MCP client an internal stack trace. That payload is now gated on `exposeErrors`, which defaults to `!isProduction()` — the same convention `handleHTTPError` already uses. In production a client receives a bare `Internal error` with no `message` and no `stack`. `RunMCPEndpointParams` accepts an explicit `exposeErrors` to suppress the detail outside production as well; it cannot force the detail on in production, because the check is `exposeErrors && !isProduction()` — again matching `handleHTTPError`.

## 0.12.71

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

- 09973b9: Scenarios, features and steps no longer reach a deployment.

  Steps were already held back from the app bootstrap, so a deployed server never imported a step body. Everything _about_ a scenario still travelled with the application: a `pikkuScenario(...)` is a function, so its name, schemas and hashes sat in the app function meta; the schemas it and its steps validate against sat in the app's `register.gen.ts` — on one project 458 of the 582 registered schemas belonged to tests; its name sat in the internal RPC meta; and because a scenario is _also_ a workflow, the inspector synthesised a `wf-orchestrator-<scenario>` queue worker for each one. The deploy analyzer, which reads inspector state rather than the partitioned codegen output, then read all of it back as application code: a unit per scenario, a `WorkflowDefinition` per scenario, and a real queue per scenario. A 13-scenario suite turned into 13 production queues named after tests, waiting for a provider to create them.

  The existing scenario/app partition is now applied everywhere it was missing. `FunctionRuntimeMeta` gains a `scenario` marker (the counterpart of `scenarioStep`) so a scenario body is recognisable without walking the workflow graph; scenario bodies join their steps on the scenario side of the function-meta and registration split; schemas only a scenario or step needs are written and registered under `.pikku/scenarios/schemas/` and imported by the scenario bootstrap alone; scenario names are dropped from the internal RPC meta; no orchestrator queue worker is synthesised for a scenario; and the deploy analyzer drops both scenario functions and scenario workflows before it decides what a deployment contains.

  The MCP metas are keyed by wiring rather than by function, so a scenario wired as an MCP tool, resource or prompt was the one id that still reached the manifest after the function and workflow filters — as an endpoint on the gateway plus a gateway dependency on a unit that was never emitted. Those ids are now filtered too.

  `scenarioSchemaDirectory` is rejected when it resolves to the same directory as `schemaDirectory`. A schema write owns its directory — it emits `register.gen.ts` and prunes every schema file its own required-set does not name — so sharing one would replace the application register with the scenario-only one and delete the app's schema files, which nothing downstream can detect.

  Nothing changes for `pikku scenario run` — the scenario bootstrap still registers every scenario, feature, step, meta and schema. What changes is that a bundle stops carrying them.

## 0.12.70

### Patch Changes

- 539ee0b: Give browser scenario steps a shared way to name an element: `browser.locate(selector)`. `TestIdSelector` (test id, `prefix`, `where` data attributes, `containing` text, `within` scope) is declared in core so a step's input stays structural, and `@pikku/playwright` resolves it against the page — applying `:visible` by default, since Mantine layouts routinely mount a hidden copy of a control.
- a1a6816: Let a scenario actor declare the scopes and roles it holds

  `scenarios.actors.<name>` in `pikku.config.json` now takes optional `scopes` and
  `roles`, carried through to `scenarioActorConfigs`. Pikku never applies them —
  which scope store exists and which roles have been created is the app's own — so
  the generated actors file also exports `scenarioActorList`, the registry widened
  to `ScenarioActorConfig`, which is what a seed needs to read an optional field
  off every actor.

- dc3e11e: Generate scenarios, features and scenario steps into `.pikku/scenarios/` with their own bootstrap, so a deployed server never imports a step body.

  A `pikkuScenarioStep` body is an ordinary pikku function and a `pikkuScenario` is an ordinary workflow, so codegen wired both into `pikku-functions.gen.ts` and `pikku-workflow-wirings.gen.ts` — the files every server's bootstrap imports. A project's steps, and whatever a step imports (Playwright, fixtures, assertion helpers), therefore shipped in production. The e2e project's app bootstrap pulled in 20 step modules and 7 scenarios this way.

  Codegen now partitions on the flags that already existed — `scenarioStep: true` in function meta and `source: 'scenario'` in workflow meta — and emits:

  ```
  .pikku/scenarios/pikku-scenario-functions.gen.ts       addFunction for every step
  .pikku/scenarios/pikku-scenario-functions-meta.gen.ts  step meta, merged onto the app's
  .pikku/scenarios/pikku-scenario-wirings.gen.ts         addWorkflow + addFeature
  .pikku/scenarios/pikku-scenario-wirings-meta.gen.ts    scenario meta, merged onto the app's
  .pikku/scenarios/meta/*.gen.json                       per-scenario graph meta
  .pikku/pikku-bootstrap-scenarios.gen.ts                imports the app bootstrap, then the above
  ```

  `pikku scenario run` is the only thing that loads `pikku-bootstrap-scenarios.gen.ts`; `pikku dev` and `pikku serve` keep loading `pikku-bootstrap.gen.ts`. Bundling the e2e app bootstrap now resolves **zero** scenario or step modules.

  Both meta files _merge_ rather than replace — `pikkuState(…, 'meta', value)` is a wholesale setter — and each imports the app meta file it merges onto, so the ordering holds regardless of entry point. Features move wholesale to the scenario side: `serializeWorkflowRegistration` no longer emits `addFeature` at all.

  `LocalMetaService` reads the new locations alongside the old ones (`scenarios/meta` in `getWorkflowMeta()`, `pikku-scenario-functions-meta.gen.json` in `getFunctionsMeta()`), so the console's scenario list and function meta are unchanged — those read from disk, not from the bundle. Scenario meta left behind in `workflow/meta` by an earlier CLI is removed on the next codegen, so it cannot be served as a stale duplicate.

  **Not included:** a scenario step's input/output JSON schemas still register in the app's `schemas/register.gen.ts`. They are inert data rather than a module edge, and splitting them safely means deriving "required only by a step" across every other schema consumer — a wrong answer there unregisters a schema the server validates against.

- 24da616: `createCookieJar` is now the one place a scenario keeps a session. `HttpScenarioActor` is built on it rather than tracking a single cookie string of its own, which means it follows a cookie the target rotates on any response — previously only the sign-in response was read, so a rotated session cookie was dropped and the only recovery was the 401 re-login.

  It is exported from `@pikku/core/workflow` because a step driving a real auth client SDK needs the same thing an actor does.

  Two fixes to what the jar holds. A `Set-Cookie` with an empty value is how a target **deletes** a cookie, so the name is now dropped rather than held with a value that says it is gone; and a `cookie` header the caller already set is merged with the jar's rather than silently replaced, which matters when the jar is handed to an SDK as its `customFetchImpl`.

  `HttpScenarioActor` no longer reads `jar.empty` to decide whether it is signed in — it tracks the sign-in. `empty` is a fact about the jar, not about the session: a target that sets a CSRF or locale cookie before anyone signs in filled it, which made the actor skip its first `login()` and send that call unauthenticated, and made the "sign-in returned no session cookie" guard pass without a session ever being established. That guard now checks the sign-in response's own `Set-Cookie`.

- 04bfe3f: Scenarios get a fresh browser each time, a failure report worth reading, and a formatter that owns the output.

  Three changes that only make sense together.

  **A scenario no longer inherits the last one's browser.** `ScenarioBrowserProvider` gains an optional `reset()`, called between scenarios: every actor's context — cookies, storage, open pages, in-page listeners — is discarded, while the browser itself stays up. Before this, one browser context per actor lived for the whole run, so scenario 2 started signed in as whoever scenario 1 left behind. The boundary is the context rather than the browser because that is where the isolation actually lives, and re-opening one costs milliseconds instead of a relaunch. `reset()` runs _before_ each scenario, so the last one's window is still there to look at when a headed run stops.

  **A failure says what happened.** The runner reported `run.error.message` and nothing else — which for a browser step is "Timed out waiting for selector" with every useful detail removed. `ScenarioBrowserProvider` gains an optional `captureFailure(label)`, and the driver's page diagnostics (console errors, uncaught exceptions, failed requests, 4xx/5xx API responses) — collected all along and until now thrown away — are reported under the failing step, with a screenshot written to `<outDir>/scenario-failures`:

  ```
    ✗ failed at: Then  the admin sees the edit button
      Timed out waiting for selector button[title="Edit function"]
      browser (admin): http://localhost:4077/console/functions
        console:    TypeError: x is not a function
        api:        500 /api/rpc/console:readFunctionSource
        screenshot: .pikku/scenario-failures/code-editor-admin.png
      at readsFunctionSource (…/code-editor.steps.ts:71:5)
  ```

  Stacks are trimmed to the project's own frames, because the framework's are never the bug; `--trace` keeps all of them. An expected failure (a `PikkuError`) prints its message alone — a stack adds nothing to a deliberate one.

  **A failed scenario now shows its ladder at all.** It did not before, for a reason that took a live run to find: an inline run that fails throws out of `startWorkflow` instead of returning `{ runId }`, so the runner never learned the id of the one run whose steps were worth reading — and fell back to the run error alone. `startWorkflow` gains an `onRunCreated` option, called the moment the run exists, which is the only point guaranteed to happen whether the run goes on to pass, fail or suspend. A failure now prints every step that ran, marks the one that didn't, and names it in `✗ failed at:`.

  A browser timeout's `message` carries its entire call log, so the summary line and the ladder row take its first line only — the block underneath still prints all of it. Three copies of the same paragraph, one of them wrapping mid-table, is not a report.

  **All of that output now goes through one formatter.** `formatScenarioReport(report)` takes a plain serialisable report — no Maps, no meta handles — and returns the lines to print, the way `deploy plan` already works. Joining a run to the prose that declared it stays in `scenario-ladder.ts`, where the inspector state is; laying it out is the formatter's job. A second reporter (JSON, JUnit) is now a function rather than an excavation.

  **Browser drivers are pluggable.** `scenarios.browserDriver` in `pikku.config.json` names the package that drives `browser: true` steps; it defaults to `@pikku/playwright` but nothing requires it. A driver is any package exporting `createScenarioBrowserProvider(options)` — or a provider class — returning an object with `sessionFor()` and `close()`. `reset()` and `captureFailure()` are optional, so a driver written against the earlier interface keeps working: it simply offers no isolation and no diagnostics. A package that is neither says so, instead of failing later in a way nobody can read.

- 5962e51: Add `pikkuFeature`, a grouping primitive for scenarios.

  A feature groups scenarios the way gherkin's `Feature:` groups `Scenario:`, and gets `Examples:` for free as an ordinary loop:

  ```ts
  export const credentialFeature = pikkuFeature({
    name: 'Credential API',
    tags: ['credential'],
    before: startsMockOAuthServer,
    after: stopsMockOAuthServer,
    scenarios: [
      credentialLazyLoadScenario,
      ...['stripe', 'google', 'hmac-key'].map((name) => ({
        scenario: credentialRoundTripScenario,
        data: { name },
      })),
    ],
  })
  ```

  - Scenarios are referenced by **imported identifier**, not by string name, so a renamed or deleted scenario is a compile error rather than a silent skip. A `{ scenario, data }` entry's `data` is typed against that scenario's own input.
  - Feature hooks run **once around the whole group** (`before → a → b → c → after`), not per scenario, and `after` runs in a `finally`. Per-scenario setup stays the scenario's own `before`; gherkin's `Background:` is deliberately not expressible.
  - A scenario's effective tags are its own plus its feature's, so `--tags credential` selects through the feature.
  - New `--features` selector on `pikku scenario run`, and `pikku scenario list` now prints features with their scenarios indented. Every filter narrows the same plan, so narrowing a feature to two of its five scenarios still runs its hooks exactly once around those two.
  - The **feature is the run unit**: `--flows` on a scenario whose every feature entry carries `data` errors and names the features containing it, because the feature is what supplies that data. A scenario referenced bare anywhere, or in no feature at all, still runs standalone.

  `pikkuFeature` infers its scenario list with a `const` generic, so `CoreFeature['scenarios']` is `readonly` — otherwise the emitted `addFeature(id, feature)` call does not typecheck.

  Membership is resolved at runtime by object identity — `pikkuScenario` returns its config verbatim, so a feature holds the very object that was registered. That is what lets the scenario list be built by a loop, which no static analysis could enumerate. It also means a scenario constructed inline inside a feature is never registered, and is reported as unresolved rather than silently running as something else.

- 5962e51: Add `before` / `after` hooks to `pikkuScenario`, and make an unextractable scenario a hard error.

  A scenario config now takes `before` and `after`. Both have the same signature as `func` — `(services, data, wire)` — with the return value discarded, so there is no new type to learn and a hook reaches the app the same way the body does, through `wire.actors`:

  ```ts
  export const credentialScenario = pikkuScenario({
    title: 'A credential is loaded on first use',
    tags: ['scenario', 'credential'],
    before: resetsCredentials,
    after: removesInstalledAddon,
    func: async (services, data, { scenario, actors }) => { ... },
  })
  ```

  - `before` throwing skips the body and fails the run, but `after` still runs.
  - `after` always runs, in a `finally`. Throwing fails a run that would otherwise have passed; on an already-failed run it attaches as the `cause` and never replaces the original error.
  - Neither runs when the run is suspended or waiting — teardown only fires at a terminal outcome.
  - Hooks are not ladder rows: the runner records nothing for them, and a failure is labelled by phase via the new `ScenarioHookError`.
  - Hooks are scenario-only. A `before`/`after` on a `pikkuWorkflowFunc` never runs — a workflow is durable and resumable, so a callback that reran on every replay would have no honest meaning.

  Two fixes that scenarios needed to be safe to write:
  - A closure in a complex-workflow or scenario body is no longer held to the DSL statement whitelist. A single `try`/`catch` inside any callback previously failed extraction, and the fallback path understands `do`/`sleep` but not `step`/`given`/`when`/`then` — so the scenario registered with **zero steps** and passed vacuously, with no diagnostic. Plain DSL workflows still descend into callbacks, which is what validates fanout bodies.
  - New `PKU679`: a scenario that fails DSL extraction is now a critical error and refuses to register, instead of silently registering empty. A scenario that declares no input parameter at all is legitimate and still extracts.

- cd6453c: `ScenarioHttpResponse` is what an actor's transport answers with.

  Nothing about the shape (status, ok, body) is RPC-specific — it is an HTTP response with its body already drained — so it is not named for RPC, and it carries `serialized`, the body as text. `readScenarioHttpResponse(res)` is exported so a step that has to reach past `invokeRaw` for a non-RPC route drains the response the same way instead of inventing its own record, and `invoke`'s refusal error quotes the raw text, so an HTML or plain-text error body says what went wrong instead of `"undefined"`.

  Both are generic in the body — `readScenarioHttpResponse<{ runId?: string }>(res)` — defaulting to `unknown`. A body that will not parse as JSON is carried as its raw text rather than dropped.

  The whole scenario-actor surface is new and unreleased, so there is nothing here to migrate from.

- a436645: Redesign the console's scenarios screen as living documentation of a project's BDD features.

  The inspector now statically extracts `pikkuFeature` declarations — name, description, tags, the scenarios each one groups (including `{ scenario, data }` examples), and whether it declares `before`/`after` — and the CLI writes them to `<outDir>/scenarios/features.gen.json`, which `MetaService.getFeaturesMeta()` reads and the console addon returns from `getAllMeta`.

  The scenarios page reads that back as a document: features on the left, and on the right the selected feature's scenarios, each rendered as the given/when/then ladder of prose its author actually wrote, with repeats shown as `for each x in xs`, `Examples:` tables for parameterised entries, skip reasons stated rather than hidden, and each scenario's cast of personas inline. The Flows/Personas segmented control is gone; tags filter the document the same way `pikku scenario run --tags` filters a run.

- 46cf63e: Scenario personas — the KIND of person, separate from the body that signs in

  `scenarios.actors` conflated two things: who a kind of person is, and which
  synthetic user a step runs as. That works until a scenario needs two of the same
  kind — tenant isolation, peer sharing, a member hitting another member's row —
  at which point the registry grows two near-identical entries and neither says
  they are the same kind of person.

  `scenarios.personas` now declares the kinds:

  ```json
  "scenarios": {
    "personas": {
      "owner": { "description": "Owns their own entries", "primary": true },
      "viewer": { "description": "Someone the owner shares with", "proficiency": "casual" },
      "reminders": { "description": "The app sending reminders", "kind": "system" }
    }
  }
  ```

  A persona carries only what is true of that kind of person for the app's whole
  lifetime — `description`, `primary` (whose experience the product is), `kind`
  (`person` or `system`), `proficiency` (`casual` or `power`). What someone is
  trying to get done, and the circumstances they are doing it in, belong to the
  scenario, not to them.

  Actors are materialised from personas, so the common case — one body per kind —
  needs no `actors` block at all. Declare an actor by hand only for a second body
  of one persona:

  ```json
  "actors": { "ownerB": { "persona": "owner", "email": "owner-b@actors.local" } }
  ```

  A `system` persona mints no actor: there is nobody to sign in.

  Resolution is shared by codegen and `pikku scenario run` (previously three
  independent reads of `config.scenarios.actors`), so the generated
  `scenarioActorConfigs` — and therefore the `ScenarioActorName` union that types
  `wire.scenarioStep.actor` — always matches the registry a run builds. Two actors
  sharing an email is now an error rather than a silently-shared user row, which
  is exactly the bug a second body exists to catch.

  Fully backwards compatible: an actor with no `persona` resolves as its own
  implicit persona, and a project with no `personas` block is untouched.

  Because "persona" now names a config entity, actor-flow no longer uses it for
  "the actor config the LLM plays": `RunConversationParams.persona`/`personaName`
  are now `actor`/`actorName`, and the exported `PersonaLLM` type is `ActorLLM`.
  The `'in-persona'` approval policy value is unchanged — it is the English idiom
  ("stay in character"), not a reference to a declared persona.

- 9e666bc: `postScenarioJson(url, { body, headers })` — one way for a scenario step to POST JSON at a route and keep what came back.

  Every step that reaches past an actor was writing this by hand, and the copies had drifted. Two of them answered `response.json()`, which discards the status and **throws outright** when the target answers an empty body or an HTML error page — so a refusal, which is the expected outcome of a permissions scenario, surfaced as a parse error instead of as data. It returns a `ScenarioHttpResponse`, never throws on a non-2xx, and takes an optional `fetch` so a call that has to keep a session can be sent through a `ScenarioCookieJar`.

  `ScenarioHttpResponse` and `readScenarioHttpResponse` are now generic in the body: `postScenarioJson<{ runId?: string }>(…)` types `body` at the call site instead of casting at every use. The default is still `unknown`, so nothing that omits the parameter changes.

  `body`'s doc now says what it always did: a body that will not parse as JSON is carried as its raw text, not dropped.

- 1c841d8: Move the scenario engine off `PikkuWorkflowService` onto a `PikkuScenarioService` the runner constructs, so no production bundle carries it.

  Scenario support was built as members of `PikkuWorkflowService` — the class every Pikku server instantiates. A bundler drops an unused _module_, never an unused class _member_, so every deployed app was shipping the step runner, the lifecycle-hook runner, the actor registry, the browser-provider hooks and the `expectEventually`/`expectError`/`expectService` assertion wire, whether or not it had a single scenario. `resolveScenarioActors` pulled the HTTP actor client — and the AI persona conversation loop behind it — in with them.

  All of it now lives in `PikkuScenarioService`, exported from a new `@pikku/core/scenario` entry point and reached only by `pikku scenario run`:

  ```ts
  import { createScenarioRunner } from '@pikku/core/scenario'

  const { workflowService, scenarioService } = createScenarioRunner()
  ```

  Measured with esbuild against `InMemoryWorkflowService`: the production bundle drops 35 KB and every `sign-in/actor`, `runConversation`, `expectEventually` and `ScenarioHookError` occurrence, along with the scheduler runner that `wire.runScheduledTask` pulled in. The one remaining `scenarioStep` reference in a production bundle is the RPC guard that refuses to expose a step over `/rpc` — a security check, not scenario machinery.

  `PikkuScenarioService` is **not** a workflow service. A scenario is not a different kind of run — it is the same durable run with a step vocabulary on top — so it is installed onto one rather than subclassing it. `PikkuWorkflowService` gains a single `setRunExtension(create)` slot, and calls the installed `WorkflowRunExtension` at six points: `attachRunContext`, `detachRunContext`, `decorateRunWire`, `decorateWorkflowWire`, `onBeforeRunFunc`, `onAfterRunFunc`. Nothing on that interface names scenarios.

  The extension is built from a `WorkflowRunEngine` handle the service hands it — `inlineStep`, `updateRunStatus`, `onChildWorkflowFailed`, `verifyStepName` — which is what lets a scenario record a durable step without any of those becoming public API on the service every production app instantiates.

  ```ts
  const workflowService = new InMemoryWorkflowService()
  const scenarioService = workflowService.setRunExtension(
    (engine) => new PikkuScenarioService(engine)
  )
  ```

  `{ actor }` on a workflow step is deliberately **not** part of the move: `scenario.do(name, rpc, data, { actor })` dispatches through the base wire's `do`, so the actor branch stays in `rpcStep`.

  **Behaviour change:** a scenario started on a _server_ rather than through the runner (the console can start any registered workflow by name) no longer resolves actors or runs `before`/`after` hooks — a server's workflow service is not a scenario service. Run scenarios with `pikku scenario run`.

- 47478a4: Let a scenario declare why it is held out of a default run.

  `pikkuScenario({ skip: 'why' })` keeps the scenario in the plan and reports it as `SKIP <name> (<reason>)` on the ladder, instead of the alternatives available until now: deleting it, commenting it out, or leaving it red. Naming it directly with `--flows` clears the quarantine and runs it; selecting the feature it belongs to does not, because a feature is a group and running the group should not silently drag a quarantined member in.

  The run report's `skipped` list now carries a reason per scenario rather than assuming `--no-browser`, so a browser scenario held back on a machine with no browser reads differently from one the project quarantined itself.

  `@pikku/console` gains a test id on the addon detail page's Setup tab, which was previously only reachable through its translated label.

- 9e666bc: Settle what a scenario step imports from `@pikku/core/workflow`.

  Core carries what the scenario runtime contract needs — the step wire, the browser-driver interface, the transport's response shape — and what core itself implements. Two helpers that had been promoted alongside them are neither, and are not exported: `describeValue`, a one-line formatter for an assertion message, and `readScenarioSseEvents`, a general SSE reader with a scenario-flavoured name. Both are a test suite's own vocabulary, with no consumer inside the framework; a project that wants them owns them, at three and twenty lines. Neither shipped, so nothing to migrate.

  What stays, and why:
  - `requireActor(scenarioStep)` / `requireScenarioEnv(scenarioStep)` — narrow the optional halves of the step wire, naming the step and what to pass.
  - `pollUntil(attempt, { timeoutMs, intervalMs })` — retries until `attempt` answers anything but `undefined`, then answers with it. Reaching the deadline answers `undefined` rather than throwing, because only the caller knows what was being waited for and can say so. `@pikku/playwright` waits on it too.
  - `createCookieJar` and `readScenarioHttpResponse` / `postScenarioJson` — `HttpScenarioActor` is built on all three, so a step producing the same record reaches the same function.
  - The browser-driver interface, and the reporter's `composeStepProse` / `renderStepTemplate`.

  The export list is now grouped by who imports it — writing a step, driving a browser, reporting a run — rather than by the order the exports were added.

- 5962e51: Add `template` to `pikkuScenarioStep`, so a step's reported prose names the values it was called with.

  `description` documents what a step does, for the console and for whoever reads the source. `template` is what a reader of the report sees, with `{placeholders}` filled from the input the step was actually called with:

  ```ts
  export const seesAddonCard = pikkuScenarioStep<
    { packageName: string; state?: 'installed' | 'available' },
    { visible: true },
    true
  >({
    name: 'seesAddonCard',
    description: 'sees an addon in the gallery',
    template: 'sees {state} addon {packageName}',
    browser: true,
    func: async (_services, { packageName, state }, { browser }) => { … },
  })
  ```

  ```
  Then  the admin sees at least 10 addons on offer          ✓  3ms
  When  the admin searches for stripe                       ✓  10ms
  Then  the admin sees available addon @pikku/addon-stripe  ✓  77ms
  ```

  Previously the only way to get that was a `description` at every call site, which meant writing the sentence once per call rather than once per step — and a call site that forgot it reported the same sentence three times in a row.
  - A placeholder with no recorded value renders as nothing and the surrounding whitespace collapses, so an omitted optional input reads as a shorter sentence rather than leaking a literal `{state}` into the report. Type placeholder values so they read as words (`state?: 'installed' | 'available'`, not `installed?: boolean`).
  - A call-site `description` still wins, the same way it already won over the step's `description`.
  - `renderStepTemplate` is exported from `@pikku/core/workflow` alongside `composeStepProse`, so the CLI reporter and the console render identically.

  Scenario steps now record their input on the run (`inlineStep` persisted `null` for every inline step, so there was nothing for a reporter to interpolate). This is what `getRunSteps` already exposes as `data` for RPC steps.

  A step called from a loop gets its template too. Its durable name is built at runtime (`sees @pikku/addon-todos`) from a declaration the static meta records verbatim (`sees ${packageName}`), so the two can never match by name — it used to fall back to the bare name, with no keyword, actor or template:

  ```
          sees @pikku/addon-console                              ✓  85ms
  Then    the admin sees installed addon @pikku/addon-console    ✓  92ms
  ```

  The join is by **step function**. A scenario step is dispatched by name exactly as an RPC is, so it now records that name in the run's existing `rpcName` slot — no new field, no schema change in any workflow store. Nothing dispatches off that value anywhere; step identity always comes from the code being replayed.

  To keep the slot honest, a scenario step is now its own **kind of RPC**, alongside public / private / remote: `FunctionMeta.scenarioStep` marks it, and `rpcExposed` refuses it even if something marks it `expose: true`. Steps were already left out of the RPC registry; this makes "never network-callable" a property the runtime enforces rather than one the registration path happens to produce.

  `collectScenarioStepProse` now returns `{ byStepName, byStepFunc }` rather than a bare `Map`, and `buildStepLadder` takes that. The step name still wins; the function index only decides steps recorded under a name no declaration carries, and a function called from several sites that disagree on their prose is left out rather than guessed at.

- 5962e51: Add `pikkuScenarioStep` — named, typed scenario steps whose body is an ordinary pikku function.

  A scenario step is referenced by typed string name, the same way `workflow.do` references an RPC, and is checked against a generated `FlattenedScenarioStepMap`:

  ```ts
  export const buysAnApple = pikkuScenarioStep({
    name: 'buysAnApple',
    description: 'buys an apple',
    func: async (services, data: { qty: number }) => { ... },
  })

  await scenario.given('buys an apple', 'buysAnApple', { qty: 1 }, { actor: actors.shopper })
  // renders: Given the shopper buys an apple
  ```

  - `given`/`when`/`then` are sugar over `step`, setting only the prose prefix. The runner renders a step ladder from the recorded run.
  - Steps default to `retries: 0` — a failed assertion is not retried.
  - Steps are deliberately **not** registered as RPCs, so a browser-driving step is never network-callable.
  - `browser: true` steps receive a browser handle on the wire. `@pikku/playwright` is a new package providing the Playwright-backed provider, signing each actor's browser context in through the same actor path the HTTP actors use. Without a provider, `pikku scenario run --no-browser` **skips** browser scenarios instead of failing them.
  - New diagnostics: PKU677 (a `browser: true` step called without an actor) and PKU678 (a step target that is not a static string literal).
  - Fixes `--no-<flag>` boolean negation in the CLI command parser, which previously parsed as an unknown option.
  - Fixes PKU673 (a scenario func destructuring services), which never fired because it ran before function meta existed; it now runs in post-processing.
  - Fixes scenario/workflow steps nested in `for...of` and `Promise.all` being dropped from workflow meta.

- 61b9bf8: Type a scenario actor's `invoke` over the project's exposed RPC map, and give a step the environment it targets.

  `ScenarioActor` is now generic in the RPC surface it can reach, and the generated `pikku-scenario-actors.gen.ts` binds it to `FlattenedRPCMap` — exactly the `/rpc/:name` surface an HTTP actor can reach. An unknown RPC name or a payload of the wrong shape is a compile error rather than a 400 mid-run, and the result is narrowed instead of `unknown`:

  ```ts
  const listed = await actor.invoke('todos:listTodos', { limit: 5 })
  const todos: string[] = listed.todos
  ```

  `wire.scenarioStep.actor` stops being `any`: `PikkuWire` takes the project's actor registry as a type argument, threaded through the generated function types. The actors file is now written even for an empty registry, so `TypedScenarioActors` is always a resolvable import.

  Alongside it:
  - **`invokeRaw(rpcName, data, { headers })`** on `ScenarioActor`, reporting `{ status, ok, body }` rather than throwing. A refusal is the expected outcome of a permissions or scopes scenario, and `invoke`'s error truncates the body naming which scope was missing. `invoke` is now `invokeRaw` plus a throw on `!ok`. The `headers` option is how a step expresses an identity the actor registry cannot.
  - **`scenarioStep.env`** — `{ apiUrl, appUrl? }`, from `scenarios.environments[<environment>]`. Steps run in the CLI process, where there is no `variables` service, so without this every raw-HTTP step would reach for `process.env`. A run started on a server falls back to its own `API_URL`/`APP_URL`.
  - **`requireActor(scenarioStep)` and `requireScenarioEnv(scenarioStep)`** exported from `@pikku/core/workflow`, replacing the hand-rolled `actorOf(...)` guard each step file was writing. Both name the step and say what to pass.

## 0.12.69

### Patch Changes

- 24252b8: Emit queue meta for workflow-only projects, so per-workflow orchestrator queues actually work.

  Workflows synthesise their own `wf-orchestrator-*` / `wf-step-*` queue meta during
  post-processing, and those entries have no declaring source file. The queue codegen
  bailed early on `queueWorkers.files.size === 0`, so a project that uses workflows but
  hand-declares no `wireQueueWorker` wrote no queue meta at all — and the generated
  bootstrap therefore never imported it.

  With `queue.meta` empty at runtime, `getOrchestratorQueueName()` never found a
  per-workflow queue and every workflow silently fell back to the single shared
  `pikku-workflow-orchestrator` queue. Nothing failed, but the isolation was gone: one
  long-running workflow step head-of-line-blocked every other workflow queued behind it.

  The codegen now gates on the meta alone. `@pikku/core` additionally warns at wiring
  time when workflows are registered but no per-workflow orchestrator queue is present,
  so this degradation can't recur silently.

- e3d4454: Add job groups, so one shared queue can stay fair without splitting into one
  queue per producer.

  A job may now carry `group: { id, tier }`, and a worker may cap how many jobs
  of any one group run at once via `groupConcurrency`. On pg-boss this maps to
  `localGroupConcurrency`, which excludes at-capacity groups from the fetch query
  itself, so a capped group costs nothing rather than being fetched and restored.
  BullMQ declares it unsupported (groups are a BullMQ Pro feature) — being
  push-based, it can simply use a queue per group at no polling cost.

  Workflow services accept a `queueStrategy`. The default `'per-workflow'` is
  unchanged: every workflow gets its own `wf-orchestrator-*` / `wf-step-*` queue,
  which is also what lets serverless providers deploy one unit per workflow. The
  new `'shared-groups'` routes every workflow through the shared
  orchestrator/step-worker queues and isolates them by group instead, so a
  monolith runs one set of pollers rather than one per workflow — on a
  pull-based backend with dozens of workflows that is the difference between
  hundreds of poll loops and twenty. It is for single-process runtimes only; a
  per-unit serverless deploy still needs the per-workflow queues to route to its
  units.

## 0.12.68

### Patch Changes

- f11675f: Forward the parent run's `context` into delegated sub-agent invocations.

  A supervisor agent's injected `context` (the "Current context" block holding the
  authoritative identifiers — organizationId, project/stage ids) was appended only
  to the supervisor's own instructions. When it delegated, the sub-agent tool's
  input schema carries just `{ message, session }`, and `buildToolDefs` invoked the
  sub-agent with `{ message, threadId, resourceId }` — dropping the context. The
  sub-agent therefore never saw the real ids and depended on the model re-typing
  them into the free-text `message`, which weaker models routinely botch, producing
  schema-validation and permission rejections that the agent then retries — burning
  steps and ballooning the transcript.

  `buildToolDefs` now takes the parent `context` and forwards it (via the new
  `buildSubAgentRunInput` helper) into both the streaming and non-streaming
  sub-agent invocations, so a specialist inherits the same identifier block in its
  instructions.

## 0.12.67

### Patch Changes

- ae4f59a: Gate admin capabilities on scopes, and scaffold user management

  Admin capabilities were gated on `user.role === 'admin'` — a single text column
  meaning "can do everything". Impersonating a user, rebinding a shared
  credential and reading the user directory are distinct capabilities that one
  user can hold independently, so they are now scopes on an `admin` tree:

  | Gate                                   | Scope                    |
  | -------------------------------------- | ------------------------ |
  | impersonation                          | `admin:impersonate`      |
  | `credentialOAuth`'s `canLinkSingleton` | `admin:credentials:link` |
  | reading the user directory             | `admin:users:list`       |
  | creating a user out of band            | `admin:users:create`     |
  | ban / unban                            | `admin:users:ban`        |
  | delete a user                          | `admin:users:remove`     |
  | revoke a user's sessions               | `admin:users:sessions`   |
  | set a user's password                  | `admin:users:password`   |

  Holding the bare `admin` scope satisfies all of them via pikku's existing
  parent-grant rule, so it is a one-for-one replacement for the old role.

  better-auth's `admin()` plugin is still what implements ban, delete,
  session-revocation and set-password, so it stays. Its `user.role` column is no
  longer something pikku grants: it is _projected_ from the scope store when a
  session is built, and only from the scopes whose capability better-auth's own
  endpoints gate on the caller's role. Someone granted `admin:users:list` can read
  the directory — which goes straight to the auth adapter — without gaining the
  power to ban, and revoking a scope demotes the role on the next sign-in. Scopes
  remain the single source of truth.

  New `scaffold.userAdmin` in `pikku.config.json` generates the whole set —
  `pikkuAdminListUsers`, `pikkuAdminCreateUser`, `pikkuAdminSetUserBanned`,
  `pikkuAdminRemoveUser`, `pikkuAdminRevokeUserSessions` and
  `pikkuAdminSetUserPassword` — into your project. Listing or banning a user is
  ordinary application behaviour and must not require installing the console.
  Codegen fails with an actionable error if better-auth is wired without
  `admin()`. The console's Users page calls these same functions, showing each
  action only where the caller holds its scope.

  Every scaffold now emits a directory named for its domain — `scaffold/admin/`,
  `scaffold/rpc/`, `scaffold/agent/`, `scaffold/auth/`, `scaffold/console/`,
  `scaffold/graph/`, `scaffold/realtime/`, `scaffold/scenarios/`,
  `scaffold/webhook/`, `scaffold/workflow/` — holding its wiring file beside a
  `*.schemas.gen.ts` sibling, and every generated payload is a zod schema instead
  of a TypeScript generic. The schemas have to stand alone: the inspector reads a
  zod schema by importing the module that declares it, which it cannot do for a
  wiring file whose relative pikku-types import per-unit deploy codegen rewrites.

  Resolving a schema by reference rather than by name also fixes the agent HTTP
  surface. `agentCaller` and `agentStreamCaller` take the same payload but had to
  repeat the type literal verbatim in each generic position, because the extractor
  synthesised the schema name from the _function_ name and so recorded an
  `inputSchemaName` with no schema behind it whenever the two shared a named
  alias — every agent call through that alias failed with `MissingSchemaError`.
  One `AgentCall` schema now backs both.

  Where a payload's shape belongs to `@pikku/core` (`WorkflowRunStatus`,
  `FunctionCoverageReport`, `StubCall[]`) the generated function carries no
  `output` schema and the inspector infers it from the handler's return type;
  re-declaring a core type in zod would be a second definition free to drift.

  Upgrading rewrites the layout in place: codegen prunes the pre-directory copy of
  each scaffold file before it inspects the source tree, since the old flat file
  still wires the same routes and leaving it behind would wire everything twice.

  `@pikku/core` gains `hasScopes(required, held)`, the non-throwing counterpart to
  `verifyScopes`, and declares `auth` on `CoreSingletonServices` — the auth
  instance the generated `pikkuServices` wrapper already injected but never typed.
  A scope root declared twice (an addon and its host both contributing the same
  `admin` tree) now flattens to one entry per id instead of emitting it twice.

  BREAKING: there is no role fallback for the scope-gated capabilities. An app
  that relied on the old default must register a `ScopeService` and grant `admin`
  (or a narrower `admin:*` scope). Every gate fails closed and warns when no
  `ScopeService` is registered. `delegatedAuth`'s `defaultRole`/`mapRole` now
  grant a pikku role through the `ScopeService` instead of writing better-auth's
  `role` column, and the `credentialOAuth` platform user no longer sets `banned`.

  BREAKING: the console reads its user directory over the scaffolded
  `pikkuAdminListUsers` RPC (gated on `admin:users:list`, backed by better-auth's
  `$context.adapter`) instead of `client.admin.listUsers`, and
  `UsersTableUser`/`UsersTableLabels` no longer carry `role` — there is no role
  column to render. `@pikku/addon-console` no longer ships a `console:listUsers`
  function: user management is not the console's job, so a host that wants the
  Users page must enable `scaffold.userAdmin`.

## 0.12.66

### Patch Changes

- 5f19016: Widen the generated agent HTTP surface, and guard attachment downloads against SSRF.

  `agentCaller` and `agentStreamCaller` declared only `message`, `threadId` and
  `resourceId` (plus `context` on the stream route), so `attachments`, `model`,
  `temperature` — all accepted by `AIAgentInput` — were unreachable over the
  shipped HTTP contract. No deployed app could send an attachment or a per-request
  model override. Both callers now share an `AgentCallerInput` type covering every
  optional field and forward each one to the RPC.

  Both callers declare that shape **inline** in the generic position rather than
  behind a shared named alias: the schema extractor only reads type literals there
  and synthesises the schema name from the function name. Behind an alias it
  records an `inputSchemaName` with no schema generated for it, and every agent
  HTTP call then fails at runtime with `MissingSchemaError`.

  Widening that surface makes caller-supplied attachment URLs reachable, which is
  an SSRF vector: the AI SDK downloads attachment URLs **server-side** whenever the
  model cannot consume them natively, using an unguarded `fetch`. A caller could
  point an attachment at the cloud metadata endpoint or another internal host and
  have the response relayed into the model's context. `VercelAIAgentRunner` now
  passes an `experimental_download` implementation backed by `safeFetch` (which
  refuses private/internal hosts and non-HTTP schemes, and re-validates every
  redirect hop) to both `streamText` and `generateText`. URLs the model supports
  natively are passed through untouched, so the provider still fetches those
  itself.

  The runner takes an optional `allowedAttachmentHosts` allowlist, carried across
  `withApiKey`. `safeFetch` is now exported from `@pikku/core/safe-fetch`.

- 78e4778: Stop a failed message persist during an agent stream from killing the process.

  The persisting channel flushes from inside `send`, which is synchronous and so cannot await the flush. Any rejection — a dropped storage connection, or a model reusing a `toolCallId`, which is a primary key in AI storage — escaped as an unhandled rejection and took the whole server down. Persistence from `send` is now best-effort and logged; the awaited `flush()` on the suspend paths still surfaces failures to its caller.

- 4324652: Scope AI agent thread reads to the calling session.

  The generated thread-management functions (`getAgentThreads`,
  `getAgentThreadMessages`, `getAgentThreadRuns`, `deleteAgentThread`) keyed purely
  off a caller-supplied `threadId` and treated `resourceId` as an optional filter,
  so omitting it enumerated every tenant's threads.
  - `listThreads` gains an `owners` **authorization constraint** (distinct from the
    `resourceId` filter): an empty array matches nothing, and it is always derived
    from the session, never from input. Implemented across the Kysely, Redis and
    MongoDB agent run services, with LIKE/regex metacharacter escaping so an owner
    id containing `_` or `%` cannot match a foreign owner.
  - The three `threadId`-keyed functions are now guarded by an `isThreadOwner`
    `pikkuPermission` rather than an in-body check. A thread that does not exist is
    denied rather than 404'd, so it is indistinguishable from one owned by someone
    else.
  - New `@pikku/core/ai-agent` helpers: `canAccessThread`, `threadOwnerConstraint`,
    `sessionPrincipals`, `isOwnedByPrincipal`.

  Services destructured by a wired function are now non-optional inside it.

  The inspector already aggregated the services used by every wired `func`,
  `permissions` and `middleware` into `RequiredSingletonServices`, but the
  generated function types defaulted their service parameter to the raw `Services`
  — so a service declared `foo?: Foo` still arrived as possibly-undefined, forcing
  `if (!foo) throw new MissingServiceError(...)` guards that could never fire.
  Generated types now expose `WiredSingletonServices` / `WiredServices`
  (`RequiredSingletonServices & Services`) and default the `RequiredServices`
  generic of functions, permissions, middleware, auth and approval-description
  helpers to them. Optionality now means only what it should: "this service may
  not be created, because nothing uses it".

- de044f8: Fix the agent tool-list permission filter failing open.

  `buildToolDefs` filtered permission-gated tools by resolving `checkAuthPermissions` from a function's _metadata_ — a by-name lookup into the `misc/permissions` state that nothing ever populates. It therefore collected no predicate and returned `true`, so every auth-gated tool was offered to the model regardless of session (its input schema and description leaked, and the model could attempt calls that then failed at invocation).

  `checkAuthPermissions` now takes the live `CorePermissionGroup` from the function/agent config, where the `pikkuAuth` brand actually survives — matching how the agent's own gate and the function runner already resolve permissions by reference. The dead by-name lookup (`getPermissionByName`) is removed. Enforcement on invocation was never affected; this closes the exposure gap in the offered tool list.

- cd1a811: warn instead of silently ignoring unknown long CLI options

  An unknown long option (`--sektion functions` or `--sektion=functions`) was parsed
  into the options object and then silently dropped by the command's input schema —
  the command ran with the real option at its default and produced plausible-but-wrong
  output. Unknown long options are still accepted (forward compatibility is preserved),
  but the parser now records a warning that the runner prints to stderr, e.g.
  `Warning: Unknown option: --sektion (ignored) Did you mean --section?`.

- 19fa6f0: Fix `HTTPRouteConfig` and `HTTPRoutesGroupConfig`'s default `PikkuPermission`/`PikkuMiddleware` type parameters under-specifying their own generic arguments (e.g. `CorePikkuPermission<any>` instead of `CorePikkuPermission<any, any, any>`). The missing arguments silently fell back to `CorePikkuPermission`'s own defaults (`CoreServices`, with `schema` optional) instead of `any`, so a project whose generated services type guarantees `schema` is always present (any project using `WiredServices`-style non-optional services) failed to type-check against `defineHTTPRoutes`/`wireHTTPRoutes` with a misleading `index signature` error.
- b501612: Enforce authorization consistently across `pikku*` primitives.
  - `pikkuAIAgent` now enforces `permissions` (previously accepted but never
    checked) and gains `auth` and `scopes`. Scopes are checked before permissions.
    `auth` defaults to `false`, matching `pikkuSessionlessFunc`, since agents are
    typically invoked from an already-authenticated function or from sessionless
    contexts such as crons and queue workers.
  - `pikkuWorkflowFunc` / `pikkuWorkflowComplexFunc` schema config gains `auth`
    and `scopes` alongside `permissions`.
  - `pikkuScenario` no longer accepts `auth`, `scopes`, or `permissions` —
    scenarios drive the app as actors and authorize per step.
  - `wireGateway` no longer accepts `permissions`. A gateway proxies to an agent,
    so access is governed by normal auth plus the target agent's own rules.
  - Removed the dead `permissions` field from `CoreWorkflow`, which was never read.

  Closed two paths that reached user code without authorization:
  - Gateway handlers were invoked directly, so a handler's own `auth`, `scopes`
    and `permissions` were never evaluated. Webhook, websocket and listener
    gateways now invoke the handler through the function runner. Handlers are
    sessionless by default (inbound gateway traffic is platform-authenticated by
    the adapter, not session-bearing); declare `auth: true` to require a session.
    A gateway's own `auth` field is now honoured too — it was previously ignored.
    Gateway middleware runs before the gate, so `wire.setSession()` in gateway
    middleware — the idiomatic way to map a verified platform sender to a user —
    is visible to the handler's `auth` and `scopes`.
  - Resuming a suspended agent run (`resumeAIAgentSync`, `resumeAIAgent`) checked
    run ownership but never re-ran the agent's own gate, so a scope or permission
    revoked while a run was suspended did not prevent the caller from resuming it
    and approving its pending tool calls. Both now re-run `assertAgentAuthorized`
    before any state is mutated.

- eb37b1e: Fix `voiceInput` middleware losing the runner receiver: it grabbed
  `aiAgentRunner.transcribe` as a bare method reference, so calling it left `this`
  undefined and threw `Cannot read properties of undefined (reading 'getModel')`
  on the first audio attachment. It now calls `aiAgentRunner.transcribe(...)`
  directly, preserving the receiver.

## 0.12.65

### Patch Changes

- 1a86d3f: Fix a fanout collapsing into a single step, and preserve graph node config.
  - A fanout took its `stepName` from the first step of its body. Node ids _are_
    step names, so the loop and that step got the same id and the step overwrote
    the loop: `await Promise.all(users.map(...))` rendered as one plain call, and
    everything after the loop became unreachable. A fanout is not itself a cached
    step, so it no longer borrows a name.
  - A `workflow.sleep` or `workflow.suspend` inside a fanout body was dropped at
    extraction — `FanoutStepMeta.body` was typed RPC-only. It now admits sleep and
    suspend, and the regenerated body emits them.
  - Regenerating a `pikkuWorkflowGraph` dropped `onError`, `retries` and
    `retryDelay` from every node, and graph-level `notes`. All four are honoured
    at runtime, so the round trip silently changed behaviour.

- 1a86d3f: Support multi-step fanout bodies in DSL workflows.

  A `Promise.all(array.map(...))` (or `for...of`) body containing more than one
  `workflow.do` call previously extracted only a single step: `const`-captured
  steps were skipped entirely by the parallel extractor, so a body like

  ```ts
  await Promise.all(
    users.map(async (u) => {
      const digestData = await workflow.do('Get pipeline', 'getDigestData', {
        userId: u.id,
      })
      await workflow.do('Send digest', 'sendDigestEmail', { ...digestData })
    })
  )
  ```

  produced a graph with `getDigestData` missing and `sendDigestEmail` referencing
  an unregistered variable. `FanoutStepMeta.child` is replaced by
  `FanoutStepMeta.body: RpcStepMeta[]`, holding the per-iteration steps inline in
  the same workflow — no sub-workflow boundary. Per-iteration `const` bindings are
  now registered so later steps in the same iteration can reference them, and the
  sequential path no longer hard-errors on bodies with more than one step.

- 1a86d3f: Add `onError` compensation to DSL workflows.

  A DSL workflow had no way to express error handling at all — `try/catch` is not
  an allowed statement, and step options carried only `retries`/`retryDelay`. A
  step can now name a compensation RPC:

  ```ts
  await workflow.do(
    'Charge',
    'chargeCard',
    { id },
    {
      retries: 3,
      onError: 'refundOrder',
    }
  )
  ```

  Semantics mirror a graph node's `onError` exactly: once the step's retries are
  exhausted the handler is invoked with `{ error: { message } }` and the original
  error is still thrown. This is compensation, not recovery — the workflow fails
  either way. The handler runs as its own durable step, so a replay cannot
  compensate twice, and it does not inherit `onError` itself.

  The handler is materialised as a real graph node, so it is wired like any other
  RPC and the console draws a dashed red "on error" edge to it rather than the
  route being invisible.

- 1a86d3f: Stop silently dropping switch cases and spread returns from workflow graphs.
  - A fall-through case (`case 'a': case 'b': ...`) recorded only the last value.
    A run entering on `'a'` therefore appeared to match no case at all. Empty
    clauses now carry through to the entry they fall into — the next non-empty
    case, otherwise `default`, otherwise the switch exit.
  - `return { ...r, extra: 1 }` produced a return node listing only `extra`, so
    the graph claimed an output shape the workflow does not have, with no
    diagnostic. `return r` produced no return node at all. `ReturnStepMeta` now
    records a `spread` list, and the regenerated code emits it.

- 1a86d3f: Stop corrupting values when regenerating a workflow from its graph.
  - A numeric `workflow.sleep('Wait', 5000)` came back as `'5000'`, and a numeric
    `retryDelay` likewise. Durations are `string | number`; only strings are
    quoted now.
  - An assignment to a context variable was stored as an opaque `value`, so
    `count = count + 1` regenerated as `count = 'count + 1'` — an expression
    turned into a string literal. `SetStepMeta` now carries a separate
    `expression` field (mirroring `SwitchCaseMeta`), so a string literal and a
    code expression are no longer indistinguishable in the meta.
  - A `next` that was not a single node id was coerced with a string cast: an
    array became the bogus id `'a,b'` and a branch-key record became
    `'[object Object]'`, severing every downstream node. Arrays, key-based
    routing tables and condition lists now each render in their own shape.
  - A `filter`/`some`/`every` node with no `outputVar` emitted
    `const undefined = ...`, which does not parse.

- 1a86d3f: Keep a `workflow.sleep` whose duration is only known at runtime (a loop
  variable, a field off the input). The closure evaluates it, so it is legal DSL;
  its source text is recorded as an `expression` and emitted raw when regenerating
  code, as a set step already does.
- 3d76f51: Add an optional `docsUrl` to `wireSecret`, `wireVariable`, and `wireCredential`, so a console or deploy UI reporting a missing value can link the user to where they obtain it instead of showing a bare identifier.

## 0.12.64

### Patch Changes

- 7ab5287: Security hardening (follow-up to the #966 C1/C3 fixes):
  - SSRF (C1): `isPrivateHost` now also rejects alias/encoded forms that resolve to internal targets — trailing-dot FQDNs (`localhost.`), the reserved `*.localhost` name, IPv4-mapped IPv6 (`::ffff:127.0.0.1`), octal/decimal/hex-encoded IPv4 (`0177.0.0.1`, `2130706433`, `0x7f000001`), and the full `fe80::/10` link-local range. `safeFetch` also strips `Authorization` and `Cookie` headers whenever a redirect crosses origin so credentials cannot leak to a redirected host.
  - Forgeable approval markers (C3): the sub-agent approval marker is now identified by a non-forgeable `Symbol` brand set only by framework code, instead of the plain `__approvalRequired` string key. A delegating tool's LLM-shaped `result.object` (plain JSON) can no longer conjure an approval/suspension even though the tool is allowed to forward approvals.

- e86bc17: Security + feature: bind AI agent thread/run ownership to the authenticated session and add `sessionScope: 'user' | 'org'` to agents. The owner key is now the trusted principal (`session.userId`, or `session.orgId` for org-scoped agents) composed with the client `resourceId` (`principal:resourceId`), so a client-supplied `resourceId` sub-partitions within the caller's own boundary but can never widen access to another user's or org's threads. Resolution is idempotent (safe for sub-agent recursion and resume); org scope with no session org is denied; sessionless `user` wirings fall back to the bare `resourceId`.
- a9b96a0: Security: only honor the `__approvalRequired` suspension marker from framework sub-agent tools (`forwardsApproval`), so an attacker-influenced ordinary tool result can no longer forge an approval/suspension.
- 3f7fc54: Security: SSRF-harden outgoing webhook delivery and voice-input audio fetch (validate scheme + block private/internal hosts, re-validate every redirect hop via a shared `safeFetch`); stop the channel stream-middleware cache from reusing an earlier run's per-invocation middleware closures across runs.
- c478794: Simplify authorization to be session + function based (#972). Permissions are now function-scoped only: global permissions AND together, a function's own permissions OR together, and the two are independent gates that both must pass — a broad global can no longer satisfy an admin-only function. Removed wire-, tag-, and HTTP-route-level permissions (`addTagPermission`, `addHTTPPermission`, wire-level `permissions` on HTTP/channel/MCP wirings). Tags are now organizational only. `auth` (session presence) and tag/HTTP middleware are unchanged.
- 3f04ae4: Fix `pikku dev` hot-reload memory leak (#975). Changed user files were re-imported under a fresh URL on every reload (a `data:` URL on Node, a uniquely-named temp sibling on Bun), which permanently leaked a record in the native ESM loader map — the dev server climbed to `JavaScript heap out of memory` during long editing sessions (worse on Bun, which the sandbox dev server runs on). Reloading now goes through an evictable module runner that transpiles the source and runs it via `vm.compileFunction`, holding exports under a stable path key so each edit overwrites one slot and the previous module is collected. Heap stays bounded on both runtimes.
- 90d9f04: Scope `console:getAddonInstalledPackage` to the addon's own `.pikku` metadata.

  Previously every addon returned the _app's_ secrets/wirings (read from the app's
  `.pikku` root), so the installed-package view couldn't show what a given addon
  actually requires. `MetaService` gains optional `readPackageFile`/`readPackageDir`
  helpers (implemented by `LocalMetaService`, which resolves the addon package's
  root from node_modules), and `getAddonInstalledPackage` now reads secrets,
  variables, wirings, schemas, README and package.json from the addon package
  itself. It also reads and returns the addon's `credentials` meta (OAuth2 + wire
  credentials), which was never surfaced before — entries with an `oauth2` field
  are the OAuth integrations to connect.

- cb079cc: A workflow-graph node's `func` can now reference a registered AI agent by name, dispatched as an agent run like sub-workflows, with `ref()` resolving the agent's output keys.
- cb079cc: `pikkuAIAgent` gains a `workflows: []` capability: a referenced workflow is exposed to the LLM as a tool that runs inline and returns its output.
- 0a7db82: AI agent tool `execute()` failures are now logged via `logger.error` unconditionally (then rethrown), instead of only surfacing when a tool-call middleware hook is registered.
- 981c4db: Add a model-baked `AIEmbeddingService` interface and optional `aiEmbedding` slot on `CoreSingletonServices`, with separate `embedDocuments`/`embedQuery` methods for vector-store addons.
- 13474a6: Generate a `ScopeId` union from `wireScope` declarations.

  `pikku all` now emits `.pikku/scopes/pikku-scopes.gen.ts` with a `ScopeId` union
  of every declared scope, plus a wildcard form for each node that has
  descendants. A project's generated `pikkuFunc` narrows `scopes` to that union,
  so an undeclared scope is a compile error with editor autocomplete:

  ```ts
  wireScope({ admin: { scopes: { invoices: { scopes: { create: {} } } } } })

  pikkuFunc({
    scopes: ['admin:invoices:create'],  // ✓ autocompleted
    func: ...,
  })

  pikkuFunc({
    scopes: ['admin:invoice:create'],   // ✗ compile error (typo)
    func: ...,
  })
  ```

  The inspector independently rejects undeclared scopes, so a cast that defeats
  the compiler is still caught at build time.

  Also fixes `getArrayPropertyValue` dropping any array behind a cast — idiomatic
  `tags: ['a'] as const` was previously invisible to the inspector and silently
  omitted from meta.

- 5a2b0d5: Prune removed addons on `pikku dev` hot-reload. Deleting an addon wiring (`*.addon.ts`) regenerated `.pikku` on disk but left its `wireAddon` entry stranded in the live `pikkuState(null,'addons','packages')` map until a full restart (the reimport path is add-only), so `getInstalledAddons` kept reporting deleted addons. `reloadGeneratedMeta`'s sibling `reconcileAddonRegistry(declaredNamespaces)` now drops any addon namespace the fresh inspection no longer declares, and the dev watcher calls it with `inspectorState.rpc.wireAddonDeclarations`. Routes already reconcile (http meta is replaced wholesale + router reset); function-impl entries are intentionally left since the workflow service registers framework internals there that aren't in the generated set.
- 13474a6: feat(scopes): grant scopes directly to a user, not only through roles

  A scope can now be granted to a user directly, outside of any role.
  `resolveScopes` returns the union of a user's role-derived scopes and their
  direct grants, so a one-off capability no longer requires inventing a role.
  - `@pikku/core`: `ScopeService` gains `addScopeToUser` / `removeScopeFromUser` /
    `listUserScopes`.
  - `@pikku/kysely`: a new `pikku_user_scope` table (FK into `pikku_scopes`, so the
    database still refuses an undeclared grant; `ON DELETE CASCADE` from `user`,
    so deleting a user takes their direct grants with it). `resolveScopes` unions
    it with the role join.
  - `@pikku/addon-console`: `scopeAddScopeToUser` / `scopeRemoveScopeFromUser`
    (gated by `pikku:scopes:manage`), and `scopeListUserRoles` now also returns
    `directScopes`.
  - `@pikku/console`: a **Direct scopes** section in the user roles drawer to grant
    and revoke scopes directly, showing them distinctly from the resolved union.

  Also: the Scopes page now distinguishes a permission error (a console admin
  without `pikku:scopes:read`) from an actual scope-service outage, instead of
  showing "the scope service may be unavailable" for both.

- ee040dc: fix(ai-agent): resolve addon-scoped services when generating a tool's approval description. The `approvalDescription` for an addon function ran against a cold per-package services cache and silently fell back to root services, so descriptions reading addon-only services (e.g. a todo store) threw and the approval `reason` never reached the client. It now builds the addon's singleton services the same way the tool's `execute` path does (#971).
- cb079cc: `pikkuWorkflowGraph` nodes accept an optional `notes?: string` and the graph an optional `notes?: string[]`; notes are documentation only and excluded from `graphHash`.
- 13474a6: feat: ScopeService.listScopes

  Exposes the scope vocabulary held in the store — everything a role can be
  composed from — flagging any scope that is still present but no longer declared
  in code (inert, and awaiting `pikku scopes prune`).

- 9f0d0eb: Migrate the `--oauth` addon scaffold off `OAuth2Client`. A scaffolded OAuth2
  addon service used to construct `new OAuth2Client(config, appCredentialSecretId,
secrets)` and do its own token exchange/refresh — the responsibility better-auth
  now owns via the credential service. The `pikku new addon --oauth` scaffold (and
  the OpenAPI `--openapi` generator) now emit a service that receives a ready
  access token: `services.ts` uses `createWireServices` + `wire.getCredential<{
accessToken: string }>(name)` and the service does a plain `fetch` with
  `Authorization: Bearer ${accessToken}`, matching the existing per-user
  bearer/apikey credential scaffold. With no remaining consumers, `OAuth2Client`
  (`@pikku/core/oauth2`) and its test are removed; the `./oauth2` export keeps the
  `OAuth2AppCredential` / `OAuth2Token` types.
- 13474a6: Add scopes: declared, statically-checked authorization scopes on pikkuFunc.

  A scope is a capability string the session must hold. Unlike `permissions` —
  which OR together across global/wire/tag/function levels — scopes are an AND
  gate that runs before them, so adding one can only ever narrow access.

  ```ts
  wireScope({
    admin: {
      scopes: { invoices: { scopes: { create: {} } } },
    },
  })

  export const createInvoice = pikkuFunc({
    scopes: ['admin:invoices:create'],
    func: async (services, data) => { ... },
  })
  ```

  The gate runs after the auth check and before the request body is evaluated,
  since scopes depend only on the session. A session lacking a required scope
  gets a `MissingScopeError` (403) naming it. Wildcards grant subtrees:
  `admin:*` satisfies `admin` and `admin:invoices:create`.

  `session.scopes` is populated by whoever builds the session — core reads it and
  never fetches, keeping the runner free of I/O. The new `ScopeService` interface
  resolves scopes at the session boundary.

- 70fa400: Add outgoing webhooks — `webhookService.send()` enqueues signed deliveries onto a retrying queue, `@pikku/kysely`'s `KyselyWebhookService` persists per-attempt delivery history, and `@pikku/console` gains a read-only `/webhooks` page; also caches resolved secrets in `TypedSecretService` and registers inline-`func` metadata for queue/scheduler/trigger/gateway wirings.
- 7b2ea23: `wireAddon` can install one addon package as multiple named instances, each with its own per-instance singleton services and `secretOverrides`/`variableOverrides`/`credentialOverrides` that alias logical names to real project secrets/variables/credentials.
- 1dc77d5: Remove the old, pre-better-auth OAuth2 credential runtime now that the
  `credentialOAuth` plugin owns credential linking, storage and refresh.
  - `@pikku/core`: drop the unused `createOAuth2Handler` HTTP-routes flow (and its
    `CreateOAuth2HandlerOptions`) from the `./oauth2` entrypoint. The credential
    schema types (`OAuth2AppCredential`, `OAuth2Token`) and the `OAuth2Client`
    API helper remain exported.
  - `@pikku/addon-console`: delete the six `oauth-*` console functions
    (connect/disconnect/status/exchange-tokens/refresh-token/test-token) and the
    `OAuthService` behind them — credential connections now flow through
    better-auth's `/credential-oauth/link` + `/callback`.
  - `@pikku/console`: the credential UI no longer calls the removed
    `console:oauth*` RPCs. Per-user and singleton (platform) OAuth2 credentials
    connect via the `/credential-oauth/link` full-page redirect and disconnect via
    `console:credentialDelete`; the `/oauth/callback` popup page is removed.

- 416606c: Fix a TypeScript 6 `PikkuWire` constraint collapse that made `rpc` a required field: narrow `PikkuRPC` default type params from `any` to `Function` and replace bare `any` TypedRPC args with `PikkuRPC`.
- d2a6eea: Add `wireRemoteAddon` — consume a hosted addon's `remote: true` RPCs transparently over HTTP, with the addon installed as a devDependency (types only). `rpc('ns:fn', input)` dispatches to the host's `/remote/rpc/:rpcName`, authenticating as a client with a token bound from a local source (`{ credentialId }` per-user, `{ secretId }` platform, or a custom `resolve()`), or omitted for a public surface. This is any-machine → hosted-library client auth, distinct from the trusted mesh (`PIKKU_REMOTE_SECRET`). A new `.remote.gen.d.ts` RPC map exposes only the `remote: true` surface to consumers. `pikku` verify errors if a `wireRemoteAddon` package is a production dependency (or missing) instead of a devDependency, and if a bound `credentialId`/`secretId` isn't wired.
- 30e62ee: Add `workflow.approval(reason, { schema, expiry })` — a return-valued, expiring human-in-the-loop gate that stays closed until a decision is recorded (via `workflowService.approveStep` or `POST /workflow/:workflowName/approve/:runId`), unlike the one-shot `workflow.suspend()`.

## 0.12.63

### Patch Changes

- ae65588: `fetchData` now defaults `exposeErrors` to `!isProduction()`, so a non-production HTTP server returns the error `message` and `stack` on unexpected 500s instead of a bare `{ errorId }`. A dev/sandbox RPC that 500s is now debuggable from the response alone; production (NODE_ENV=production) still returns only the errorId.

## 0.12.62

### Patch Changes

- b226948: Scenario context: scenarios now receive a `scenario` wire (was `workflow`) with the scenario-only helpers `expectEventually`/`expectError`/`expectService` plus a new `scenario.runScheduledTask(name)` that fires a cron inline with the system session. `PikkuWorkflowWire` is trimmed to the plain DSL (`do`/`sleep`/`suspend`); the scenario surface lives on the new `PikkuScenarioWire`. Actor calls (`invoke`/`converse`) stay on the `actors` registry. Scenarios are now excluded from `pikku scenario --coverage` totals.

## 0.12.61

### Patch Changes

- 982d3f5: Webhook gateway routes are now fully compiled instead of runtime-registered. The inspector projects `wireGateway` into the generated HTTP and function meta (deterministic `gateway__<name>__post`/`__verify` ids), and the gateway runner no longer mutates meta state at runtime — it only registers the handler implementations at module load, like every other wire. Previously the runtime-only meta was invisible to codegen and the dev-server meta reload wiped it, 500ing every gateway request.

  Also fixes the GET verification echo: string challenges return as a raw body (platforms compare byte-for-byte; the old JSON quoting failed Meta's check), object responses stay JSON, and failed verification now throws `UnauthorizedError` (401) instead of returning 200 with an error body.

## 0.12.60

### Patch Changes

- a3a49f2: fix(workflow): carry `pikkuUserId` onto queued workflow step wires so authed steps rehydrate their session

  A workflow step invoked on the queued (pg-boss) executor received the bare job wire (payload is just `{ runId }`), so `pikkuUserId` was never on the step wire and an authed step (`pikkuFunc`) threw `Authentication required` — even though the run wire persisted the acting user's id and the inline executor worked. `invokeStepRpc` now reads `pikkuUserId` from the persisted run wire and merges it into the step wire override, so authed steps rehydrate their session via the `SessionStore` on both the inline and queued paths.

## 0.12.59

### Patch Changes

- 1f3f510: Warn when a Pikku function body performs a runtime dynamic `import(...)`.

  The inspector now flags any `pikkuFunc`/`pikkuSessionlessFunc` (and friends) whose handler body contains a dynamic `import(...)` call — including nested callbacks — with the new `PKU498` diagnostic. Function bodies run on every invocation, so a dynamic import there adds per-call latency and defeats bundling/tree-shaking; the import belongs at the top of the module or in your services/`wireServices` setup instead.

  Type-only positions like `import('x').Foo` are not flagged. The rule defaults to `warn` — a printed yellow warning that does not fail the build — and is configurable via `lint.functionDynamicImport` in `pikku.config.json` (`'off'` to silence, `'error'` to make it a hard build failure), matching the existing `servicesNotDestructured`/`wiresNotDestructured` lints.

## 0.12.58

### Patch Changes

- 7b17b14: Allow a workflow-graph node's `func` to reference a registered AI agent by name, dispatched as an agent run — exactly like sub-workflows. `executeGraphStep`/`executeGraphNodeInline` now check the agent registry and dispatch matching nodes via the agent-run path (`rpc.agent.run`), so the node's result is the agent's declared output and downstream nodes can `ref()` it. The generated `pikkuWorkflowGraph` wrapper widens its node-func union to also accept `keyof FlattenedWorkflowMap` and `keyof FlattenedAgentMap`, and `ref()` resolves an agent node's output keys.
- daec082: Drop Node 22 support — the minimum supported runtime is now Node 24 (LTS).

  Node 22 deadlocks `pikku dev` at `loadUserBootstrap` (tsx `register()` + `require(esm)` cycle handling on node 22.12+), and Node 20 is already below our floor. The `engines.node` requirement is raised to `>=24` across all packages, matching `.nvmrc` and the CI test matrix. Closes #751.

- e0fd352: wireGateway: allow `adapter` to be a factory `(services) => GatewayAdapter | Promise<GatewayAdapter>`, resolved lazily on first inbound request (webhook/websocket) or gateway start (listener) and cached. Real platform adapters (WhatsApp Cloud API, Slack) need secrets that only exist after boot, while wireGateway runs at module load — a factory bridges that. Factory adapters register the GET verify route unconditionally since verifyWebhook can't be probed before first resolve.

## 0.12.57

### Patch Changes

- 60ad8cb: fix dev-server hot reload so edited AND new functions/routes apply without a restart
  - `@pikku/core`: the hot reloader fed raw zod `input`/`output` schemas into the JSON-schema map, so `compileAllSchemas` threw `Failed to compile schema` on every reload and the reload aborted (only the function body sometimes swapped, half-updated). It now registers function implementations only and leaves schemas to the codegen JSON output. New function exports are registered too (previously only already-registered names were replaced). Reloads write into the startup functions map directly to avoid a race with the dev watcher's codegen-scoped state swap, and re-import via a uniquely-named sibling copy since neither Bun nor tsx bust the module cache on a `?t=` query.
  - New `reloadGeneratedMeta` (exported from `@pikku/core/dev`) re-reads the regenerated wiring meta + JSON schemas into the running process so new/changed routes, RPCs, queues and agents resolve without a restart.
  - `@pikku/cli`: `pikku dev` now calls `reloadGeneratedMeta` after each watch-triggered codegen pass and re-imports the changed files once fresh meta is in state, so a NEW route in a changed wiring file registers (its `wireHTTP` no longer no-ops on missing meta).
  - `@pikku/schema-cfworker`: `compileSchema` recompiles when a schema's value changes (not only on first sight), so hot-reloaded schemas take effect.

- 8f5c998: Fix dev hot-reload dropping runtime-registered function/queue meta. `reloadGeneratedMeta` replaced the whole `function`/`queue` meta maps with the generated JSON, wiping entries the framework registers at service-init (the workflow orchestrator, per-workflow queue workers, and other `addFunction`'d internals that never appear in the generated files). Workflow jobs then failed with `Function meta not found: pikkuWorkflowOrchestrator`. The reload now merges over the existing maps so those internals survive.

## 0.12.56

### Patch Changes

- 6c30861: fix workflow step retry backoff firing immediately
  - `@pikku/queue-pg-boss`: `backoff: 'exponential'` mapped to `retryBackoff: true` without a base `retryDelay`; pg-boss computes exponential backoff as `retry_delay * 2^n` with a queue default of 0, so every retry fired immediately. Exponential backoff now gets a 1s base delay, and sub-second fixed delays round up to 1s instead of flooring to 0 (= immediate).
  - `@pikku/core`: a duration-string `retryDelay` (e.g. `'15s'`) on a workflow step was silently dropped (only numbers were honored) and fell back to exponential. It now resolves to a fixed backoff via `getDurationInMilliseconds`.

## 0.12.55

### Patch Changes

- bcfebf6: Console: accept `Authorization: Bearer <PIKKU_CONSOLE_TOKEN>`

  A console served from another origin cannot carry the session cookie, so
  every `console:*` RPC returned 403. `authBearer` gains a secret-resolved
  token mode (`token: { secretId, userSession }` — resolved through the
  secrets service per request, constant-time compare, no-op while the secret
  is unset), and the auth scaffold wires it with `PIKKU_CONSOLE_TOKEN` when
  `scaffold.console` is enabled — inside the same `addHTTPMiddleware('*')`
  call as the session middleware, since the inspector keys route-middleware
  groups by pattern (pikkujs/pikku#886).
  Set that secret in the server environment and send it as a bearer token to
  authenticate an external console.

## 0.12.54

### Patch Changes

- ded4f90: `pikku scenario --coverage` no longer requires the console addon

  The scenario instrumentation RPCs (take/reset live coverage, reset stubs, get
  stub calls) previously shipped inside the console addon, so any project
  without the addon silently lost scenario coverage and stub assertions — and
  core's `expectService` hardcoded a `console:` RPC, assuming an addon was
  installed.

  A new `scaffold.scenarios` feature (`pikku enable scenarios`, or
  `"scaffold": { "scenarios": "auth" }` in pikku.config.json) generates the
  four functions into the project scaffold as `pikkuScenario*` exposed RPCs.
  The scenario runner and `expectService` now invoke those names and the
  addon copies were removed. The source-map-aware coverage mapping (and its
  `@jridgewell/trace-mapping` dependency) moved from the addon into the CLI:
  `@pikku/core` gains only the report types plus an optional
  `CoverageService.takeReport`, which the CLI-booted coverage service
  implements and the scaffolded function calls.

## 0.12.53

### Patch Changes

- efb0406: Add in-process V8 precise coverage (`pikku dev --coverage` / `pikku serve --coverage`) with per-scenario attribution.
  - `@pikku/core`: new `V8CoverageService` (node:inspector precise coverage with snapshot + reset), exposed as the optional `coverageService` singleton service.
  - `@pikku/inspector`: function meta now records `bodyStart`/`bodyEnd` body spans (verbose meta only) so coverage can be mapped without a runtime TypeScript dependency.
  - `@pikku/cli`: `--coverage` on `pikku dev` and `pikku serve` starts the collector in-process; `pikku scenario run --coverage` resets/snapshots the server between flows and writes `.pikku/coverage/scenario-coverage.json` with per-scenario function coverage.
  - `@pikku/addon-console`: new exposed `takeLiveCoverage` / `resetLiveCoverage` RPCs; V8 ranges are mapped through inline source maps to original TypeScript lines (offset-based, so esbuild/tsx single-line output keeps full resolution).

- fe4f5ca: Add `stub`/`spy`/`isTestRun` core utils with call recording for scenario assertions.
  - `@pikku/core`: `StubTracker` moves here from `@pikku/cucumber` (which re-exports it), gaining `record`/`getCalls`/`reset`. New plain-import utils backed by a process-wide tracker: `stub(name, impl?)` (recording fake), `spy(name, real)` (record + pass through), `isTestRun()` (reads `PIKKU_TEST_RUN`). Nothing is injected into service factories and no new factory types exist — swap services with a plain `isTestRun()` conditional where needed. New scenario DSL steps: `workflow.expectService('email.send', { calledWith })` asserts recorded stub calls via the console RPC, `workflow.expectError(...)` walks error branches.
  - `@pikku/cli`: `pikku dev --test` sets `PIKKU_TEST_RUN` and wraps the dev-provided default services (email) in recording spies; independent of `--coverage`, absent from production `pikku serve`. `pikku scenario run` resets recorded calls per flow.
  - `@pikku/addon-console`: exposed `getStubCalls` / `resetStubs` RPCs next to the coverage snapshot endpoints.

## 0.12.52

### Patch Changes

- 61c9ce9: Add `actor.converse(...)` — actor agents for user journeys (#850)

  An actor can now hold a dynamic, LLM-driven conversation with a target Pikku AI
  agent in its own persona:

  ```ts
  const verdict = await actors.pm.converse({
    agent: 'todoBot',
    task: 'Get a todo created for the launch',
    evaluate: 'A todo about the launch now exists',
  })
  // verdict: { passed, reasoning, transcript }
  // then assert deterministically as the same actor:
  const todos = await actors.pm.invoke('listTodos', {})
  ```

  The actor drives the target over the real transport (the agent's own
  `agentRun` / `agentApprove` HTTP routes, signed in as the actor), plays the
  persona from its `pikku.config.json` config, answers the agent's tool-approval
  requests in-persona (`approvals: 'in-persona' | 'always' | 'never'`), and
  returns its verdict on whether the task was met. Deterministic checks stay the
  caller's job — they already hold the actor.

  The conversation engine is transport-agnostic (persona LLM + injected target
  driver); the persona's own turns run in-process via the configured
  `aiAgentRunner` (`model` from the call or the actors-service default).

  `agent` is typed against the generated agent-name union (`keyof AgentMap`), so
  it's author-time checked and autocompleted in a typed project.

- f1f39f8: Bound the actor-flow approval loop (#850)

  `converseWithTarget` now caps suspend→approve rounds within a single target turn
  (default 16, override via `maxApprovalRounds`). A cooperative target completes
  after a handful of rounds; a buggy or uncooperative one — e.g. re-requesting a
  tool the persona keeps denying — previously could spin the inner loop forever
  without ever spending a `maxTurns` credit. Exceeding the cap now throws instead
  of hanging.

- c45e98d: Run user flows from the console, actors and all (#850)

  Starting a `user-flow` workflow without explicit run actors (as the console's
  Run button does) now auto-builds HTTP actors from `USER_FLOW_ACTOR_SECRET` and
  `API_URL`: each actor signs in via the actor auth plugin — which mints the
  `actor: true` user row on first sign-in — and drives its steps over HTTP as
  that persona. When the secret or API base URL isn't configured the run simply
  proceeds without actors (with a warning) instead of failing.

  The workflow-detail view also gains the shared console header: the workflow
  selector and the "complex workflow" note now live in the header bar, the right
  details panel hides when it has nothing to show, and step nodes display their
  DSL labels (e.g. `Double ${item}`).

- 472a349: Rename the userflow concept to scenario (#862). `pikkuUserFlow` becomes `pikkuScenario`, `pikku userflow run/list` becomes `pikku scenario run/list`, the workflow meta flag `userFlow` becomes `scenario`, actor types are now `ScenarioActor`/`ScenarioActors`/`ScenarioActorConfig` (`createHttpScenarioActors`), pikku.config.json's `userFlows` key becomes `scenarios`, the generated actors file is `pikku-scenario-actors.gen.ts` (`createScenarioActors`), the actor sign-in secret env var is `SCENARIO_ACTOR_SECRET`, and the console's User Flows view is now Scenarios.

## 0.12.51

### Patch Changes

- 7ebea62: Tree-shake addon registrations in filtered inspector states (per-unit deploy codegen).
  - `filterInspectorState` drops an addon's `wireAddonDeclarations`/`usedAddons` unless something kept actually references it (kept wiring targeting `namespace:*`, kept agent/MCP tool, or a body-level `rpc.invoke('namespace:*')` from a file that still contains a kept function). The generated per-unit bootstrap no longer imports unused addon package bootstraps — previously every deploy unit registered every addon's entire function surface, which pulled dev-only code (e.g. `@pikku/addon-console`'s static `node:fs` imports) into Cloudflare Worker bundles and failed upload with `No such module "node:fs"`.
  - Body-level `rpc.invoke()` targets are now tracked per source file (`rpc.invokedFunctionsByFile`) so wiring-level `ref()` targets no longer pin an addon into every unit.
  - `aggregateRequiredServices` computes addon parent services per used addon function (from the addon's shipped per-function `services` meta) instead of blanket-adding `addonRequiredParentServices` — and matches namespaced ids only, so bare project function names colliding with addon function names no longer force the blanket.
  - Addon builds keep per-function `services` in the shipped `pikku-functions-meta.gen.json` so parent projects can do the above; addons built before this fall back to the blanket.
  - HTTP route meta records `refTarget` for `ref('namespace:fn')`-wired routes, so per-unit filtering keeps the addon registration (and only that function's services) when the route deploys.

- e57dd65: feat(console): surface the `pikku audit` report in the dev console

  Adds a view-only **Security** screen to the pikku dev console that renders the
  dependency audit produced by `pikku audit` (`.pikku/audit.json`): known
  vulnerabilities (severity, advisory, recommended version) and available
  dependency updates.
  - `@pikku/core`: exports the canonical `SecurityAuditReport` artifact type (plus
    `SecurityAuditIssue`/`SecurityAuditUpdate`/`SecurityAuditSummary` and the
    `SecuritySeverity`/`SecurityUpdateLevel` unions) — a single source of truth
    shared by the CLI (writer), the console addon (reader) and the console UI.
  - `@pikku/addon-console`: `getSecurityAudit` reads the audit artifact via the
    meta service; `runSecurityAudit` triggers `pikku audit --outdated` server-side
    (regenerating the artifact) — same shape as the Run Tests action;
    `updateDependency` bumps a package in `package.json` (preserving the `^`/`~`
    range), runs `bun install`, re-audits, and returns the fresh report.
  - `@pikku/console`: new `SecurityPage` with a **Run audit** button + reusable
    presentational `SecurityAuditView` (exported, so downstream consoles can wrap
    it with their own actions) + `useSecurityAudit`/`useRunSecurityAudit`/
    `useUpdateDependency` hooks. Issues/Dependencies lenses; per-finding
    remediation slot right-aligned in the row header (`renderRemediation`,
    defaulting to the OSS `UpdateDependencyButton`; Fabric swaps in its own
    sandbox-verified action). Empty state until an audit has been run.

## 0.12.50

### Patch Changes

- 35a9bab: UserFlowActor exposes the actor's `email` so flows can use it for
  invites/lookups instead of hardcoding the config value.
- 92bd643: User flows in the console: workflow graph extraction now captures
  `workflow.expectEventually` steps and per-step actor names (`{ actor:
actors.x }`), workflow meta carries `actors`/`title` into the serialized
  graph, the CLI emits `user-flow-actors.gen.json` for the new
  `MetaService.getUserFlowActorsMeta()`, and the console Workflows page gains a
  Workflows / User Flows / Personas toggle. Also fixes complex-workflow graphs
  being clobbered by a duplicate basic-extraction pass after successful DSL
  extraction.

## 0.12.49

### Patch Changes

- 4c17f7e: user flows: actors move onto the workflow wire + `pikku userflow` command
  - Actors are no longer a singleton service: `startWorkflow(..., { actors })`
    registers them per run and they arrive on the wire —
    `func: async ({ logger }, input, { workflow, actors })`.
  - Inspector enforces user flows are pure remote stories (PKU673): a
    pikkuUserFlow func may only destructure `logger`/`config` from services.
  - New `pikku userflow run <environment> [--flows a,b] [--tags x,y]` runs flows
    against `userFlows.environments` from pikku.config.json (secret from
    USER_FLOW_ACTOR_SECRET env), refusing internal (non-actor) steps so runs
    against staging/production never touch local services; non-zero exit on
    failure. `pikku userflow list` prints names, descriptions and tags.
  - Workflow meta now carries `title` (parity with HTTP routes/functions).

## 0.12.48

### Patch Changes

- 5f2c566: Better Auth actor plugin for user flows: `actor({ secret })` adds an `actor`
  boolean column on `user` and a `POST /sign-in/actor` endpoint (`{ email,
secret }`, constant-time compare). Actor rows are auto-created on first
  sign-in; a real (non-actor) user can never be impersonated with the secret.
  The flag propagates into the pikku core session (`CoreUserSession.actor`) via
  both `betterAuthSession` and `betterAuthStatelessSession`, so audits and
  analytics can address synthetic traffic.
- 8dfddc3: pikkuUserFlow: user flows as workflows. A complex workflow whose steps can run
  as actors over the real transport — `workflow.do(step, rpc, data, { actor:
actors.yasser })` — plus `workflow.expectEventually(...)` for polling async
  effects. Actor steps never queue and never dispatch internally, so auth
  middleware/permissions are exercised end-to-end; flows double as e2e tests and
  staged/production health checks. Ships UserFlowActor types +
  createHttpUserFlowActors (lazy sign-in via `/auth/sign-in/actor` with a
  server-held secret), inspector source `'user-flow'`, and a console badge.

## 0.12.47

### Patch Changes

- 1cd0b2f: fix audit writes silently dropped on the exposed-RPC path: the auditLog wire service was created once per transport invocation (on the outer wire, e.g. the generated rpcCaller with no audit config), so audited functions invoked via nested rpc inherited a disabled instance. The runner now re-gates auditLog per audited function, binding a fresh invocation audit to the function's own wire (correct functionId/actor attribution) and flushing it when the invocation ends. Dropped-write warnings now fall back to the singleton logger (wires rarely carry one) and name the function, so a dropped audit write is never invisible.

## 0.12.46

### Patch Changes

- d0d97cb: Stop browser bundles pulling the @pikku/core server runtime.

  `@pikku/console` (a browser package) imported pure helpers (`buildRunTimeline`,
  `reconstructStateAt`, `reconstructFinalState`, `generateCommandHelp`) from the
  `@pikku/core/workflow` and `@pikku/core/cli` barrels. Those barrels also
  re-export `PikkuWorkflowService`, `deriveInvocationId` (which imports Node's
  `crypto`), and the queue workers — so importing the pure helpers dragged the
  entire server runtime into the browser bundle.

  Two fixes:
  1. Expose browser-safe subpath exports that contain only pure, type-only-import
     modules — `@pikku/core/workflow/timeline` (run-timeline),
     `@pikku/core/workflow/types` (pure type surface), and
     `@pikku/core/cli/command-parser` — and import from those in `@pikku/console`
     so the server barrels stay out of the browser's live bundle.
  2. Import Node's crypto via the explicit `node:crypto` specifier in the
     server-only `utils/hash.ts` and `wirings/workflow/workflow-invocation-id.ts`
     (both use `createHash`). Bundlers externalize `node:`-prefixed builtins
     instead of routing them through a browser `crypto` alias, so even when the
     workflow service survives in a consumer's graph as tree-shaken dead code
     (its `addError` side-effects), its transitive `createHash` import no longer
     breaks the browser dep optimizer.

## 0.12.45

### Patch Changes

- e9a778f: feat(config): add optional `postgres` pool config to `CoreConfig`

  Postgres is a first-class adapter, so its runtime pool tuning now lives in the
  core config (sibling to `workflow`), typed via the new `PostgresConfig`:
  `maxPool`, `connectTimeout`, `idleTimeout`, `maxLifetime`, `statementTimeout`,
  `prepare`. The connection string itself stays the flat `postgresUrl`/`sqliteDb`
  field the CLI db commands read; this block is purely runtime pool options.

## 0.12.44

### Patch Changes

- 41ce2cb: Upgrade to TypeScript 6 and raise the minimum Node.js version to 22.

  All packages now build against `typescript@^6.0.3` and declare `engines.node >= 22`. Internal tooling (`ts-json-schema-generator`, `zod-to-ts`) was bumped to TypeScript 6-compatible releases.

## 0.12.43

### Patch Changes

- a8022e5: fix(workflow): scope the step advisory lock to the claim, not execution

  `executeWorkflowStep` held the step's advisory lock — and, in the Postgres
  workflow service, the pooled DB connection backing it — across the entire step
  body, including the step's own network and DB work. Under concurrency >= the DB
  pool size this self-deadlocks: every running step pins a connection on its lock
  transaction while its inner queries wait for a connection that never frees, so
  nothing makes progress and the API hangs.

  The lock is only needed to atomically _claim_ a step (read state + mark it
  `running`); once a step is `running`, the existing status guard already prevents
  any concurrent worker from re-running it. The lock now covers only the claim;
  execution and result persistence run with the lock released and the connection
  back in the pool.

## 0.12.42

### Patch Changes

- 7b5b10a: fix(workflow): include suspend steps in plannedSteps with readable displayName

  `workflow.suspend(reason)` calls now appear in the static `plannedSteps` ladder
  produced by `deriveWorkflowPlan`. Previously the inspector ignored them, so the
  runtime's `__workflow_suspend:<reason>` steps had no planned counterpart and
  the UI appended them as orphans at the bottom of the step list instead of
  showing them at the correct position.

  Changes:
  - `WorkflowPlannedStep` gains an optional `displayName` field — the human-
    readable label to show in the UI (falls back to `stepName` when absent).
  - New `SuspendStepMeta` type added to `WorkflowStepMeta`.
  - Inspector extracts `workflow.suspend('reason')` calls and emits a
    `SuspendStepMeta` step with `type: 'suspend'` and `reason`.
  - `collectNamedSteps` maps a suspend step to
    `{ stepName: '__workflow_suspend:<reason>', displayName: '<reason>' }`,
    matching the key the runtime stores so the UI can overlay live status
    onto the planned position.

## 0.12.41

### Patch Changes

- 04db6a2: Make `rpc` a required property on `PikkuWire`. It is always lazily initialised by the function runner on every invocation regardless of wire type, so marking it optional was misleading.

## 0.12.40

### Patch Changes

- ba1ab08: refactor(workflow): replace `inline: false` with `workflowQueued: true` on function meta

  The per-function workflow dispatch flag has been renamed from the confusing
  negative `inline: false` to the explicit positive `workflowQueued: true`.
  Two companion fields are also added: `workflowRetries` and `workflowTimeout`
  as function-level equivalents of the per-call-site `NodeOptions` fields.

  **Breaking change (patch — flag was undocumented):** rename `inline: false`
  to `workflowQueued: true` on any `pikkuSessionlessFunc` / `pikkuFunc` that
  dispatches its workflow steps via the queue.

  **Behaviour change:** a step marked `workflowQueued: true` now throws if no
  queue service is configured, instead of silently falling back to inline
  execution.

  **Bug fix:** `post-process.ts` was registering `wf-step-*` queues for every
  workflow step node; it now only registers them for steps that are actually
  `workflowQueued: true`, avoiding spurious queue resource allocation.

## 0.12.39

### Patch Changes

- 4be205f: Dedupe DSL step execution: extract a shared `invokeStepRpc` (step RPC + provenance wire, used by both the queue and inline executors) and a shared `runInlineRetryLoop` (the in-process running→result→retry scaffolding, used by inline RPC steps and inline function steps). No behavior change — the inline path stays straight-through O(K); the queue path keeps its suspend/replay model.
- 061c717: fix(cli): log just the message for expected failures, keep the stack for uncaught errors

  A deliberate, expected failure — e.g. `pikku all` aborting because a build gate
  (blocking diagnostics) tripped — was dumping a full workflow stack trace, burying
  the one line that matters. Errors are now classified: a `PikkuError` (or any error
  carrying an `expected` marker) prints its message alone, while a genuinely uncaught
  error still prints the full stack so it can be debugged.
  - New `isExpectedError(error)` helper (exported from `@pikku/core`): true for a
    `PikkuError` or an error flagged `expected`.
  - The `expected` flag is threaded through `SerializedError` and the in-memory
    workflow step store so it survives the step-boundary rehydration that strips the
    error's class.
  - The CLI runner's top-level catch, the `CLILogger`, and the workflow runner's
    failure log all honour it.
  - The blocking-diagnostics abort now throws a `PikkuError` subclass so it is
    treated as expected.

- 2c55e13: fix(queue): `InMemoryQueueService` redelivers failed jobs up to `options.attempts` with backoff

  Previously the in-memory queue ran each job once and dropped it on failure, so a
  transiently-failing workflow step dispatched via `inline: false` would stall the
  run forever (the orchestrator was never resumed). It now honors the `attempts`
  and `backoff` already produced by the workflow step job options, redelivering on
  failure — matching pg-boss/bullmq semantics so local/dev runs recover from
  transient step failures exactly as production does.

- c745c26: fix(workflow): inline graph runs use the same transition planner as the queue

  `continueGraphInline` had its own, weaker graph traversal that couldn't revisit a
  node (no cycles) and never recorded `fromStepName`, so an inline-run graph stored
  different step state than the same graph run through a queue. It now uses the
  shared `planGraphTransitions` planner — inline graphs get joins, cycle revisits
  (`node`, `node#1`, …) and step provenance identical to the queued path, and the
  duplicate traversal logic is removed.

- 57900b5: Add workflow run time-travel. A run's durable history (`getRunHistory`) is one row per step attempt with lifecycle timestamps; `buildRunTimeline(history)` explodes those into a flat, chronologically-ordered event stream and `reconstructStateAt(timeline, at)` folds it up to any point — a seq index or a `Date` — to recover what the run "knew" then: per-step status, the accumulated step-result cache, the walked path (via `fromStepName`), and a derived phase. These are pure, transport-independent functions (same fold for Redis/Kysely/in-memory), exported from `@pikku/core/workflow` alongside `reconstructFinalState`. `PikkuWorkflowService` gains `getRunTimeline(id)` and `reconstructRunStateAt(id, at?)` that wrap them over a run's history, inherited by every backend. Correctly handles retries (a retry's created event reopens the step and clears the prior outcome) and graph cycles (revisit ordinals are distinct path entries).
- 72694f6: feat(workflow): expose per-step attempt count + record running/succeeded/failed timestamps

  `getRunStatus` now returns `attempts` (the latest attempt count) per step, so
  consumers can show retry counts without a second history query. It already
  computed `duration` from `runningAt`/`succeededAt`, but the kysely and mongodb
  workflow stores only stamped those timestamps on the _insert_ path — the
  `running` / `succeeded` / `failed` status transitions updated the history row's
  status without setting `runningAt` / `succeededAt` / `failedAt`, so `duration`
  was always undefined. The transitions now stamp the matching timestamp, so step
  duration is populated for kysely- and mongodb-backed runs. (Redis already
  stamped on transition.) A shared service-suite test guards both behaviours.

## 0.12.38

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

## 0.12.37

### Patch Changes

- ae7fc5d: Include gateway platform and auth fields in inspected gateway metadata.
- fa7a09c: Add gateway metadata generation and display enabled gateways in the console.

## 0.12.36

### Patch Changes

- f6adc1c: LocalMetaService.getEmailMeta no longer caches — it reads the generated
  pikku-emails-meta.gen.json fresh on each call (a local JSON read is cheap),
  so newly-generated email templates surface without restarting the process.

## 0.12.35

### Patch Changes

- 6bca38f: Extend `aiAgentRunner` with AI SDK-style media methods for transcription, speech, image generation, embeddings, and reranking.

  Move `voiceInput` and `voiceOutput` into `@pikku/core/ai-agent`, backed by the injected `aiAgentRunner`.

  Deprecate `@pikku/ai-voice` and strip its exports.

## 0.12.34

### Patch Changes

- 2eaa9fd: fix(workflow): seed sessionService when session already present on wire

  When a parent workflow propagates its session to a child workflow via
  `wire.session`, `resolveSession` skipped `setInitial` because `!wire.session`
  was false, so `sessionService.freezeInitial()` returned `undefined` and
  immediately overwrote the propagated session. We now seed the sessionService
  with the existing `wire.session` so `freezeInitial()` returns the correct
  session for `pikkuFunc` steps inside child workflows.

## 0.12.33

### Patch Changes

- 5c67b7e: Add a dedicated `@pikku/core/services/temporary-file-service` export for the Node filesystem-backed temporary file service without routing it through the `services` barrel.
- 1b22977: fix(workflow): propagate pikkuUserId and session to child workflow wires

  When a workflow calls `workflow.do()` on a sub-workflow, the child wire was created
  without `pikkuUserId`. This meant that `pikkuFunc` steps inside the child workflow
  could not resolve a session — `resolveSession` had nothing to look up, causing
  `ForbiddenError` for authenticated steps.

  Two fixes:
  - `childWire` now copies `pikkuUserId` from the parent RPC service's wire, so remote
    queue workers can re-hydrate the session from the session store.
  - `orchestrateWorkflow` now propagates `session` from the parent RPC wire into the
    child workflow's execution wire, so inline execution gets the session directly
    without an extra session-store round-trip.

## 0.12.32

### Patch Changes

- a027a8e: feat: emit auth provider + plugin metadata as `auth-meta.gen.json` for the console SSO page

  The enabled social providers and Better Auth plugins are now extracted statically
  and written to a generated `auth-meta.gen.json`, replacing the runtime
  `setAuthRegistry`/`getAuthRegistry` approach — so the console can show them without
  evaluating the Better Auth factory.
  - **inspector**: the `pikkuBetterAuth` inspector now reads the `plugins` array from
    the `betterAuth({ ... })` config and records each plugin id (the callee name of
    each `plugins: [organization(), bearer()]` entry) on the auth definition.
  - **cli**: `pikku auth` (and `pikku all`) emit `auth/pikku-auth-meta.gen.json` (path
    configurable via `authMetaJsonFile`) containing `basePath`, `hasCredentials`, the
    enabled `providers` (`id` + `displayName` + `secretId`), and the enabled `plugins`
    (`id` + `displayName`). The previous `setAuthRegistry(...)` runtime wiring is
    removed from the generated `auth.gen.ts`.
  - **better-auth**: exports a `PLUGIN_REGISTRY` and `pluginDisplayName(id)` helper so
    plugin ids resolve to human-readable names.
  - **core**: removes the unreleased `setAuthRegistry`/`getAuthRegistry` runtime auth
    registry (now superseded by `auth-meta.gen.json`).
  - **addon-console**: `getAuthProviders` reads `auth-meta.gen.json` and returns the
    configured providers, plugins, and `hasCredentials` flag.
  - **console**: the Auth Providers (SSO) page fetches `console:getAuthProviders` and
    marks each provider configured/unconfigured, lists email+password credentials as a
    provider, and shows the enabled Better Auth plugins.

- a027a8e: fix: address Better Auth review findings (secret/variable batch typing, auth init, guards)
  - **core**: `SecretService.getSecrets` / `VariablesService.getVariables` (and the
    Local/Typed/Scoped/AWS implementations) now return `Partial<T>`, honestly
    reflecting that missing keys are omitted at runtime rather than typing partial
    data as fully populated. `ScopedSecretService.getSecrets` now throws on a
    disallowed key instead of silently filtering it out.
  - **cli**: the generated `services.auth()` thunk clears its memoised promise on
    rejection, so a transient Better Auth/Kysely startup failure no longer
    permanently poisons auth for the process lifetime.
  - **inspector**: the `pikkuBetterAuth` export guard now requires an exported
    `const` (rejects `export let`/`export var`), matching its error message.
  - **console**: the Microsoft auth provider's `callbackId` is `microsoft` (the
    Better Auth provider id) rather than `microsoft-entra-id`.

- a027a8e: fix(core): compose repeated global middleware registrations instead of overwriting

  `addHTTPMiddleware(pattern, …)` and `addTagMiddleware(tag, …)` stored the
  middleware group with `groups[key] = middleware`, so a second registration for
  the same pattern/tag silently replaced the first. With Better Auth, generated
  `auth.gen.ts` registers `addHTTPMiddleware('*', [betterAuthSession()])`, which
  clobbered an app's own `addHTTPMiddleware('*', [...])` global middleware (cors,
  session, credential loading) and dropped it from every route.

  Both now append to the existing group (matching `addGlobalMiddleware`, which
  already appends), so generated auth middleware composes with user-registered
  global middleware. The route meta lists each pattern once, so the combined
  group is still applied a single time per request.

- a027a8e: feat(auth): migrate auth integration from Auth.js to Better Auth

  The auth integration is now built on [Better Auth](https://better-auth.com)
  and ships as a single package, `@pikku/better-auth` (replacing the former
  `@pikku/auth-js`). There is exactly one auth package now.
  - `pikkuBetterAuth(async ({ secrets, variables }) => betterAuth({ ... }))` is the new
    single entry point. The CLI inspects the `betterAuth(...)` call and generates:
    - `auth.gen.ts` — a catch-all `${basePath}{/*splat}` HTTP route per method and
      a global `betterAuthSession({ auth })` middleware that bridges the Better
      Auth session into the Pikku wire session.
    - `auth-secrets.gen.ts` — `wireSecret(BETTER_AUTH_SECRET)` plus a
      `<PROVIDER>_OAUTH` secret for each configured social provider, and
      `wireVariable` for non-secret provider config (e.g. `MICROSOFT_TENANT_ID`,
      `COGNITO_DOMAIN`/`REGION`/`USER_POOL_ID`).
    - `auth.types.ts` — a typed `pikkuBetterAuth` re-export.
  - `add-auth` (inspector) walks into the `betterAuth(...)` options to discover the
    configured providers and required secrets/variables.
  - The auth secret is now auto-wired by codegen from `BETTER_AUTH_SECRET` — it no
    longer needs to be registered as a JWT signing key in `services.ts`.

  CLI fix included: scaffold files generated outside `srcDirectories` (e.g. an
  `auth.gen.ts` under a project's `pikku/` dir) are now added to the inspector's
  wiring files, so their routes and secret metadata are picked up. The generated
  wiring imports Pikku types via a resolved relative path instead of a hardcoded
  `#pikku` specifier, so templates without a `#pikku` import map type-check.

## 0.12.31

### Patch Changes

- fe70fe0: fix(db): make classified columns usable in Kysely queries and emit real zod

  Two fixes so data-classified DB columns (`@private`/`@pii`/`@secret`, default
  `private`) are usable end-to-end instead of poisoning ordinary app code:
  1. **Brand marker is now optional** (`{ readonly __classification__?: ... }`)
     in both `@pikku/core` and the `pikku db migrate` schema header. A required
     marker made a plain value (e.g. `string`) unassignable to a branded column
     (`Private<string>`), breaking every Kysely `where`/insert/`.set()` operand —
     any project with classified columns failed to type-check. Optional keeps the
     brand structurally present (so the inspector's PKU910 output check still
     detects it) while letting plain values flow IN. The inspector's level read is
     now union-aware (`'pii' | undefined`) so pii/secret no longer silently
     downgrade to private.
  2. **Zod codegen resolves classified `ColumnType<>`** to proper scalars instead
     of `z.unknown()`. `pikku db migrate` emits `<Table>Z`/`InsertZ`/`PatchZ` from
     the Select slot, unwrapping the brand and honoring insert-optionality from the
     Insert slot's `| undefined`. Public `Generated<T>`/bare/nested shapes are
     unchanged.

## 0.12.30

### Patch Changes

- cd101a5: feat(core): add `auditLog` service slot for per-invocation audit logs

  `CoreSingletonServices` now declares `auditLog?: AuditLog`, giving the
  per-request audit log returned by `createInvocationAudit` a typed home in the
  service container. Apps wire it in `createWireServices`
  (`return { auditLog, kysely: createAuditedKysely(kysely, { audit: auditLog }) }`)
  and the runner flushes its buffer via `close()` when the invocation ends.

  Previously there was no slot to return it from: `audit` is typed `AuditService`
  (the durable sink, `.audit()`), while `createInvocationAudit` returns an
  `AuditLog` (the request-scoped buffer, `.write/.flush/.close`). Returning the
  buffer under `audit` was a type error, so audited-Kysely wiring could not
  type-check. `auditLog` is distinct from `audit` and never shadows it.

- ac16265: fix(core): read email template assets from the absolute `emailsMeta.src` directly

  `getEmailTemplateAssets` passed an absolute `baseDir` (e.g. `/project/emails`) into
  `readProjectFile`, which resolves `join(basePath, '..', relativePath)`. Because
  `path.join` does not treat an absolute second segment as a root reset, this produced
  a non-existent compound path (`/project/packages/functions/project/emails/...`), so
  every asset read returned `null` and the email preview reported all source files
  (`theme, locale, html, subject, text`) as missing. Read the assets directly via
  `readFile(join(baseDir, rel))` instead, which resolves correctly for an absolute
  base. Verified live: a previously all-missing preview now renders.

- a05e864: fix(core): allow multiple independent suspend points in one workflow

  `getSuspendStepName()` returned the constant `'__workflow_suspend'` for every
  `workflow.suspend()` call, so all suspends in a run shared a single step row.
  Once the first suspend resolved (row → `succeeded`), every later `suspend()`
  read that same `succeeded` row and fell straight through without pausing — so a
  workflow could only ever have one working suspend point, and a second one (e.g.
  wait-for-build, then wait-for-approval) was silently skipped.

  The suspend step is now keyed on its `reason` (used raw, just namespaced so it
  can't collide with a `do`/`sleep` step of the same name), so each distinct
  reason is its own step row. A workflow can now have multiple independent
  suspends, including dynamic reasons in loops (`suspend(`Wait for ${i}`)`),
  exactly like dynamic `do()` step names. As with `do()`/`sleep()`, the reason is
  the suspend's stable identity and must be derived deterministically so it
  matches on replay. `suspend(reason)` is unchanged at the call site.

- 20750fd: feat(workflow): decide step dispatch purely per-function

  Workflow step execution (inline vs queue dispatch) is now decided entirely by
  the step's function `inline` flag — the workflow-level / run-level `inline`
  meta no longer participates in per-step dispatch.
  - Steps default to **inline**, so a normally-started (queue-backed) workflow
    runs its whole chain in one orchestrator pass instead of one queue
    round-trip per step.
  - A function marked `inline: false` is dispatched via the queue (its own
    worker, retry isolation). When `inline: false` but no `queueService` is
    configured, the step falls back to inline and emits a `logger.warn` instead
    of silently swallowing the misconfiguration.
  - Removed the now-unused workflow-level `inline` from `WorkflowsMeta` /
    `WorkflowRuntimeMeta`, the inspector's workflow extraction, the DSL→graph
    converter, and the deploy analyzer / service inference (which now key off
    the per-function flag). Run-level `inline` is retained: it still controls
    whether a whole run executes in-process without queue infrastructure.

## 0.12.29

### Patch Changes

- 294e365: Fix body stream caching in PikkuFetchHTTPRequest so that arrayBuffer() can be called after body() has already consumed the stream via text(). This is required for Auth.js CSRF validation to work correctly when integrated with Pikku's internal fetch.

## 0.12.28

### Patch Changes

- 2cf67be: Add inline option to pikkuFunc/pikkuSessionlessFunc for workflow step dispatch

  By default, workflow steps now run inline (no queue hop). Set inline: false on a function to force dispatch through the queue for that step.

## 0.12.27

### Patch Changes

- 4b5c75b: feat(auth-js): wire OIDC config (issuer/tenantId) as variables, expand provider registry
  - Move `issuer` and `tenantId` out of the secret blob for OIDC providers (auth0, okta, azure-ad, keycloak, cognito, microsoft-entra-id) — they are public config URLs, not secrets. Now registered via `wireVariable` and loaded at runtime via `services.variables.get()`.
  - Expand provider registry from 13 to 31 providers: reddit, notion, instagram, zoom, figma, tiktok, threads, patreon, dropbox, bitbucket, hubspot, salesforce, atlassian, strava, keycloak, cognito, microsoft-entra-id added.
  - `serialize-auth-gen` emits `wireVariable({...})` declarations and `services.variables.get()` calls in the generated factory for OIDC providers.
  - Integration verifier exercises real `/auth/providers` endpoint with `LocalSecretService` + `LocalVariablesService`, including a spy test proving `services.variables.get('AUTH0_ISSUER')` is called at request time.

- 4b5c75b: Add end-to-end data classification for SQLite and Postgres projects.

  **Core (`@pikku/core`):** New `Private<T>` and `Secret<T>` intersection brands, `ClassificationManifest`, `ColumnClassification`, and `AnonymizeStrategy` types exported from `data-classification.ts`.

  **CLI (`@pikku/cli`):**
  - SQL comment annotations: `-- @public`, `-- @private[:strategy]`, `-- @secret[:strategy]` on `CREATE TABLE` columns and `ALTER TABLE ... ADD COLUMN` statements. Unannotated columns default to `private`.
  - `pikku db migrate` now emits a `classification.gen.ts` manifest alongside `schema.d.ts`.
  - New `pikku db audit` command — prints a per-column classification summary and warns on `private`/`secret` columns with no anonymize strategy.
  - Postgres dialect support in `resolveDb`, `PostgresMigrationExecutor`, and `PostgresIntrospector`.

  **Inspector (`@pikku/inspector`):** New PKU910 check — `findPiiPaths()` walks inferred function return types looking for `__pii__` brands (including inside `Array<T>`, `Record<K,V>`, and index signatures) and fails the build if a function exposes branded fields in its output.

## 0.12.26

### Patch Changes

- 909eb25: Add audit logging support for function invocations and database queries.

  Introduces `AuditService` and `createAuditedKysely` — configurable audit capture with best-effort and transactional durability modes. Audit logs capture session metadata (user, org), RPC call details, and Kysely query operations (type, tables, changes). Audit context is scoped per-invocation so nested RPC calls are correctly attributed.

## 0.12.25

### Patch Changes

- 665bdb0: Add end-to-end data classification for SQLite and Postgres projects.

  **Core (`@pikku/core`):** New `Private<T>` and `Secret<T>` intersection brands, `ClassificationManifest`, `ColumnClassification`, and `AnonymizeStrategy` types exported from `data-classification.ts`.

  **CLI (`@pikku/cli`):**
  - SQL comment annotations: `-- @public`, `-- @private[:strategy]`, `-- @secret[:strategy]` on `CREATE TABLE` columns and `ALTER TABLE ... ADD COLUMN` statements. Unannotated columns default to `private`.
  - `pikku db migrate` now emits a `classification.gen.ts` manifest alongside `schema.d.ts`.
  - New `pikku db audit` command — prints a per-column classification summary and warns on `private`/`secret` columns with no anonymize strategy.
  - Postgres dialect support in `resolveDb`, `PostgresMigrationExecutor`, and `PostgresIntrospector`.

  **Inspector (`@pikku/inspector`):** New PKU910 check — `findPiiPaths()` walks inferred function return types looking for `__pii__` brands (including inside `Array<T>`, `Record<K,V>`, and index signatures) and fails the build if a function exposes branded fields in its output.

## 0.12.24

### Patch Changes

- c02275f: Add per-request API key override to AI agent runner

  `VercelAIAgentRunner` gains an optional `providerFactory` constructor param and a `withApiKey(apiKey)` method that forks a new runner scoped to a given key without touching the global singleton.

  `RunAIAgentParams` gains an optional `getCredential` accessor so callers can thread per-request credentials (e.g. a user's `AI_API_KEY` from the credential wire service) into `prepareAgentRun`. If a credential is found and the runner supports `withApiKey`, the runner is forked before the agent executes.

  `AIAgentRunnerService` interface gains the optional `withApiKey?` method.

- 0bd0433: Add `db.engine` and `db.pgVersion` to the CLI config types, and make local env-backed secrets fall back to raw strings when JSON parsing fails.

## 0.12.23

### Patch Changes

- 8d09f12: Forward pikkuAgent function name to LiteLLM as request metadata for per-agent usage breakdown.

  Adds an optional `agentId` field to `AIAgentRunnerParams`. The wiring layer (`runAIAgent`, `streamAIAgent`, and the resume path) sets this to the agent's registered function name before invoking the runner. `VercelAIAgentRunner` injects it into `providerOptions` as `metadata.agent_id` so LiteLLM includes it in spend logs, enabling per-agent token and cost breakdowns.

## 0.12.22

### Patch Changes

- 265461b: Improve schema identifier sanitization in the CLI and prefer specific runtime error messages in HTTP error responses.

## 0.12.21

### Patch Changes

- 9060165: Agents now declare their model directly as `<provider>/<model>` (e.g. `openai/gpt-4o`). The `models`, `agentDefaults`, and `agentOverrides` config blocks have been removed.

  **Migration:** replace any bare `model: 'alias'` values with the full provider-qualified form and remove those blocks from `pikku.config.json`.

- 9060165: WebSocket channels now expose `setState`, `getState`, and `clearState` — channel state and session lifecycle are managed independently.
- 9060165: Workflow steps now support per-step `retries` and `retryDelay` configuration. Cloudflare deployments gain Workflow Durable Object bindings for graph-DSL workflows on Workers-for-Platforms, and the deploy bundle now boots cleanly on the Cloudflare Workers runtime.

## 0.12.20

### Patch Changes

- 18acebe: feat(core): scope bare `rpc.invoke()` calls to the caller's addon package

  Addon functions calling `rpc.invoke('foo')` (bare, no colon) previously only
  resolved against root RPC meta and threw `RPCNotFoundError` for the addon's
  own functions, forcing authors to prefix every call with their consumer-facing
  namespace (`'cli:foo'`) — which couples the addon to its caller's `wireAddon({ name })`.

  `ContextAwareRPCService` now carries an optional `packageName` passed through
  from `runPikkuFunc` via `getContextRPCService`. For bare names from inside an
  addon, resolution first checks the caller's package function meta, then falls
  back to root. Applies to both `rpc.invoke()` and `rpc.rpcWithWire()`. Explicit
  namespaced calls (`'stripe:createCharge'`) and root-namespace calls are unchanged.

- 66d1b4f: feat(content)!: bucket-aware ContentService with typed object args

  BREAKING CHANGE: All `ContentService` methods now take object args with a
  required `bucket` field. The interface is generic over `TBucket extends string`
  so callers can constrain bucket names to a typed union.

  Migration:

  ```ts
  // Before
  content.getUploadURL(fileKey, contentType)
  content.signContentKey(key, expiresAt)
  content.writeFile(assetKey, stream)
  content.readFile(assetKey)
  content.deleteFile(assetKey)

  // After
  content.getUploadURL({ bucket, fileKey, contentType })
  content.signContentKey({ bucket, contentKey, dateLessThan: expiresAt })
  content.writeFile({ bucket, key, stream })
  content.readFile({ bucket, key })
  content.deleteFile({ bucket, key })
  ```

  - New exported types: `SignContentKeyArgs`, `SignURLArgs`, `GetUploadURLArgs`,
    `UploadURLResult`, `BucketKeyArgs`, `WriteFileArgs`, `CopyFileArgs`.
  - `LocalContent` stores objects under `<base>/<bucket>/<key>`.
  - `S3Content` and `B2Content` treat the logical bucket as a key prefix within
    the configured underlying storage bucket.
  - `workflow-screenshot` addon takes `bucket?` / `key?` input; default bucket
    resolved from `PIKKU_WORKFLOW_SCREENSHOT_BUCKET` variable, no hardcoded
    fallback.

- 3e35b99: feat(core): scope bare workflow names to the caller's addon package

  Parallel to the RPC scoping fix for addon functions. Addon code calling
  `services.workflowService.runToCompletion('myWorkflow', ...)` (bare name,
  no colon) previously missed workflows registered under the addon's package
  scope and threw `WorkflowNotFoundError`, forcing authors to hard-code
  the consumer-facing namespace (`'cli:myWorkflow'`) — which couples the
  addon to its caller's `wireAddon({ name })`.

  `getOrCreatePackageSingletonServices` in the function-runner now wraps
  the package's `workflowService` with a Proxy that auto-prefixes bare
  workflow names on `startWorkflow` / `runToCompletion` with the addon's
  consumer-defined namespace (looked up from `pikkuState(null, 'addons',
'packages')`). Explicit `'ns:name'` calls and root-namespace workflows
  are unchanged.

## 0.12.19

### Patch Changes

- b9ed73e: Add deterministic workflow planned-step metadata support and SSE init stream payload generation.
  - Persist `deterministic` and `plannedSteps` on workflow runs in core and service adapters.
  - Expose planned-step metadata on workflow run status responses.
  - Emit an initial `type: 'init'` SSE event for deterministic workflow streams before incremental updates.
  - Add CLI tests covering serialized stream route output for init/update/done event behavior.

## 0.12.4

## 0.12.18

### Patch Changes

- 311c0c4: Unify session persistence through SessionStore, remove session blob from ChannelStore
  - PikkuSessionService now persists sessions via SessionStore on set()/clear() instead of every function call
  - ChannelStore no longer stores session data — maps channelId to pikkuUserId only
  - ChannelStore API: setUserSession/getChannelAndSession replaced with setPikkuUserId/getChannel
  - Serverless channel runner resolves sessions from SessionStore using pikkuUserId from ChannelStore

## 0.12.17

### Patch Changes

- 854737b: Add `ListInput<F, S>` / `ListOutput<Row>` / `Filter<F>` types for list-function primitives.

  A "list function" is any Pikku function that returns a paginated collection. Adopting this shape unlocks a shared vocabulary across MCP tools, AI agents, typed RPC clients, and widget libraries — they all reason about cursor, filter, sort, and search uniformly.

  These are purely structural constraints; no runtime behaviour change. A list function is still a normal `pikkuFunc` whose input extends `ListInput<F, S>` and output extends `ListOutput<Row>`.

  ```ts
  import { pikkuFunc } from '#pikku'
  import type { ListInput, ListOutput } from '@pikku/core'

  export const listSessions = pikkuFunc<
    ListInput<{ status?: SessionStatus[] }, 'user' | 'status' | 'uploaded_at'>,
    ListOutput<Session>
  >({
    func: async ({ kysely }, input) => {
      /* ... */
    },
  })
  ```

  `Filter<F>` is a recursive AND/OR tree: arrays are AND of children, objects with label keys are OR of children, single-key objects with a field name from `F` are leaf predicates. Leaf operators mirror Prisma's vocabulary (`equals`, `in`, `notIn`, `gt`, `gte`, `lt`, `lte`, `contains`, `startsWith`, `endsWith`, `not`, `mode`).

  Follow-ups (separate PRs): `applyFilter<DB>(qb, filter)` Kysely helper, `usePikkuListQuery` in the CLI's react-query generator, first-class MCP list-tool shape.

## 0.12.16

### Patch Changes

- fbcf5b9: Add middleware priority system, telemetry middleware, and statusCode getter. Middleware now supports named priority levels (highest, high, medium, low, lowest) that control execution order regardless of registration order. Includes telemetryOuter and telemetryInner middleware for observability instrumentation via structured console.log output. PikkuHTTPResponse now exposes a readonly `statusCode` getter across all response implementations.

## 0.12.15

### Patch Changes

- 9e8605f: Add Workers for Platforms dispatch namespace support and AI agent fixes.
  - deploy-cloudflare: Thread dispatchNamespace through deploy pipeline, reads CF_DISPATCH_NAMESPACE env var
  - core: Fix auth-gated tools visible to unauthenticated sessions (null session now hides permission-gated items)
  - core: Recursive null stripping in AI agent tool call resume path
  - ai-vercel: Handle anyOf/oneOf/array types when making optional fields nullable for strict providers

- 624097e: Add deploy pipeline with provider-agnostic architecture
  - Add MetaService with explicit typed API, absorb WiringService reads
  - Add deployment service, traceId propagation, scoped logger
  - Rewrite analyzer: one function = one worker, gateways dispatch via RPC
  - Add Cloudflare deploy provider with plan/apply commands
  - Add per-unit filtered codegen for deploy pipeline
  - Skip missing metadata in wiring registration for deploy units
  - Fix schema coercion crash when schema has no properties
  - Fix E2E codegen: double-pass resolves cross-package Zod type imports

- 7ab3243: Add server-fallback deployment target for functions that can't run serverless.

  Functions can declare `deploy: 'serverless' | 'server' | 'auto'`. With `serverlessIncompatible` config, the analyzer auto-routes functions using incompatible services to a container.

  Server functions are merged into a single tree-shaken unit with a PikkuUWSServer entry, Dockerfile, and CF Container proxy Worker.

  Also adds sub-path exports to @pikku/cloudflare for tree-shaking (greet bundle 1.6MB → 444KB) and deploy verifiers for cloudflare, serverless, and azure providers.

## 0.12.14

### Patch Changes

- f85c234: Add unified credential system with per-user OAuth and AI agent pre-flight checks
  - Unified CredentialService with lazy loading per user via pikkuUserId
  - wire.getCredential() for typed single credential lookup
  - MissingCredentialError with structured payload for client-side connect flows
  - Console UI: Global/Users credential tabs, per-user OAuth connect/revoke
  - AI agent pre-flight check: detects missing OAuth credentials from addon metadata, shows "Connect your accounts" prompt before chat
  - CLI codegen: generates credentialsMeta per addon package for runtime lookup
  - Vercel AI runner: catches MissingCredentialError as runtime fallback

- 88d3100: Fix CLI command resolution for addon functions by passing packageName to addFunction during registration.

## 0.12.13

### Patch Changes

- 2ce0733: Fix credential services template variable passing, duplicate body/path param collision, and add credentialOverrides to wireAddon.

## 0.12.12

### Patch Changes

- 84f01ad: Add credentialOverrides to wireAddon for remapping credential names, fix credential services template to pass variables argument.

## 0.12.11

### Patch Changes

- 4e52200: Add \_\_raw CLI channel handler for server-side arg parsing. Enables WebSocket CLI clients to send raw args without needing client-side command metadata.

## 0.12.10

### Patch Changes

- 0f59432: Add per-user credential system with CredentialService, OAuth2 route handlers, and KyselyCredentialService with envelope encryption
- 52b64d1: Provide workflow wire to graph nodes for sleep/suspend support. Graph nodes now receive a workflow wire alongside the graph wire, enabling tools like `graph:sleep` to work in graph execution context. Improves dynamic workflow system instructions with output path documentation, nested path examples, and design principles for AI agents.

## 0.12.9

### Patch Changes

- e412b4d: Replace raw Error throws in AI agent runner/stream/prepare with typed PikkuError subclasses. `AIProviderNotConfiguredError` (503) replaces "AIAgentRunnerService not available" with a user-friendly message. `AIProviderAuthError` (401) available for API key validation errors.
- 53dc8c8: Fix toWebRequest to respect x-forwarded-proto and x-forwarded-host headers behind reverse proxies. Previously always used http:// which broke OAuth callback URLs behind TLS-terminating proxies like Fly.io.
- 0a1cc51: Add secure defaults for cookie authentication: httpOnly, secure, sameSite 'lax', and path '/'. User-provided options override these defaults.
- 0a1cc51: Prevent internal error details from leaking to clients. Stack traces via exposeErrors are now blocked in production. SSE and WebSocket error handlers use registered error responses instead of raw error messages. Secret key names and route paths are no longer included in error messages.
- 0a1cc51: Cap form-urlencoded parameters at 256 to prevent abuse via unbounded parameter parsing.
- 0a1cc51: Add path traversal protection to LocalContent file operations. Asset keys are now validated to stay within the configured upload directory.
- 0a1cc51: Use private Symbol for global pikku state key to prevent external code from accessing framework internals via Symbol.for().
- 0a1cc51: Filter out **proto**, constructor, and prototype keys during request data merging to prevent prototype pollution.
- 0a1cc51: Improve LocalContent URL signing with proper signedAt/expiresAt parameters. When an optional JWTService is provided, URLs include a cryptographic signature for verification.
- 0a1cc51: Fix timeout middleware to use Promise.race instead of throwing inside setTimeout, which caused uncatchable exceptions that crashed the process.
- 0a1cc51: Use constant-time comparison for static bearer token authentication to prevent timing side-channel attacks.
- 8b9b2e9: Fix child workflow completion in queued execution mode. When a sub-workflow completes, the parent step is now marked as succeeded and the parent orchestrator resumes automatically via `onChildWorkflowCompleted`. Adds `parentStepId` to `WorkflowRunWire` to track the parent step without querying. Retains advisory locks in PgKyselyWorkflowService for concurrency safety. Fixes pgboss `registerQueues` to accept an optional logger parameter.
- 8b9b2e9: Add debug-level logging to workflow service for step scheduling, execution, and orchestration to aid troubleshooting.
- b973d44: Add `inline` property to workflow function definitions. When `inline: true` is set on a workflow, it always executes inline without dispatching to the queue service, even when a queue service is available. This is useful for workflows that should run synchronously within the parent process (e.g. scaffolding/setup steps that produce local files).

  The flag flows from the function definition through the inspector, into the serialized workflow graph, and is checked at runtime by the workflow service.

- 8b9b2e9: Strip undefined values from workflow step data before dispatching to the queue service, preventing postgres UNDEFINED_VALUE errors.
- 8b9b2e9: Support sub-workflow invocation in graph-based workflow steps. When a step's rpcName refers to a registered workflow instead of an RPC function, `executeGraphStep` now starts it as a child workflow and polls for completion. Respects the `inline` meta flag on the sub-workflow.

## 0.12.8

### Patch Changes

- 09491c6: Fix toWebRequest to respect x-forwarded-proto and x-forwarded-host headers behind reverse proxies. Previously always used http:// which broke OAuth callback URLs behind TLS-terminating proxies like Fly.io.

## 0.12.7

### Patch Changes

- 66519c9: Remove explicit Transfer-Encoding and Connection headers from SSE responses. The transport layer handles chunked encoding automatically, and setting it explicitly causes double-encoding behind reverse proxies like Caddy.

## 0.12.6

### Patch Changes

- bb27710: Add optional `uploadHeaders` to `ContentService.getUploadURL` return type, allowing storage backends (e.g. Backblaze B2) to provide required headers for direct uploads.
- a31bc63: Fix SSE error handler to send `[DONE]` as JSON (`{"type":"done"}`) for consistency with all other SSE messages.
- 3e79248: Add setStepChildRunId to workflow service implementations and auto-bootstrap in pikku all
- b0a81cc: Support sub-workflows in `workflow.do()`: when a string name is passed, it now checks if the name refers to a registered workflow and runs it as a sub-workflow, falling back to RPC invocation if not found. The `TypedWorkflow.do` type now also accepts workflow names with typed input/output. Steps that spawn sub-workflows expose `childRunId` on the step state so clients can stream sub-workflow progress.
- 6413df7: Propagate session and RPC service from the originating request to workflow runs, fixing "Authentication required" errors for workflows with `auth: true`.

## 0.12.5

### Patch Changes

- 198e68f: Add hot-reload for dev mode: reload functions, middleware, and permissions without server restart.

## 0.12.4

### Patch Changes

- 688b5e8: InMemoryWorkflowService now implements WorkflowRunService interface, adding listRuns, getRunSteps, getDistinctWorkflowNames, and deleteRun methods.

### Patch Changes

- InMemoryWorkflowService now implements WorkflowRunService interface (listRuns, getRunSteps, getDistinctWorkflowNames, deleteRun)

## 0.12.3

### Patch Changes

- 387b2ee: Add approval descriptions, rename requiresApproval to approvalRequired, export all service interfaces, add exposeErrors option to HTTP runner, promote addons to top-level state, add packageName to CommonWireMeta, add errors to function config, and improve agent runner streaming
- 32ed003: Add envelope encryption utilities and database-backed secret services with KEK rotation support
- 7d369f3: Fix agent sub-agent tool execution failures: use UUID for sub-agent thread IDs (was exceeding varchar(36) DB column), and synthesize error results for failed tool calls in non-streaming run() to prevent "Tool result is missing" cascading errors.
- 508a796: Fix MCP server not exposing addon tools: resolve namespaced function IDs in MCP runner, load addon schemas after schema generation, and use resolveFunctionMeta for MCP JSON serialization
- ffe83af: Add Web Response passthrough support and fix close() flushing
  - HTTP runner detects when a function returns a Web `Response` object and applies it directly via `applyWebResponse()`, enabling seamless integration with libraries like Auth.js
  - Add `send()` method to `PikkuHTTPResponse` for setting body without Content-Type headers
  - Add `headers()` method to `PikkuHTTPRequest` for retrieving all headers as a record
  - Add `toWebRequest()` and `applyWebResponse()` utilities for Web Request/Response conversion
  - Fix `close()` in Express, Fastify, and UWS responses to flush buffered status/headers/body before ending the connection

- c7ff141: Add WorkflowVersionStatus type with draft→active lifecycle for AI-generated workflows, type all DB status fields with proper unions instead of plain strings

## 0.12.2

### Patch Changes

- cc4c9e9: Add gateway meta-wiring for messaging platforms:
  - New `wireGateway()` API with three transport types: webhook, websocket, listener
  - `GatewayAdapter` interface for platform-specific parse/send logic
  - `PikkuGateway` wire object (`wire.gateway`) with senderId, platform, and send()
  - `GatewayService` interface and `LocalGatewayService` for listener gateway lifecycle
  - `createListenerMessageHandler()` helper for building listener message callbacks
  - Add `'gateway'` to `PikkuWiringTypes` and `gateway` to `PikkuWire`
  - Add `gateway` state block to `PikkuPackageState`

- 3e04565: chore: update dependencies to latest minor/patch versions

## 0.12.1

### Patch Changes

- 62a8725: Rename 'external' to 'addon' throughout the codebase. All types, functions, config keys, and CLI options previously named `external` or `External` are now named `addon` or `Addon` (e.g. `ExternalPackageConfig` → `AddonConfig`, `externalPackages` → `addons`, `function-external` → `function-addon`).
- a3bdb0d: Add AI middleware hooks for per-tool-call lifecycle and post-step observability:
  - `beforeToolCall` / `afterToolCall`: per-tool-call hooks for logging, caching, input sanitization, and result transformation
  - `afterStep`: post-step observation hook with full step context (text, toolCalls, toolResults, usage, finishReason)
  - `onError`: error-specific hook for alerting and diagnostics (non-throwing, won't affect error flow)

- e0349ff: Fix critical security vulnerability in channel message handler: `validateAuth` was being called with `channelHandler` (always truthy) instead of the actual user session, meaning auth checks always passed and unauthenticated clients could send messages to protected channels. Also fix an information disclosure issue where the full channel config object was being logged on unhandled messages.
- 62a8725: Internalize singleton services management in the serverless channel runner, consistent with how other runners handle it. `createWireServices` and `singletonServices` no longer need to be passed explicitly to serverless channel runner calls.
- e04531f: Security hardening: improve CORS handling, redirect validation, and error logging in the HTTP runner. Export additional internal utilities needed by native runtime adapters.
- 62a8725: Fix security issue in `function-runner`: functions declared with `pikkuFunc` (which always require a session) now always throw `ForbiddenError` when called without a session, even if the wiring has `auth: false`. Previously a misconfigured wiring could bypass authentication entirely — the runner only logged a warning instead of blocking the call.
- a83efb8: Handle OPTIONS preflight requests automatically in fetchData when no explicit OPTIONS route is matched. Runs global HTTP middleware (e.g. CORS) and returns 204. Remove redundant startWorkflowRun and streamAgentRun pass-through functions from addon-console.
- 8eed717: Add `readonly` flag to function config and runtime enforcement. Functions can be marked `readonly: true` in their config. At runtime, if a session has `readonly: true`, only functions marked as readonly can be called — otherwise a `ReadonlySessionError` (403) is thrown.
- 62a8725: `pikku versions check` now prints rich, human-readable output for all contract version errors instead of raw error codes. Each error type (PKU861–PKU865) shows the function name, separate input/output schema hashes with a `prev → current` arrow, and clear next-step instructions.

  The version manifest now stores separate `inputHash` and `outputHash` per version entry (backward-compatible — old string-hash manifests still load and validate correctly). `VersionValidateError` gains optional detail fields (`functionKey`, `version`, `previousInputHash`, `currentInputHash`, `previousOutputHash`, `currentOutputHash`, `nextVersion`, `latestVersion`, `expectedNextVersion`) for use by tooling.

- 62a8725: Replace config-based addon declarations with the new `wireAddon()` code-based API. Addons are now declared directly in wiring files using `wireAddon({ name, package, rpcEndpoint?, auth?, tags? })` instead of the `addons` field in `pikku.config.json`. The inspector reads these declarations from the TypeScript AST at build time.
- 62a8725: Add `secretOverrides` and `variableOverrides` support to `wireAddon()`. These optional maps allow an app to remap an addon's secret/variable keys to its own names (e.g. `secretOverrides: { SENDGRID_API_KEY: 'MY_EMAIL_API_KEY' }`). The inspector validates that all override keys exist in the app's own secrets/variables definitions.

### New Features

- AI agents with `pikkuAIAgent()` — define agents with tools, sub-agents, memory, structured output, and streaming via SSE
- AI middleware hooks (`pikkuAIMiddleware`) for input, stream, and output transformation
- Tool approval flow — suspend agent execution pending human approval
- Channel middleware (`pikkuChannelMiddleware`) for intercepting and transforming channel events
- Remote RPC — call functions across servers with `rpc.remote()` and `DeploymentService`
- HTTP route groups with `wireHTTPRoutes` for shared basePath, tags, and auth
- Workflow graph engine with `createGraph()` type-safe builder
- Workflow HTTP helpers: `workflow()`, `workflowStart()`, `workflowStatus()`, `graphStart()`
- Workflow DSL with rich step types (branch, parallel, fanout, switch, filter)
- Trigger system with `wireTrigger()` and `wireTriggerSource()`
- OAuth2 support with `wireOAuth2Credential` and `OAuth2Client`
- Secret and variable declarations with `wireSecret()` and `wireVariable()`
- `TypedSecretService` and `TypedVariablesService` for compile-time validated access
- `defineCLICommands` and `defineChannelRoutes` for external composition
- Built-in CORS middleware
- `disabled: true` support on all wirings and functions
- `createWireServices` and `createConfig` are now optional
- `InMemoryWorkflowService` and `InMemoryTriggerService` for testing

### Breaking Changes

- `PikkuInteraction` → `PikkuWire`, `CreateSessionServices` → `CreateWireServices`
- `wireForgeCredential` → `wireCredential`
- `startWorkflowByWire` → `startWorkflowByHTTPWire`
- Renamed all `forge` → `node` naming
- Renamed `credential` → `secret` across core types
- `WorkflowService.createRun` signature changed (new `inline`, `graphHash` params)
- Auth enforced by default for `pikkuFunc`

## 0.11.0

## 0.11.2

### Patch Changes

- db9c7bf: Add workflow graph system with type-safe builder

### Features

- f35e89da: Add workflow graph system with type-safe builder
  - `createGraph<RPCMap>()` for building workflow graphs with full type safety
  - `wireWorkflowGraph()` for registering workflow graphs
  - `graphNode()` helper for type-safe node creation
  - Graph scheduler for execution (continueGraph, startWorkflowGraph)
  - TypedRef for type-safe input refs in workflow graphs
  - `setBranchTaken` added to WorkflowService interface
  - Trigger runner for workflow triggers

### Breaking Changes

- Rename `pikkuWorkflowFunc` to `pikkuWorkflowComplexFunc`
- Rename `pikkuWorkflowDSTFunc` to `pikkuWorkflowFunc`

## 0.11.1

### Patch Changes

- 4b811db: chore: updating all dependencies
- e12a00c: feat: adding initialSession to PikkuWire which is correctly typed (undefined / not depending on function type)
- 4579434: breaking: changing the signature of functions
- 28aeb7f: breaking: extract docs in the wiring meta
- ce902b1: feat: adding in pikkuSimpleWorkflowFunc
- 06e1a31: breaking: change session services to wire services

### Minor Changes

- Add workflow orchestration engine with step execution and retries
- Add scheduler service abstraction
- Remove file-based channel and eventhub stores

# @pikku/core

## 0.10.2

### Patch Changes

- ea652dc: Refactor channel middleware handling and add lifecycle middleware support

  **Breaking Changes:**
  - Improved middleware resolution for channel message handlers to properly combine channel-level and message-level middleware
  - Fixed cache key collisions when multiple message handlers use the same function

  **New Features:**
  - Add `runChannelLifecycleWithMiddleware` helper in `channel-common.ts` for consistent lifecycle function execution
  - Support middleware on `onConnect` and `onDisconnect` lifecycle functions
  - Channel-level middleware now properly applies to all messages in the channel

  **Bug Fixes:**
  - Fix middleware ordering: channel middleware → message middleware → inherited middleware
  - Fix cache key generation to include routing information (prevents cache collisions)
  - Properly detect wrapper objects vs direct function configs for message handlers

- 4349ec5: Add file-based storage implementations for serverless environments

  **New Services:**
  - Add `FileChannelStore` for file-based channel storage (suitable for AWS Lambda /tmp)
  - Add `FileEventHubStore` for file-based event hub subscriptions
  - Export new services in package.json for use in serverless runtimes

  **Bug Fixes:**
  - Fix serverless channel runner to handle disconnect gracefully when channel is already cleaned up
  - Fix MCP runner to pass `mcp` service to functions and use correct function type

- 44d71a8: fix: fixing inspector ensuring pikkuConfig is set

## 0.10.1

### Patch Changes

- 778267e: fix: fixing inspector ensuring pikkuConfig is set

## 0.9.0

## 0.10.0

This release includes significant improvements across the framework including tree-shaking support, middleware/permission factories, enhanced CLI functionality, improved TypeScript type safety, and comprehensive test strategies.

For complete details, see https://pikku.dev/changelogs/0_10_0.md

## 0.9.12-next.0

### Patch Changes

- feat: running @pikku/cli using pikku

## 0.9.11

### Patch Changes

- 6ee87c1: fix: local content server name slashes

## 0.9.10

### Patch Changes

- a2062b7: feat: adding a server url prefix for local content

## 0.9.9

### Patch Changes

- 99c2b3a: fix: removing duplicated interaction values from pikku functions

## 0.9.8

### Patch Changes

- ea89575: feat: adding the ability for custom schema validation / retrieving schemas to use (for example with openapi json_response)

## 0.9.7

### Patch Changes

- 85a1c76: fix: fixing delete method return type in local-content and ignoring body (for now) in delete calls

## 0.9.6

### Patch Changes

- 6059c87: refactor: move PikkuPermission to pikkuPermission and same for middleware for api consistency to to improve future features
- 6db63bb: perf: changing http meta to a lookup map to reduce loops
- 74f8634: perf: moving router externally to be able to swap them out, similar to hono
- 766fef1: feat: adding caching for middleware and permissions

## 0.9.5

### Patch Changes

- 7e1f5b3: feat: implement ordered middleware and permission execution system

  ## New Features

  ### Ordered Execution System

  Both middleware and permissions now execute in a specific hierarchical order:
  1. **Wiring Tags** - Tag-based middleware/permissions from wiring level (e.g., HTTP route tags)
  2. **Wiring Middleware/Permissions** - Direct wiring-level middleware/permissions
  3. **Function Middleware** - Function-level middleware
  4. **Function Tags** - Tag-based middleware/permissions from function level

- b443405: feat: adding middleware and functions by tags

## 0.9.4

### Patch Changes

- c18800d: feat: adding queue and scheduledTask to interactions

## 0.9.3

### Patch Changes

- 9691aba: fix: add-functions should support both functions only and objects
- 2ab0278: refactor: no longer import ALL functions, only the ones used by rpcs
- 81005ba: feat: creating a smaller meta file for functions to reduce size

## 0.9.2

### Patch Changes

- 1256238: feat: pikkufunc in types extends function config to include all the different params
- 6cf8efd: feat: Adding PikkuDocs to function definition

  refactor: renaming APIDocs to PikkuDocs

- d3a9a09: refactor: change addMiddleware to addHTTPMiddleware due to route support'

  chore: export addHTTPMiddleware from pikku-types for consistency

- 840e078: refactor: change APIMiddleware type to PikkuMiddleware
- 667d23c: feat: adding expose to function config (although it isn't yet wired up)
- a5905a9: chore: updating all dependencies

## 0.9.1

### Patch Changes

- fdb1593: core: bumping everything with a patch to sync up the major release inconsistencies in dependencies

### Breaking Changes

- Normalized all transports to use "wirings" instead of events/routes/transports for consistency across the framework

## 0.8.0

## 0.8.2

### Patch Changes

- 0fb4b3d: refactor: mcp server expects json and not file path

## 0.8.1

### Patch Changes

- 3261090: refactor: moving mcp endpoints into core
- 7c592b8: feat: support for required services and improved service configuration

  This release includes several enhancements to service management and configuration:
  - Added support for required services configuration
  - Improved service discovery and registration
  - Added typed RPC clients for service communication
  - Updated middleware to run per function

- 30a082f: refactor: moving service implementations out of pikku/core since they aren't all edge compatible

### Major Features

- **Model Context Protocol (MCP) Support**: Added MCP implementation with resources, tools, and prompts
- **Queue System**: Added queue support with runners and workers
- **RPC (Remote Procedure Calls)**: Added typed RPC calls inside functions with local and remote support
- **Middleware Runner**: Added middleware runner to functions for enhanced request processing
- **Multiple Bootstrap Files**: Added support for different transport bootstrap files
- **Middleware Runner**: Run middleware on any function

## 0.7.8

### Patch Changes

- 8b4f52e: fix: nextjs compatability with 0.7
- 8b4f52e: refactor: moving schemas in channels to functions
- 1d70184: feat: adding multiple bootstrap files for different transports

## 0.7.7

### Patch Changes

- 6af8a19: fix: always write functions meta data

## 0.7.6

### Patch Changes

- 6166c74: fix: odd missing file

## 0.7.5

### Patch Changes

- 46d4458: feat: we now have typed rpc calls inside of functions!

## 0.7.4

### Patch Changes

- 598588f: fix: generating output schemas from function meta

## 0.7.3

### Patch Changes

- 534fdef: feat: adding rpc (locally for now)

## 0.7.2

### Patch Changes

- bb59874: fix: only try validating schemas if they exist in function runner

## 0.7.1

### Patch Changes

- cd83e0a: fix: invalid logroutes log line

We now use the function first approach internally, which means first all the functions register, and then events call call them.

The main breaking changes for the end user are:

- We now declare functions using `pikkuFunc<In, Out>(async () => {})
- We renamed addRoute to wireHTTPs

We also removed all the different types of functions. Everything is now either an APIFunction of APIFunctionSessionless. The channel (eventHub or any other transport specific service) is now injected in the service itself.

## 0.6.27

### Patch Changes

- 8658745: refactor: changing content service to use streams for performance benefits
- d0968d2: fix: fixing content uploads for s3

## 0.6.26

### Patch Changes

- 412f136: updating local content service

## 0.6.25

### Patch Changes

- b774c7d: fix: coerce top level data from schema now includes date strings

## 0.6.24

### Patch Changes

- 531f4b5: refactor: using userSession.set to set cookies with middleware

## 0.6.23

### Patch Changes

- 1c8c470: fix: await schema validation

## 0.6.22

### Patch Changes

- 60b2265: refactor: supporting request and response objects

## 0.6.21

### Patch Changes

- aab52d4: revert: add http back to all services until we figure out best way to set session from a function

## 0.6.20

### Patch Changes

- 1d43a9a: feat: adding context to allow middleware to set values (not typed)

## 0.6.19

### Patch Changes

- 9fb2b99: refactor: moving schemas to pikku state

## 0.6.18

### Patch Changes

- 6be081b: fix: export addMiddleware correctly

## 0.6.17

### Patch Changes

- ebc04eb: refactor: move all global state into pikku state
- 8a14f3a: refactor: removing user session from channel object
- 2c47386: refactor: improving middleware

## 0.6.16

### Patch Changes

- 3cbdf9e: fix: adding missing crypto import

## 0.6.15

### Patch Changes

- 1c7dfb6: fix: fixing some import issues

## 0.6.14

### Patch Changes

- c1d8381: feat: adding filtering by tags to minimize produced payload
- ee5c874: feat: moving towards using middleware for http and channels

## 0.6.13

### Patch Changes

- eb8a8b4: fix: updating schema and cli build issue due to tsconfig settings

## 0.6.12

### Patch Changes

- e0dd19a: fix: invalid schemas should result in a 422

## 0.6.11

### Patch Changes

- 7859b28: breaking: changing overrides for addRoute to wrap instead due to random conflict override errors
- 269a532: fix: fixing some typing issues

## 0.6.10

### Patch Changes

- 4a4a55d: refactor: renaming EError to PikkuError

## 0.6.9

### Patch Changes

- f3550d8: feat: changing singleton constructor to accept a prtial map of existing services

## 0.6.8

### Patch Changes

- b19aa86: refactor: switching aws to using @aws-sdk/cloudfront-signer

## 0.6.7

### Patch Changes

- 0a92fa7: refactor: pulling schema into seperate package since ajv doesnt work on cloudflare (also keeps bundle size small!)

## 0.6.6

### Patch Changes

- 4357bca: feat: fixing up nextjs apis

## 0.6.5

### Patch Changes

- a40a508: fix: Fixing some generation bugs and other minors

## 0.6.4

### Patch Changes

- f26880f: feat: extracting inspector and adding unique type references

## 0.6.3

### Patch Changes

- 09fc52c: feat: adding cloudflare and lambda websockets
  breaking change: moved subscription from channel to services and renamed to event hub
- adecb52: feat: changes required to get cloudflare functions to work

## 0.6.2

### Patch Changes

- ed45ca9: feat: adding lambda serverless
- adeb392: feat: more channel improvements, and adding bubble option to runners to avoid all the empty try catches

## 0.6.1

### Patch Changes

- dee2e9f: feat: adding a subscription service change handler

Marking a major release to include channels and scheduled tasks

## 0.5.29

### Patch Changes

- 662a6cf: feat: adding scheduled tasks names
- c8578ea: fix: getting websocket auth to work on individual messages
- d2f8edf: feat: adding channelId to channels for serverless compatability

## 0.5.28

### Patch Changes

- a768bad: feat: adding channel permission service
- 886a2fb: refactor: moving singletons (like routes and channels) to global to avoid nodemodule overrides
- 886a2fb: fix: making core routes global to avoid state overrides

## 0.5.27

### Patch Changes

- aa8435c: fix: fixing up channel apis and implementations

## 0.5.26

### Patch Changes

- ab42f18: chore: upgrading to next15 and dropping pages support

## 0.5.25

### Patch Changes

- 0f96787: refactor: dropping cjs support
- 64e4a1e: refactor: seperating core into cleaner sub-packages
- c23524a: refactor: bump to versions to ensure correct package usage

## 0.5.24

### Patch Changes

- bba25cc: chore: updating all packages to reflect major changes
- 9deb482: refactor: finalizing stream api
- ee0c6ea: feat: adding ws server

## 0.5.23

### Patch Changes

- 7fa64a0: feat: making schedule session services optional
- 539937e: refactor: use a map instead for scheduled tasks
- e9a9968: refactor: completing rename of stream to channel

## 0.5.22

### Patch Changes

- 73973ec: fix: data type for methods is optional

## 0.5.21

### Patch Changes

- 179b9c2: fix: fixing stream types

## 0.5.20

### Patch Changes

- 5be6da1: feat: adding streams to uws (and associated refactors)

## 0.5.19

### Patch Changes

- cbcc75b: feat: adding scheduler types to core
- d58c440: refactor: making http requests explicit to support other types
- 11c50d4: feat: adding streams to cli

## 0.5.18

### Patch Changes

- bed9ab4: revert: reverting ajv array transformation
- d4dd093: feat: coerce top level strings to arrays

## 0.5.17

### Patch Changes

- 2f77f5f: feat: coerce array types if needed via ajv validation

## 0.5.16

### Patch Changes

- 4046a85: feat: adding more error types

## 0.5.15

### Patch Changes

- 816eaaa: fix: don't throw an error if auth isnt required for a route

## 0.5.14

### Patch Changes

- 8531c5e: fix: export log routes in index since bundler can't find it

## 0.5.13

### Patch Changes

- 30b46aa: fix: looks like using patch lowercase breaks the node fetch client sometimes

## 0.5.12

### Patch Changes

- ff8a563: feat: only log warning errors for status codes we care about

## 0.5.11

### Patch Changes

- be68efb: fix: allow error handler to use errors other than EError
- 5295380: refactor: changing config object a getConfig function
- f24a653: feat: coerce types in ajv for correct validation / usage later on

## 0.5.10

### Patch Changes

- effbb4c: doc: adding readme to all packages

## 0.5.9

### Patch Changes

- 3541ab7: refactor: rename nextDeclarationFile to nextJSFile
- 725723d: docs: adding typedocs

## 0.5.8

### Patch Changes

- 1876d7a: feat: add error return codes to doc generation
- 8d85f7e: feat: load all schemas on start optionally instead of validating they were loaded

## 0.5.7

### Patch Changes

- df62faf: fix: bumping up routes meta

## 0.5.6

### Patch Changes

- 0883f00: fix: schema generation error

## 0.5.5

### Patch Changes

- 93b80a3: feat: adding a beta openapi standard

## 0.5.4

### Patch Changes

- 6cac8ab: feat: adding a do not edit to cli generated files

## 0.5.3

### Patch Changes

- 8065e48: refactor: large cli refactor for a better dev experience

## 0.5.2

### Patch Changes

- 5e0f033: feat: adding a routes map output file to support frontend sdks in the future

## 0.5.1

### Patch Changes

- 97900d2: fix: exporting plugins from default barrel files
- d939d46: refactor: extracting nextjs and fastify to plugins
- 45e07de: refactor: renaming packages and pikku structure

## 0.4.7

### Patch Changes

- ddaf58f: feat: adding hostname to servers

## 0.4.6

### Patch Changes

- 2a2402b: republish since something went wrong

## 0.4.5

### Patch Changes

- c73afd6: this should have been published..

## 0.4.4

### Patch Changes

- 0650348: fix: export schemas using \*
- 1a708a7: refactor: renaming PikkuCLIConfig back to PikkuConfig
  feat: adding .end() to pikku response for servers that need it
- 642d370: fix: adding schema error logs on fail

## 0.4.3

### Patch Changes

- 94f8a74: fix: finalizing cjs and esm packages

## 0.4.2

### Patch Changes

- 28f62ea: refactor: using cjs and esm builds!
- 14783ee: fix: including all types as dependencies to avoid users needing to install them

## 0.0.18 - 05.09.2022

feat: adding a maximum compute time for better error handling on lambda timeouts

## 0.0.17 - 24.08.2022

fix: use error name instead of constructor for better management of instanceof

## 0.0.10 - 21.07.2022

feat: add a transform session call incase jwt provided belongs to a third-party like aws cognito

## 0.0.9 - 26.06.2022

chore: Upgrading dependencies

## 0.0.6 - 13.04.2022

chore: Upgrading dependencies

## 0.0.5 - 19.02.2022

chore: Upgrading dependencies

## 0.0.4 - 26.09.2021

feat: Adding writeFile, readFile and deleteFile APIs

## 0.0.3 - 02.09.2021

chore: Updating dependencies

## 0.0.2 - 02.08.2021

Fix: deleting files with correct path in local files

## 0.0.1 - 27.07.2021

Fix: Using global space for schemas as it appears to not always return the same file

## 23.07.2021

### Initial Release

A package that contains pikku types
