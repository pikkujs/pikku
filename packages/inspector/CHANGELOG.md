## 0.12.142

### Patch Changes

- bb2c5d0: A host can inject a `messageDeliveryService`. What the app sends with `messaging`, directly or through a route, then goes to it in place of the provider, so a Studio can show the messages of an app that is being built. Sending with what `wireMessaging` returned instead of with the `messaging` service is reported as `PKU959`.

  `messaging.<name>` is now typed and wired in an app that has no graph or time series too: the pass that writes the types did not look for `wireMessaging`.

- Updated dependencies [b43140b]
- Updated dependencies [bb2c5d0]
- Updated dependencies [dcdb8de]
  - @pikku/core@0.12.183

## 0.12.141

### Patch Changes

- cb7c9d7: Allow an addon to define a named primitive backed by its own registration service. The compiler discovers exported values and emits lazy imports. Hosts choose trusted provider namespaces per addon instance using wireAddon registrations.
- Updated dependencies [efefffc]
- Updated dependencies [a4496a7]
- Updated dependencies [553f2ed]
- Updated dependencies [811772b]
- Updated dependencies [97f3cd0]
- Updated dependencies [cb7c9d7]
- Updated dependencies [f578edf]
  - @pikku/core@0.12.182
  - @pikku/harness@0.12.9

## 0.12.140

### Patch Changes

- c801cd6: Generate the types file quickly when a project has very large types. Each name in a type is looked up once instead of at every use.
- 23b118b: A request handed to Better Auth keeps query names with a dot, such as `openid.mode`, and every value of a repeated name; the first arrived as `[object Object]`, the second joined with commas. A webhook source with several methods is recognised, so `incomingWebhookService` is created for it. `pikku-react-email watch` keeps running when the messages folder cannot be watched.
- 216799c: An addon says where it has to run: `"addon": { "extension": "embedded" }` inside an app, sharing its database, or `"sealed"` on its own, never inside an app. Left out, whoever installs it decides. `"extension": true` is now `"embedded"`.

  `pikku all` also writes `sealed/` for every addon that is not embedded: all of its code in one file, and what it does and which servers it needs. A host can then run it without a network and without giving it the key. When that is not possible, `pikku-addon-sealed.gen.json` says why. That file is an ordinary request handler, `POST /rpc/<function>`, so the addon behaves as in an app. `content` keeps files at its host, and `rpc.agent.run` works for agents that name a `defineModel`: the host picks the model and pays.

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
- Updated dependencies [26cf5d0]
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
  - @pikku/harness@0.12.8

## 0.12.139

### Patch Changes

- 8a9c4df: `defineSystem` accepts an optional `title` and `description`, written for people. They are kept in the primitive metadata and on each system of the app's world, so tools can show what a system does without reading its code. `definePrimitive` can take them from its own fields with `map`. An older Pikku cannot read the metadata of an addon whose systems have them.
- Updated dependencies [6f6d2ca]
- Updated dependencies [c081896]
- Updated dependencies [8a9c4df]
  - @pikku/core@0.12.180

## 0.12.138

### Patch Changes

- bc6e2df: Compose addon systems with defineWorldSystems and validate their dependencies at wireWorld. validateWorld checks activation changes against the same graph.
- Updated dependencies [bc6e2df]
  - @pikku/core@0.12.178

## 0.12.137

### Patch Changes

- 9f8db8c: Declare a fixed group of systems with `defineWorld`. The inspector records direct systems and ordered world membership alongside addon primitives. Declaring a world never starts work.
- 97ca624: Declare typed addon primitives with `definePrimitive` from `@pikku/core/primitive`. The shared inspector reads static system bindings from installed addon metadata. `pikku all` records domain declarations and their mapped systems without starting agents or workflows.
- c9b4d01: The generated custom types file imports `JSONValue` when a contract names it and the project does not, so the generated types compile.
- 4c6dc68: `pikku all` now reports an import or type that does not resolve (PKU465) instead of generating `any`, and reports an input or output written as `any` or `unknown` (PKU466).
- 27b14b2: Add `defineTimeSeries` and the injected `timeSeries` service: scoped readings of numbers and text with retry ids, range and aggregate queries, in-memory and Kysely (SQLite, PostgreSQL) providers, and support inside addons. `ColumnType` gains `double`.

  Named graphs now work inside addons too, and a `double` collection column reads as a number.

- 9c95d8c: `pikku all` now fails on what `pikku validate` used to report about a project's structure (PKU467): missing `@pikku/core` or zod, misplaced scaffolds, split package identities and unexported workspace subpaths. It warns about the layout.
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

## 0.12.136

### Patch Changes

- 9f33cfd: An addon is a connection unless its `pikku.config.json` has `"addon": { "extension": true }`. An addon that ships tables, agents, workflows, harnesses or Studio screens without it fails `pikku all` with PKU923, which names what it found. The published addon meta carries the flag as `package.extension`, and `pikku new addon --ui` writes it.
- 382dc58: Rename declarative workflows to `pikkuFlow` and expose node state and branching on `wire.flow`. Change `scaffold.graph` to `scaffold.flow`, then run `pikku update --update` and `pikku all`. The built-in functions now use `@pikku/addon-flow` and the `flow:` namespace. Drain runs that still reference `graph:*` before switching.
- 1106fa4: Expose exported graphs and messaging providers as typed named services. Generate provider imports per deployment and report dynamic registry access with PKU958. Use `dynamicServices: ['messaging']` or `dynamicServices: ['graph']` on functions that intentionally select providers at runtime.

  Remove `MessagingRegistry.add`. Register providers through exported `wireMessaging` declarations. Tests can supply providers for one test with `setTestMessagingProviders(t, providers)` from `@pikku/test`.

- 81b4e3a: Node.js 26 is now the minimum. Node 24 and older are no longer supported. Projects and addons that `pikku` creates depend on `@types/node` 26.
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
  - @pikku/harness@0.12.7

## 0.12.135

### Patch Changes

- ee04401: Declare short, typed storage operations with `pikkuAtomicFunc`. Run `pikku all` to compile their checks and writes to Lua. A host can install the generated functions with `createValkeyAtomicStore` and inject `atomicStore` for one server-side call per operation.
- 252e9ba: Declare agent model aliases with `defineModel` and run `pikku all` for autocomplete and capability checks. A host can supply `agentModelResolver` to select the binding on each run and resume. Packages without declarations keep their current model configuration.
- 281554b: Let validation check each import and re-export before suggesting generated imports, including when a project renames a binding.
- Updated dependencies [ee04401]
- Updated dependencies [252e9ba]
- Updated dependencies [a3be7cb]
- Updated dependencies [8b8ddcc]
- Updated dependencies [2674be2]
  - @pikku/core@0.12.175

## 0.12.134

### Patch Changes

- e8b208d: A `pikkuListFunc` needs a session, as its types already said. It was registered as sessionless, so an exposed list with no `auth`, `scopes` or `permissions` answered callers who were not signed in. Set `auth: false` on the function to make a list public.
- 21909d7: Runtime facts for a Triggers and Chat screen, all additive. `pikku all` now writes `trigger/pikku-trigger-declarations-meta-verbose.gen.json` (`{ disabledTriggers, listenerSources }`, names only; a verbose file that `pikku dist` ships like the others) because the runtime meta leaves out a `disabled` trigger and a `wireTriggerSource` whose function is not a named one; `LocalMetaService.getTriggerDeclarationsMeta()` reads it, and the inspector state now keeps both lists through `serializeInspectorState`. With a `triggerSourceStore`, the trigger runner records each listener's `state`, `startedAt`, `lastFiredAt` and last error, and the messaging runner each registration's `verifiedAt`, `lastMessageAt` and last refusal, through four new optional `TriggerSourceStore` methods (`recordListenerStatus`, `listListenerStatuses`, `recordMessagingStatus`, `listMessagingStatuses`); `lastFiredAt` and `lastMessageAt` are written at most once per 30 seconds, and an app with no store, or a store without the methods, records nothing. `KyselyTriggerSourceStore` keeps them in two new tables (`pikku_listener_status`, `pikku_messaging_status`, schema `runtime-status`: run `pikku db generate`), and keeps working without them until migrated. The admin addon gains `admin:triggerListenerStatus` and `admin:triggerDeclarations` (`admin:triggers:read`) and `admin:messagingStatus` under the new `admin:messaging:read` scope. `admin:triggerSourceList` is unchanged. The messaging runner records a refusal thrown from `verifyWebhook` (a forged Slack POST) as `rejected`, counts a request the adapter let through as verification evidence, debounces refusals, never records a bare GET probe, keeps one write out per source, retries a failed or unanswered one, and gives `flush()` a 2 second deadline; the newest start owns a listener's `state`, so an old process stopping during a rolling restart leaves the new one `running`; the Kysely store only moves its timestamps forward and retries the status-table check instead of switching status off for good. `ADMIN_SCOPE_TREE` in `@pikku/better-auth` now matches `@pikku/addon-admin`'s tree (adds `admin:messaging:read`, `virtualUsers.run` and `virtualUsers.schedule`).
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

## 0.12.133

### Patch Changes

- c24062c: Allow schedules to run under a declared service account. Enable service accounts on the Better Auth machine user plugin, migrate the stage, sync its system roles and provision the reviewed accounts before enabling a bound schedule. Regenerate with a matching CLI and inspector. Existing unbound schedules keep their caller semantics.
- Updated dependencies [e07d1ba]
- Updated dependencies [c24062c]
  - @pikku/harness@0.12.6
  - @pikku/core@0.12.173

## 0.12.132

### Patch Changes

- a87007f: `pikku validate` fails on `setTimeout`, `setInterval` and `node:timers` / `timers/promises` imports in app source (PKU731, error by default; `lint.timers` can be `warn` or `off`), because a serverless function stops after the event that woke it; a timer inside a function declared `deploy: 'server'` is not reported. `pikku deploy plan` and `apply` warn when a project deploying to a serverless target without a long-running trigger worker wires a `wireTriggerSource` that has consumers, since the source never starts. The deploy docs and the trigger, deploy and build skills now say which wiring serverless targets can run.

## 0.12.131

### Patch Changes

- 573a1e3: Preserve the orchestrator queue settings when writing a workflow graph back to TypeScript. Rebuilding the CLI with cached output now puts the cloud addon's declarations where its generated imports expect them.
- f3e1500: Refresh third-party dependencies across the workspace. The Vite plugins now accept Vite 8, the browser service accepts Puppeteer Core 26.2.0, and React Email accepts Paraglide 3, Magic String 1 and Oxc Parser 0.163 alongside the existing peer versions.
- ca1c168: Stop rejecting or dropping valid function contracts in the schema generator. A function returning a ternary of two object literals with different keys (`cond ? { ok: true, n } : { ok: false, reason }`) no longer fails with a false PKU492: TypeScript types the missing key of each branch as `key?: undefined`, which is a property that must be absent, not a type the generator lost. A top-level output or input of `Named[]` is no longer silently left without a schema when the type is called `Name`, `In`, `Out` or `Key` (the custom-types file skipped any type naming one of those inside brackets, to hide undeclared generics; a declared type of that name now counts). An enum member (`Color.Red`) or `keyof User` used as a member type now imports its enum or type into the schema program instead of failing with PKU456. A mapped type with `as` key remapping (``[K in keyof T as `get${Capitalize<K & string>}`]: T[K]``) now expands, because `"id" & string` is the literal `"id"` rather than `string`. Only @pikku/inspector's custom-types fix applies to the TypeScript inspector; the rest is in the Go and Rust inspectors.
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
  - @pikku/harness@0.12.5

## 0.12.130

### Patch Changes

- 5c88547: A `pikkuWorkflowFunc` or `pikkuScenario` body can destructure its input (`const { orderId, customer: { id } } = data`, or the same pattern in the input parameter) and an awaited step result (`const { total } = await workflow.do(...)`). A destructured name compiles as the path it names (`data.orderId`, the step result's `total`), and a null or undefined object throws the `TypeError` at the statement, as the body does. Defaults, rest elements, array patterns, `let`/`var`, computed keys, binding `workflow`/`scenario`, destructuring any other value and destructuring inside a parallel body are refused with PKU641.

  `workflow.runId` and `workflow.name` (`scenario.runId`/`scenario.name` in a scenario) can be read in a DSL body; they compile to `["wire","runId"]` and `["wire","name"]`, which every run's wire now exposes without a wire extension, and graph-to-dsl prints them back.

- 3129e14: DSL workflows: a step result bound to a `let` is written to workflow state by an explicit `outputState` on the node, declarations are keyed per scope, and the graph-to-DSL generator prints both
- d53e6cd: DSL workflows: every variable declaration has its own identifier key, a catch binds an Error so String(e) matches the body, and graph-to-DSL prints scoped variables and unset lets
- 853926a: `definePlugin` takes `gateways`, keyed by a `wireGateway`'s `platform`, so a package declares how Studio sets up a chat-app gateway (`keys`, `address`, `check` and `link` steps, whose `title` and `text` are message keys) without any runtime code. A main app now gets the typed `definePlugin` at `#pikku/screens`, as an addon gets `#pikku/addon/screens`. New checks: a `wireGateway` whose platform has no `gateways` entry is a warning, and a failure under `--strict-meta` (PKU372); a second `definePlugin` in one package, which used to replace the first, is a build error naming both files (PKU371). A `keys` step's `secret` in the app's own `definePlugin` must be a declared secret (PKU373, typed in `#pikku/screens`), and `setup: []` is refused (PKU345).
- 539ad26: `graphToDslWorkflow` and `graphToWorkflowCode` write a compiled DSL workflow or scenario graph back as the `pikkuWorkflowFunc` or `pikkuScenario` source that compiles to it, and refuse (`GraphNotStructuredError`, `GraphToDslError`) a graph the compiler could not have produced or a node with no DSL construct. `printWorkflowExpression` prints an expression tree as TypeScript. `SerializedWorkflowGraph` gains the `expose` and `auth` it already carried.
- 88937cb: Translated meta. The text in code stays the base language; `i18n/<locale>.json` (kind → id → property, `{name}` placeholders) overrides it per key. `pikku all` checks each catalog against the generated meta (PKU379 override of nothing, PKU380 placeholder mismatch, PKU382 invalid catalog, PKU381 stale translation, PKU383 add-on not publishing `i18n/`) and writes it to `.pikku/i18n/<locale>.json`. The meta service's text getters take an optional `{ locale }` and overlay it, falling back `de-AT` → `de` → code; with no locale they return exactly what they did before. An app overrides an add-on's text under `addon.<namespace>`. The helpers live under the unpinned `@pikku/core/internal/i18n`; the public change is the optional `{ locale }` on the meta service getters.
- 33728e3: `pikkuWorkflowComplexFunc` is removed. A workflow is a `pikkuWorkflowFunc` (compiled to a graph), a `pikkuWorkflowGraph` or a `pikkuScenario`, and the runtime runs only the compiled graph: a workflow whose meta has no graph fails when it starts, naming the workflow, instead of running its TypeScript body. A call to `pikkuWorkflowComplexFunc` fails `pikku all` with `PKU643`, which used to say complex workflows were not allowed, and `allow.complexWorkflows` is refused in `pikku.config.json`. Also removed: the inline form `workflow.do(name, async () => …)` (move the closure into a pikku function and call it by name), `InlineStepMeta`, the `'inline'` graph flow, the `'complex'` workflow source and the `dsl` field of workflow meta. A harness run is now a compiled workflow: declare it with `pikkuHarnessWorkflowFunc({ harness })`, which compiles to a graph of one `wireCall` to `runHarness`, and host it with `harnessRunExtension(setup)` from `@pikku/harness/engine`, which gives a harness workflow's wire `runHarness` and records each closure as an inline step. See `docs/MIGRATION.md`.

  A workflow's function can no longer be called by name (`rpc.invoke`, RPC, HTTP, a queue): it is started, and a call as a function fails with a `BadRequestError`. A run whose workflow no longer exists is marked `failed` (`WORKFLOW_NOT_FOUND`) instead of staying `running`. `PikkuWorkflowService.addRunExtension` adds a run extension, and a service now holds several (scenarios and harness runs together); `setRunExtension` is deprecated and adds rather than replaces.

- 417266e: feat: word a trigger on its wireTrigger and declare webhook source setup in definePlugin

  `wireTrigger` takes an optional `title` next to its `description`, both plain English and recorded in the trigger meta. `definePlugin` takes `triggerSources` (keyed by a webhook source's name: the gateway setup steps without `link`, plus a new `manual` step for what only a person can do at the provider's console; a `keys` step names the source's credential). It is typed at `#pikku/screens`, read statically by both inspectors and carried into the screens meta and the host's `installedAddons`. A webhook source's `events` now record each event's schema (`eventSchemas`) in the generated meta.

  New checks: a `wireTrigger` no source fires (PKU374), a source with no trigger (PKU375, a warning only), a wired trigger with no `description` (PKU376), a webhook source with no `triggerSources` entry (PKU377) and a `keys` step naming a secret that is neither a `defineSecret` nor the source's credential (PKU378); all but PKU375 fail under `--strict-meta`.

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
  - @pikku/harness@0.12.4

## 0.12.129

### Patch Changes

- ee7825a: A `pikkuWorkflowGraph` the compiler cannot convert now fails the build with PKU646 instead of being compiled with the unreadable part left out. It refuses a node entry or key that cannot be read, a non-literal function name, a `config` entry for a node that is not in `nodes`, a config that is not an object literal, an unknown option (including the removed `onError`, which names `recover`), and an option value it cannot represent (`compensate` other than `false`, a non-literal `retries`, `retryDelay`, `mode` or `notes`, or a `next`, `recover`, `forEach` or `input` it cannot read). Go and Rust emit the same message.

  It also refuses a `next` or `recover` target that is not a node of the graph, a `template(...)` placeholder with no matching argument, an unknown top-level key, and a graph `name` that is not a string literal.

- Updated dependencies [7dcc517]
- Updated dependencies [63a6031]
- Updated dependencies [8a61b14]
  - @pikku/core@0.12.169

## 0.12.128

### Patch Changes

- 07f6c52: An addon's readable secrets are now exactly the ones it defines with `defineSecret`. Before, any secret read the inspector found by scanning the addon's source (`getSecret('X')`) was allowed too, so an undefined read authorized itself. Such a read is now denied at runtime, unless the app wired the addon with `globalSecrets`; define the secret in the addon, or lend it from the app with `secretGrants` on `wireAddon`.
- ea76001: Audited functions now get their wire services:

  - On a channel, an audited route or lifecycle function builds its own wire services for the call, instead of reusing the ones built once for the connection, so its database writes are recorded. Other routes keep the connection's.
  - A service the factory was handed, such as a singleton, is no longer closed after the call.
  - `audit` set through a spread is now detected.

  Run `pikku all` again to update the generated metadata.

- 1bd1a93: `pikku all` now reports PKU726, an error, when an app's `pikkuServices` builds a service behind a `CoreSingletonServices` key (`content`, `queueService`, `cache`, `workflowService`, …). That backend comes from the host's platform services module (`pikkuPlatformServices`). The factory may hand on the host's (`content: existingServices.content`), wrap the host's own service for the key (`new TypedCacheService(existingServices.cache)`), or add services of its own.

  - A fallback is flagged too: `existingServices?.queueService ?? new InMemoryQueueService()` is the app choosing a backend when the host did not.
  - `logger`, `variables`, `secrets` and `schema` are covered too: every runtime now passes them (the generated `pikkuServices` builds defaults). `config` must be the factory's own `config` parameter. Only `jwt` is exempt: its signing keys are the app's.
  - Addon factories (`pikkuAddonServices`) are not checked.

  The `pikku-service-backends` and `pikku-services` skills now show content, queue, workflow and lease backends in a platform services module.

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

- 87d34ce: A function's Zod `output` is now typed from the schema's output side. A field with `.default()` or `.prefault()` is required there, as it is in `z.output`, where before it was printed optional (the input side). A workflow step that returns the result of `workflow.do(...)` now matches the function's own output type. Inputs are unchanged.
- Updated dependencies [5e7a281]
- Updated dependencies [ea76001]
- Updated dependencies [225d384]
- Updated dependencies [866800f]
- Updated dependencies [0b7fd41]
- Updated dependencies [984aa01]
- Updated dependencies [e1951a8]
- Updated dependencies [c341865]
- Updated dependencies [88b3e8a]
- Updated dependencies [a7502da]
- Updated dependencies [5ae7449]
- Updated dependencies [c96c2b8]
- Updated dependencies [658e05a]
- Updated dependencies [ad851d6]
- Updated dependencies [fe24f3c]
- Updated dependencies [01bc054]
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
  - @pikku/harness@0.12.3

## 0.12.127

### Patch Changes

- c85dd4f: Functions with `audit: true` now always run `createWireServices`. A function that read only singleton services was marked `singletonServicesOnly`, so a factory that wraps `kysely` for auditing was skipped and its database writes were not recorded. Run `pikku all` again to update the generated metadata.
- 8dc3d59: The native-inspector wrapper now lives here, under `@pikku/inspector/native`: `inspect`, `InspectorSession`, the source helpers, the wire protocol (with its JSON Schemas at `@pikku/inspector/protocol/*.json`) and the Zod converter script. It never picks an engine: the caller hands it a binary with `setInspectorBinary(path)`, and `locateBinary` is the lookup (environment variable, `prebuilt/`, `bin/`, beside the executable) an engine package uses to say where its binary is. Getting the types no longer needs `@pikku/inspector-go`.
- 55134eb: PKU463 (a function contract names a schema that was never generated) is now a critical diagnostic, so `pikku all` exits nonzero instead of printing an error and finishing. Calling such a function throws `MissingSchemaError` at runtime, so the build is where it has to stop.
- 29ebd71: `runValidate` from `@pikku/cli/validate` works when called from your own code again. It failed with `InspectorBinaryNotFoundError`, because only `pikku` commands chose an inspector engine. It now chooses one when none is set, from `PIKKU_INSPECTOR` or the default.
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
- Updated dependencies [ca4cffb]
- Updated dependencies [9455d14]
- Updated dependencies [e998bc6]
- Updated dependencies [5e8129e]
- Updated dependencies [a1667b5]
- Updated dependencies [82b3c3e]
- Updated dependencies [31f0f30]
- Updated dependencies [258146e]
- Updated dependencies [fd86157]
  - @pikku/core@0.12.167
  - @pikku/harness@0.12.2

## 0.12.126

### Patch Changes

- d285dfc: The experimental harness declarations moved from `@pikku/core/harness` to a new
  package, `@pikku/harness` (AGPL-3.0-only). Change the import to
  `@pikku/harness` and install it as a dev dependency. `@pikku/core` no longer
  exports `./harness`, and its function meta type no longer declares `harness`,
  `failOn` or `writes`: read them through `HarnessFunctionMeta`.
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
  - @pikku/harness@0.12.1

## 0.12.125

### Patch Changes

- 34929df: Experimental harness declarations: `pikkuHarness`, `pikkuHarnessGate` and `pikkuHarnessGateAgent` in `@pikku/core/harness`. Both inspector engines read them; `pikku all` writes `.pikku/harness/pikku-harness-meta.gen.json` and the `HarnessGateName` union, and refuses a harness that lists an undeclared gate (PKU157). Gates carry `harness: true`, `failOn` and `writes` in their function meta and are left out of the app's registrations, schema register and every deployment unit. Nothing runs a harness yet.
- aaad408: Contributors are removed, with `@pikku/core/contributors`, `wireAddon({ contributors })`, the contributors command and config keys, and a deploy provider's `contributorSupport`. Services are ordinary code in three layers: a host's platform services (`createPlatformServices`, named by a deploy provider's `platformServicesModule(ctx)` or by `--platform-services`), `pikkuServices` and `pikkuWireServices`. Only the platform layer receives the raw environment. A `kysely` the platform module returns gets the app's column coercion map. See docs/MIGRATION.md.
- Updated dependencies [6f7b3a1]
- Updated dependencies [34929df]
- Updated dependencies [d340ea3]
- Updated dependencies [32d3ae5]
- Updated dependencies [fdca6f2]
- Updated dependencies [aaad408]
  - @pikku/core@0.12.163

## 0.12.124

### Patch Changes

- a6a1b07: `srcDirectories` is no longer read (the loader accepts and ignores it). A project's packages are found by role markers instead of keys in the root config: the root `pikku.config.json` holds every setting, and a workspace package's own `pikku.config.json` is only a marker. `"main": true` marks the one package that owns the wirings and services (inspected in place by the root); an `"addon"` section with a `"namespace"` marks each addon. The root finds them in its package.json `workspaces`, never in `node_modules`, `.pikku`, `dist` or a nested fixture. Zero or one `main` is allowed (a project with none is its own main); two is an error naming both, and so is a workspace package config with neither marker or with both. `base` and `addons` in the root config are refused with a message pointing at the markers. Root `pikku all` runs each addon in dependency order, then the main package, then assembles the backend SDKs. The main package's config holds only `"main": true` (any other key is refused, pointing at the root), and its pass reads the root's config, so its environments, scenarios, scaffold and db come from the root while it inspects only its own directory into its own `.pikku`; an addon's pass reads its own config; a backend filter can select an addon with `names: ["<namespace>:*"]`. The inspectors take a `baseDir` and PKU368 reports an addon service the project's `SingletonServices` does not provide (a wire service does not count), for every function of the addon. A `wireAddon` is matched to an addon by package: exactly one call may point at each addon, under its `namespace`; a different name or a second call is an error, an addon nothing wires is a warning. The scaffold and `pikku new` files are written in the main package. `pikku validate` checks the root, not the main package, as the project. See docs/MIGRATION.md.
- Updated dependencies [140d08a]
- Updated dependencies [a6a1b07]
  - @pikku/core@0.12.162

## 0.12.123

### Patch Changes

- 6da4140: `srcDirectories` is no longer read (the loader accepts and ignores it) and two keys replace it: `base`, the one package that owns the wirings and services (inspected in place by the root), and `addons`, the addon directories each with a required `namespace`. Root `pikku all` runs the addons in dependency order, then the base, and assembles the backend SDKs; a backend filter can select an addon with `names: ["<namespace>:*"]`. The inspectors take a `baseDir` and PKU368 reports an addon service the project's `SingletonServices` does not provide (a wire service does not count), for every function of the addon. A `wireAddon` is matched to an addon by package: exactly one call may point at each addon, under its `namespace`; a different name or a second call is an error, an addon nothing wires is a warning. The base lives inside `rootDir`, and the scaffold and `pikku new` files are written in it. `pikku new addon` writes a `namespace`. See docs/MIGRATION.md.
- fa51478: A list function's generated input schema now comes from the real `ListInput<F, S>`. `filter` is the recursive `Filter<F>` through `$ref`, `sort.column` is an enum of the declared sort columns, and the fields of F are no longer merged into the top level. `pikku-inspect` also reports `PKU492` (error) when a generated input or output schema contains an `unknown` that the source did not declare, or any `never`. `LeafFilter` no longer admits `undefined` for optional fields.
- Updated dependencies [6da4140]
- Updated dependencies [cbfc133]
- Updated dependencies [5bee160]
- Updated dependencies [fa51478]
- Updated dependencies [21eb299]
- Updated dependencies [57ddb6d]
- Updated dependencies [2d788a3]
  - @pikku/core@0.12.161

## 0.12.122

### Patch Changes

- b2fe534: Add `wireContributors({ package, contributors })` to opt a package's deploy contributors in without declaring an addon, put the deploy provider on the contributor platform, and add a `nats` contributor in `@pikku/queue-nats` that replaces the in-memory queue and scheduler in standalone deploys only. It attaches to the stage's own JetStream stream (`pikku_<project>_<stage>`) as a restricted user and needs `NATS_URL`, `NATS_USER`, `NATS_PASSWORD`, `PIKKU_PROJECT` and `PIKKU_STAGE`; it refuses to start without them.
- f6753b2: A Pikku `wire*` call (`wireHTTP`, `wireChannel`, `wireContributors`, `wireAddon`, `wireRemoteAddon` and the rest) inside a function is now a critical diagnostic, PKU367. Calls at the top level of a file are unchanged. Move the call out of the function; a wiring that depends on a name only a function knows has to be declared once per name instead.
- Updated dependencies [b2fe534]
- Updated dependencies
  - @pikku/core@0.12.160

## 0.12.121

### Patch Changes

- 058b973: `defineKeyPair` declares an asymmetric key pair by name (algorithm, purpose, rotation period, verify grace, scope) from `@pikku/core/keypair`, `#pikku/keypairs` in an app. Both inspector engines record it in `state.keyPairs`; the CLI validates it (allow-list ed25519, x25519, rs256; verify grace of at least one hour and at least the signed lifetime plus cache and skew; rotation at least twice the grace) and writes `pikku-keypairs-meta.gen.json` and a `KeyPairsMap`, so `keys.sign` takes only signing names and `keys.open` only sealing names. `signedFormat: 'domain' | 'jws'` (signing keys only, default `'domain'`, recorded explicitly in meta) is validated and refused on sealing keys; enforcement belongs to the key service. Declarations hold no key material. `SecretService` gains an optional `durable` flag that the typed and scoped wrappers forward. `defineSecret` now accepts `rotationPeriod: 'never'` in both inspectors and its `generate: { size }` option reaches the state, which both inspectors previously dropped.
- 9a54796: The event hub is publish-only and owned by the runtime. `services.eventHub` publishes; `pikkuSubscribeFunc` returns the topic a client may follow; the runtime attaches sockets and streams to the hub it created. See docs/MIGRATION.md. Open SSE streams get a heartbeat, open subscriptions are re-checked by a sweeper, and `PgEventHubRelay` replaces `PgEventHubService`.
- 9796787: OTLP and analytics sink registries. Core creates `otlpSinks` and `analyticsSinks` before `createSingletonServices` in `pikku dev`, `pikku serve` and standalone builds; an app registers sinks in plain code with `add(sink, map)`. The tracer is always real (the endpoint only controls the HTTP sink) and spans are skipped while no sink is registered. Removed: the `analyticsService` registration, `AnalyticsSink` with `accepts`, and the exporter-typed tracer, logger and metrics constructors. See docs/MIGRATION.md.
- 278f2d5: Licence change: `@pikku/cli`, `@pikku/inspector` and `@pikku/inspector-go` move from the Business Source License 1.1 to AGPL-3.0-only (the Rust inspector, not published, too). Every other package stays MIT. Versions published before this release keep the BUSL-1.1 terms they shipped with. Code the CLI generates into your project is not meant to be covered by the AGPL (draft wording pending legal review, see LICENSE). Other licensing is available: see LICENSE-COMMERCIAL.md. Details in docs/MIGRATION.md.
- Updated dependencies [7d93a3d]
- Updated dependencies [ab60937]
- Updated dependencies [04a22b1]
- Updated dependencies [353bc05]
- Updated dependencies [17d754e]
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

## 0.12.120

### Patch Changes

- b829a15: `definePlugin` takes optional `widgets`, `things` and `arrangedScreens`: an addon's own widgets, cards it can open beside a screen, and screens Studio lays out from widgets fed by a `source` function. A `source` or action `run` names a function of the addon or a project RPC (`'console:listAgents'`). Sources return data only (`variant`, `values`); the words are message keys declared per variant in `copy`. Actions take `label`, `confirm` and `destructive` (which requires `confirm`); arranged screens take `redirect` and `poll`. `pikku all` writes `#pikku/addon/screens` for an addon: `definePlugin` typed against its functions and `messages/en.json` keys, so a wrong `source`, `from`, variant or key fails tsc; core widgets are typed through `WidgetRegistry`, an empty interface Studio fills by augmentation. The inspectors read the new fields statically (PKU345, PKU357, PKU358 cover them), the screens meta and the host's installed addons carry them, and `ui: true` accepts an addon declaring only these. Copy entries nest (numeric names place list items), a value naming a variant is worded by its `$`, and a head's or slot's `figures` are worded by `{ label, note?, value? }`; an action's `run` may be `go:/<path>`. The inspectors follow same-file top-level `const`s and their spreads (not calls or imports), and PKU358 checks nested, `$` and figure keys. The host's `installedAddons` carries widgets, things, arranged screens and their actions as records keyed by id. Nothing existing changes; see docs/MIGRATION.md.
- Updated dependencies [5181138]
- Updated dependencies [5181138]
- Updated dependencies [71ba80d]
- Updated dependencies [8d0c2d4]
- Updated dependencies [b8f3da8]
- Updated dependencies [b829a15]
- Updated dependencies [166e343]
- Updated dependencies [8006227]
- Updated dependencies [5ea64ad]
- Updated dependencies [fa3cad1]
  - @pikku/core@0.12.157

## 0.12.119

### Patch Changes

- 9471201: `pikku db migrate` warns (PKU486 pii, PKU487 secret) about a column named like personal data or a credential that has no `security` annotation. Unannotated columns were already `private` and still are; any explicit `security` ends the warning. See docs/MIGRATION.md.
- Updated dependencies [bcdb663]
- Updated dependencies [7ff1d77]
- Updated dependencies [70e4eee]
- Updated dependencies [9bdfec9]
  - @pikku/core@0.12.155

## 0.12.118

### Patch Changes

- 502ad55: A `pikkuPermission` that never uses its `data` argument is now reported as PKU586, because it should have been a `pikkuAuth`. It is a warning, and a critical under `pikku all --strict-meta` and `pikku validate --strict --codegen`, which now runs codegen with `--strict-meta`. The inspector reads these cases, and anything that cannot be determined is left alone. `pikku doc PKU586` explains it. `pikku new permission` now scaffolds a `pikkuAuth`. See docs/MIGRATION.md.
- 54173f6: `pikkuPermission` now refuses a call with no session without running the check, like `pikkuAuth`, so `session` is always defined inside a check. `skipWithoutSession: true` on either makes the check pass with no session instead, and the function decides what that caller may see. A check without it on a sessionless function, directly or as a global permission, is now the error PKU587. `pikku doc PKU587` explains it. See docs/MIGRATION.md.
- 81ff938: Add `pikku graph <functionId>`, which joins the generated meta for one function: the routes, channels, schedulers, queues, triggers, MCP and CLI wirings, workflow steps, agent tools and functions that call it, what it invokes or starts, and the permissions and middleware that gate it. Add `--json` for the full record. The output has no `unresolved` section: the build refuses what would hide an edge, and the command prints nothing but the graph on stdout (no banner). An unknown id lists near matches.

  The inspectors (Go and Rust) now fail the build on four code gaps, all critical with no opt-out. `PKU941`: `rpc.invoke`, `rpc.mesh` and `rpc.startWorkflow` with a computed name (it was a warning; a `const` string literal is accepted). `PKU942`: handing the wire itself (`wire`, `rpc`, `http`, `channel`, `queue` and the other capability members, matched by symbol) to a function declared outside the handler, as an argument to a call or `new`. Closures that only call the wire, functions declared inside the handler, data read from a wire, and callees declared in a `@pikku/*` package are allowed. `PKU943`: a computed rpc name in `workflow.do` or `workflow.expectEventually`. `PKU944`: an `invokes` or `startsWorkflows` name that is not a function, workflow or wired addon function. See `docs/MIGRATION.md`.

- 1be4b68: A workflow or agent with `auth` unset now requires a session, like any function, and only an explicit `auth: false` is anonymous. The generated routes take an optional session and leave the decision to the declaration: they reach only `expose: true` names, through `rpc.exposedAgent` and `rpc.exposedWorkflow`, which hold the `expose` gate the way `rpc.exposed` does, so generated code holds no access logic, and a start records who started the run; the workflow judges its own auth, scopes, permissions and input when it runs, so a refused start leaves a failed run. Status, streams and approve look the workflow up by name, confirm the run belongs to it and check its owner. A run with an owner is only for that owner. A run stores only its owner's user id and loads the session from `sessionStore` every time it executes, running the full checks each time, so a permission revoked mid-run stops it; a run with an owner and no `sessionStore` stops with an error. Schedules and triggers with no user need `auth: false`; see `docs/MIGRATION.md`.
- Updated dependencies [be90d6c]
- Updated dependencies [2e4e7ab]
- Updated dependencies [54173f6]
- Updated dependencies [1be4b68]
  - @pikku/core@0.12.154

## 0.12.117

### Patch Changes

- e5a83ec: A `workflow.approval` whose outcome is bound to a variable now appears in the workflow graph and `plannedSteps`, so branching on the decision works and PKU644 no longer fires on a gated workflow. Both inspector engines only read the gate as a bare `await workflow.approval(...)` or an assignment, never as `const decision = await workflow.approval(...)`. Destructuring the outcome now fails with PKU641 instead of losing the gate, and a gate assigned to a variable declared with a literal stays a gate. See docs/MIGRATION.md.
- daca7c7: `pikku doc ContentService` now prints the service's methods, its real name on `services` (`content`), and the whole upload, save, read and agent attachment loop from `templates/online-shop`. Every interface read straight off a package had been printing no keys at all, which `collectSurface`'s new `ownMembers` option fixes for `email`, `eventhub`, `webhook` and the rest too.

  `pikku dev` and `pikku serve` now honour the `content` block in `pikku.config.json`. It was never read, so `sizeLimit: '10mb'` in the starter and the online shop did nothing and uploads over 1mb were refused. A key set in `createConfig` still wins.

  The content docs no longer claim bucket policies that nothing enforces. The `file-upload` example now passes `visibility` on the read, which closes a hole where a caller could claim `public` to skip the owner check and receive a signed URL to another user's private file.

- 2121973: `pikku doc` now answers more from one call. `TypedWorkflow.do` and the `func`, `input`, `output` and `permissions` keys of function factories are listed, because the surface keeps documented keys of generated files. `WorkflowApprovalOptions`, `ApprovalOutcome`, `WorkflowStepOptions`, `ListInput`, `ListOutput`, `Filter` and `defineVirtualUsers` are reachable from their barrels. New doors cover `@pikku/react` and core exports with no barrel: `PikkuWire`, `telemetryOuter`/`telemetryInner`, `definePlugin`, outgoing webhooks, `EmailService` and `EventHubService`. Corrected the `wireAddon` `tags` doc, which is added to function tags at runtime, and the online-shop `limit` cap.
- 54def56: Add `pikku check`, which answers whether the project builds and type-checks without doing the work again. `pikku watch` and `pikku dev` now type-check the backend and every frontend with the project's own `tsc`, one process per project in parallel, killing any a newer edit supersedes, and publish the result to `.pikku/status.json`. `pikku check` reads that, waits only if the watcher is working on the latest files, never reports a result older than the newest edit, and fails naming the stage if the watcher is stuck (`--timeout`, default 120 seconds). Each frontend's `paraglide` or `i18n:compile` script runs before the type check when its messages change. With no watcher running it does one full `pikku all`, message compile and `tsc`. `--json` is available. `CodedDiagnostic` gains optional `file`, `line` and `column`. When codegen fails, `pikku check` now lists the run's real errors, causes first and without stack frames. `pikku all` recovers on its own from a generated variables or secrets file that imports something the project removed, and a second `pikku all` on the same output directory waits instead of corrupting it. Both also generate a TanStack Router route tree before the type check, so `pikku check` no longer depends on a running Vite.

  An idle watcher now catches up on files written behind a run even when no file event arrives, and `pikku check` wakes it instead of timing out.

  `pikku watch` and `pikku dev` pass `--security` on to codegen and record it, and `pikku check --security` ignores a watcher that skipped the lint. `--config` now selects the frontends too, one `--timeout` bounds a whole check including its fallback full run, and `tsc` failing only in files outside the project is reported rather than passing. A run interrupted before its message or route stage keeps that stage requested, a stage that throws becomes a failed result, and editing `tsr.config.json` moves the watched route paths.

- Updated dependencies [daca7c7]
- Updated dependencies [0e75982]
- Updated dependencies [2a90c35]
- Updated dependencies [2121973]
- Updated dependencies [942c8ba]
- Updated dependencies [fa8c796]
  - @pikku/core@0.12.153

## 0.12.116

### Patch Changes

- a679e5d: `pikku verify` is merged into `pikku validate`, which now runs the type-check and correctness checks, skips codegen unless `--codegen` is passed, and exits non-zero on any error. The `pikku verify` command is gone; `runVerify`, `VerifyService` and the recorded results stay. See MIGRATION.md.
- Updated dependencies [a679e5d]
- Updated dependencies [307fb8d]
  - @pikku/core@0.12.152

## 0.12.115

### Patch Changes

- c254266: The TypeScript inspector engine is retired: `pikku-inspect` (the Go binary built on typescript-go) is the only inspector. No Pikku package depends on TypeScript 6 any more.

  - `@pikku/cli`: the `--inspector` flag, the `PIKKU_INSPECTOR` variable, the `inspector` key in `pikku.config.json`, `pikku inspector parity` and `pikku experiment native-comparison` are removed. A CLI with no `pikku-inspect` binary for its platform fails at inspection and names `PIKKU_INSPECTOR_GO_BIN`; it no longer falls back.
  - `@pikku/inspector` keeps only its types, `ErrorCode`, serializers and data helpers, and drops its `typescript`, `ts-json-schema-generator`, `zod`, `tsx`, `path-to-regexp` and `openapi-types` dependencies. `inspect`, `analyzeProgram`, `finalizeInspectorState`, `collectSurface`, `readModuleSpecifiers`, `readJsxLiteralText`, `readTsconfigOutDir`, `findWireRemoteAddonSpecs` and the `./lite`, `./finalize` and `./schema-generator` entry points are gone; `InspectorState` has no `typesLookup` or `program`, and `InspectorOptions` has no `oldProgram` or `sourceFile`. `./surface` exports the surface types only.
  - `@pikku/inspector-go` gains the helpers that replace the compiler API (`readSyntaxErrors`, `scanMessageUsage`, `readJsxProps`, `writeJsxProp`, `writeJsxStyle`, `findPikkuCall`, `readImports`, `findWireRemoteAddonSpecs`, the `scan*` source checks), an `InspectorSession` for the type-checking `serve` process, and the Zod helpers the Node schema fallback uses. `output.schema.json` lists `stats.filesReused`.
  - `@pikku/code-edit` and `@pikku/n8n-import` no longer depend on `typescript`. `TypeScriptService.diagnostics()` is now async and the service has a `dispose()` method; the console's `get-file-diagnostics` awaits it.

## 0.12.114

### Patch Changes

- 5d48c4a: A screen can also set `defaultChat: false` to hide Studio's general Chat tab beside its agent tab (with no `agent`, the screen has no chat). It defaults to `true`, must be a boolean literal (PKU345 otherwise), and is recorded only when declared.

  The agent and its skills ship in the addon's package: `pikku new addon <name> --ui` now puts `agents` and `skills` in `package.json` `files`, and writes the `studio` block Studio links an addon by, `"studio": { "addon": "<name>", "ui": "./src", "messages": "./messages/{locale}.json" }`. `pikku all` fails with PKU366 when a `files` list leaves out `agents/` while a screen names a valid agent the addon ships (one that is already PKU365 gets that error alone), or leaves out `skills/` while the addon has a `skills/<name>/SKILL.md`. A package with no `files` field is not checked.

- 63e12c4: `wireRemoteAddon` no longer accepts `uses`. A remote server never calls another addon, so the field had no consumer; screens and contributors for a remote name come from `local`.
- bec7301: `wireRemoteAddon` accepts `uses` (same meaning as `wireAddon`'s, so a remote addon may reach the addons it maps) and `local: { package, ui?, contributors? }`, naming an installed package whose screens and contributors are mounted under the same name as the remote contract. `pikku all` reads them from the local package, and the screens command imports from it.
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

## 0.12.113

### Patch Changes

- 3d06dfa: An addon's Studio screen can name an `agent` in `definePlugin`: the agent that answers in Studio's chat panel, in a second tab beside the general chat, while that screen is open. It resolves to `agents/<name>.md` in the addon package, which holds the agent's instructions and names the skills it follows (plain `skills/<name>/SKILL.md` folders, found by convention). `agent: 'studio:<name>'` instead picks an agent Studio ships; `pikku all` only checks the format, looks up no file and records no title or description. The file starts with frontmatter whose `title` and `description` are message keys in the addon's `messages/en.json`. `pikku all` reads `agent` as a string literal and records it, with `agentTitle` and `agentDescription`, on the screen in the generated addon metadata. It fails with PKU365 when the value is neither a name `/^[a-z][a-z0-9-]*$/` nor `studio:<name>`, or a name, the file is missing or empty, or the frontmatter lacks a `title` or `description`; a key missing from `messages/en.json` is PKU358, as for screen titles.
- Updated dependencies [3d06dfa]
  - @pikku/core@0.12.150

## 0.12.112

### Patch Changes

- edd7abf: Platform-service contributors are plain objects an addon registers with `defineContributors` (new `@pikku/core/contributors`) and a project opts in to by name with `wireAddon({ contributors })`. `dev.contributors`, `deploy.contributors`, addon `pikku.contributors`, the string-emitting `PlatformServiceContributor` API and its helpers, the adapter `contributors` option and the `devPlatformServicesFile` config output are removed, and a leftover one is a hard error: the CLI refuses the config keys by name and the inspector reports an addon `package.json` with `pikku.contributors` as PKU364 (see `docs/MIGRATION.md`). Contributors can declare `onServerStart` / `onServerStop`, run around the app's server lifecycle in `pikku dev`, `pikku serve`, the generic server entry, standalone and the Cloudflare container entry (which now runs the app's own `serverLifecycle`); on a Worker `onServerStart` is a build error. `ProviderAdapter.contributorSupport` gains a required `runsServerLifecycle`. `@pikku/core` is a new peer dependency of the deploy packages and `@pikku/kysely` of `@pikku/deploy-cloudflare`. The names in `wireAddon({ contributors })` are typed from the addon's published contributors meta, so a name the addon does not register fails `tsc` and completes in the editor. A project gets a generated `#pikku/contributor` (`defineContributors` and `Contributor` typed against its own singleton services, type-only apart from core's helper); addons keep using `@pikku/core/contributors`.
- 8a4233a: Breaking: `pikkuStudio` is now `definePlugin`. An addon declares the screens and nav it brings to Studio with `definePlugin({ title, screens })` from `@pikku/core/addon`. The manifest shape is unchanged; rename the import and the call. `pikku new addon-ui` scaffolds the new name.
- Updated dependencies [3562771]
- Updated dependencies [edd7abf]
- Updated dependencies [8a4233a]
  - @pikku/core@0.12.148

## 0.12.111

### Patch Changes

- e26796f: An addon can call another addon with full types. It declares the dependency in its package.json as `"pikku": { "uses": { "stripe": "@pikkustudio/addon-stripe@^0.12.0" } }` and calls `rpc.invoke('stripe:charge', ...)`, `rpc.startWorkflow('stripe:...')` or an agent with no cast. `pikku all` in the addon types `stripe:*` from the dependency's SDK: a workspace package's own `.pikku/sdk`, or a registry SDK pinned in `pikku-addons.lock`.

  The app maps the alias with `wireAddon({ ..., uses: { stripe: '<wired name>' } })`, whether the target is wired with `wireAddon` or `wireRemoteAddon`. New codes: PKU354 (the wired instance's version is outside the declared range), PKU355 (`uses` maps a name the addon did not declare), PKU356 (a malformed `pikku.uses` entry). PKU347 and PKU348 now also cover the alias form.

  Breaking (fail-closed): for an addon that declares `pikku.uses`, a `wireAddon` `uses` key it did not declare is now an error (PKU355). Agent `run`/`stream` from an addon now go through `uses` like invoke and workflows, so an unmapped agent call throws `AddonNotUsedError`. See docs/MIGRATION.md.

- 6524233: An addon granted `BETTER_AUTH_SECRET` (or an override onto it) no longer fails the first `pikku all` of a clean better-auth project with PKU124 "targets a secret that does not exist. Available secrets: none". The secret is declared by `auth-secrets.gen.ts`, which that first inspection runs before; the addon-grant check now takes the same fallback the secret-usage check already did. A project without `pikkuBetterAuth` still gets PKU124 for that grant.
- 2fdd2d2: A service factory export wrapped in a cast now fails the build with `PKU564` (`FACTORY_NOT_A_DIRECT_CALL`, critical), in both inspectors. That covers `as`, `<T>`, `satisfies`, a non-null assertion and parentheses around `pikkuServices`, `pikkuAddonServices`, `pikkuWireServices`, `pikkuAddonWireServices`, `pikkuConfig`, `pikkuAddonConfig` or `pikkuServerLifecycle`. Before, the inspector skipped the factory without a word: an addon written as `pikkuAddonServices(...) as unknown as CreateSingletonServices<...>` generated no `pikku-package.gen.ts`, and its workflows failed at runtime with `WorkflowNotFoundError`. The message names the export, its file and line, and asks for the cast to be removed and the type it hid to be fixed.

  Core's package factory slots (`PikkuPackageState['package']['factories']`, which every generated `pikku-package.gen.ts` assigns) are now typed `CreateConfig<any>`, `CreateSingletonServices<any, any>` and `CreateWireServices<any, any, any>`. Typed against `CoreConfig` / `CoreSingletonServices`, they refused an addon whose `Config` has required fields of its own or whose services narrow a core one, which is what pushed addons into the cast. Such an addon's factory now type-checks as written.

- fd0c346: Functions take `disabled: true | 'reason'`. A disabled function is left out of the build entirely (meta, RPC maps, clients, addon SDKs, MCP, CLI, HTTP and every wiring) and `addFunction` refuses it at run time. Anything that still references one — a wiring, `rpc.invoke('name')`, a workflow step, an agent tool, or an inline definition inside a wiring — fails the build with `PKU562`, naming both sides. `pikku all` lists the disabled functions once, with file and reason.

  `pikku verify` now fails on an app function that is not wired, exposed or called by name (`PKU563`, an `error` diagnostic that `pikku all` prints but does not fail on). Addon functions are never checked; workflows are, and count as used when started by a literal name (`rpc.startWorkflow`, `workflowService.startWorkflow` / `runToCompletion`, `rpc.invoke`, a workflow step). Use the function or mark it `disabled`.

  References in generated files (`*.gen.ts` / `*.gen.js`) do not count for `PKU562`, so disabling a function no longer fails the next `pikku all` on the previous run's output. Functions in generated scaffolds are never `PKU563`.

  An inline `defineChannelRoutes({...})` inside `wireChannel`'s `onMessageWiring` is now read, so its message routes reach the channel meta.

- 3abfbf4: An app now requires `incomingWebhookService`, and the `incoming-webhook` schema it owns, only when it wires incoming webhooks (a webhook source or the `pikku-incoming-webhooks` queue worker). An addon that forwards the service, as `@pikku/addon-admin` does to list receipts, used to make every app that wired it require the service too: the generated local services then called `KyselyIncomingWebhookService.init()`, and an app whose migrations had no `webhook_receipt` table failed to boot over a table nothing writes to. Such an app now gets the queue-only service and the addon's receipt functions return an empty list. An app that does wire incoming webhooks still requires the service and still fails at boot when its tables are missing.
- 28a0d77: An addon declares its Pikku Studio screens with `pikkuStudio({ title, screens })` from `@pikku/core/addon`. Each screen has a `path`, a `title` (a message key in the addon's `messages/{locale}.json`, also the nav label), a lazy `component` or an `app`, and a `scope`: `'studio'` (`/<path>`), `'team'` (`/<team>/<path>`) or `'project'` (`/<team>/<project>[/<target>]/<path>`). Optional: `nav: { area: 'rail' | 'team' | 'project' | 'account', icon, order, badge? }` where `badge` names a function of the addon returning a count, `replaces`, `needsApp` (project screens only, default false), `layout: 'bare'` and `scopes` (hide the screen; not access control). Both inspectors emit the screens in the `studio` metadata, and `pikku new addon-ui` scaffolds the new form with a `messages/en.json`.

  New codes: PKU357 (two screens of an addon use the same path), PKU358 (a title key missing from the addon's `messages/en.json`), PKU359 (a `nav.badge` naming no function of the addon). A non-literal field is PKU345, and a key missing from another locale is a warning.

  Breaking: `defineScreens` and its types (`ScreensManifest`, `AddonScreen`, `AddonComponentScreen`, `AddonAppScreen`) are removed with no alias, the manifest's top-level `icon` is gone, and `nav` is an object instead of a boolean. The serialized inspector state's `screensManifest`/`addonScreens` are now `studio`/`addonStudio`. See docs/MIGRATION.md.

- 576f2f2: PKU564 now fails only on a real cast around a service factory: `as`, `<T>` or a non-null assertion (`!`). `satisfies` and parentheses leave the factory's type as written, so the inspector reads through them: `pikkuConfig(...) satisfies CreateConfig<Config>` or `(pikkuWireServices(...))` registers exactly like a direct call, addon contract included. A cast with `satisfies` or parentheses between it and the call is still PKU564, and the message names the outermost cast.
- Updated dependencies [8f850a5]
- Updated dependencies [e26796f]
- Updated dependencies [2fdd2d2]
- Updated dependencies [fd0c346]
- Updated dependencies [28a0d77]
  - @pikku/core@0.12.147

## 0.12.110

### Patch Changes

- c416188: `wireRemoteAddon({ package: '@scope/name@^1.4.0' })` pins a remote addon by version range instead of a devDependency. The first step of `pikku all` resolves the range against the addon registry (`registry` in `pikku.config.json`, default `https://registry.pikkustudio.app`), verifies the SDK's sha512, extracts it to `.pikku/remote/<name>@<version>` and records it in the committed `pikku-addons.lock`. Codegen imports the remote addon's RPC, workflow and agent maps from the SDK, PKU338 checks the SDK against the lock, and `pikku update` reports versioned addons with the exact hand edit (file:line, old and new literal); it never rewrites source, and `--update` only touches package.json. New codes: PKU350 (package not a literal), PKU351 (SDK built for another @pikku/core), PKU352 (integrity mismatch), PKU353 (invalid package spec).
- fda33d9: For an addon, `pikku all` now packs its remote contract into a types-only `.pikku/sdk/` and `<scope>-<name>-<version>.sdk.tgz` at the package.json version (manifest, remote RPC map, exposed workflow map, agent map, and remote/exposed function meta with contract hashes and schemas). The archive is deterministic, and the SDK refuses any import outside itself and `@pikku/core`. Inside an addon, a `remote: true` function typed with generics or a named source type is now critical PKU922: its input and output must be zod schemas.
- c2314ca: Separate the mesh from remote addons, make addon `expose` opt-in, and stop passing remote addon errors through.

  **Breaking — the mesh is renamed.** `PIKKU_REMOTE_SECRET` → `PIKKU_MESH_SECRET`, `POST /remote/rpc/:rpcName` → `POST /mesh/rpc/:rpcName`, `rpc.remote()` → `rpc.mesh()`, `pikkuRemoteAuthMiddleware` → `pikkuMeshAuthMiddleware`, `@pikku/core/remote` (`buildRemoteHeaders`) → `@pikku/core/mesh` (`buildMeshHeaders`), `pikku enable remote-rpc` / `scaffold.remoteRpc` → `pikku enable mesh-rpc` / `scaffold.meshRpc`, and the queue `pikku-remote-internal-rpc` → `pikku-mesh-rpc`. Mesh tokens now use audience `pikku-mesh` and HKDF info `pikku:mesh-session`, so every unit of a split deploy must be released together. `remote: true` on a function is unchanged.

  **Breaking — `wireAddon({ expose })` is opt-in.** Installing an addon no longer puts its `expose: true` functions on `POST /rpc`. `expose: true` on the wiring opens them, a list opens the named ones, and a list can no longer open a function the addon did not declare `expose: true` (PKU343). The "exposed function has no gate" warning moves from the addon's own build to the app that opts in. OpenAPI-generated addons now declare every operation `expose: true`, so their install-time lists keep working.

  **Breaking — `wireRemoteAddon` uses the host's public RPC route.** Calls go to `{serverUrl}/rpc/<fn>` with `{ rpcName, data }` and `x-pikku-remote-contract: 1`; a host answers such a call only for functions that are `expose: true` and `remote: true`. `wireRemoteAddon` gains `expose` (forwarded from `rpc.exposed`, after the caller's `addonMayReach` check), `timeoutMs` (default 30s) and a `headers` hook. `RemoteAddonRequestError` is removed: a registered `PikkuError` named by a 4xx is rebuilt with its status and message, any other 4xx becomes the standard error for its status without the body, and a 5xx, network failure or unreadable body becomes `RemoteAddonFailedError` (502) and is logged on the consumer. A timeout is `RemoteAddonTimeoutError` (504).

- 6fe33e9: Remote addon calls now carry a function version. `pikku versions check` covers `remote: true` functions. The addon SDK records each contract function's `versions` and `latestVersion` and types `fn` and every `fn@vN` in the remote map. A consumer sends an explicit `ns:fn@vN` as it is and a bare `ns:fn` to the newest version in its SDK. On the host, `rpc.exposed` answers a version it no longer serves with a 404 `RPCNotFoundError` instead of falling back to the latest. `RPCNotFoundError` takes an optional message.
- Updated dependencies [c416188]
- Updated dependencies [c2314ca]
- Updated dependencies [bf1b54c]
- Updated dependencies [6fe33e9]
  - @pikku/core@0.12.146

## 0.12.109

### Patch Changes

- 679068f: `pikku cloud login` registers a git credential helper for the cloud git host, so `git push` to a project's repo there authenticates with your login. `pikku cloud logout` forgets the token and removes the helper. CLI commands can set `hidden: true` to stay out of `--help`.
- a9318bd: Platform service contributors declare `needs` and `provides` and run in the order those require; an unmet need, a key provided twice or a cycle fails codegen by name. Generated `createPlatformServices(env, runtime)` receives the services the entry already built (`runtime.kysely` on standalone, after the database opens). Addons ship contributors in their package.json under `pikku.contributors`, picked up by `pikku dev` codegen and by `pikku deploy plan` / `apply`, which now also pass `deploy.contributors` from `pikku.config.json` to the adapter.
- 0b0a75d: Scenario workflow meta now carries `scenario: true` alongside `source: 'scenario'`, so Studio and the console can tell a scenario from a real workflow. The console's workflow count no longer includes scenarios.
- Updated dependencies [679068f]
  - @pikku/core@0.12.145

## 0.12.108

### Patch Changes

- bca0f10: `pikku validate` no longer fails a fresh starter template. The core-import rule now points `@pikku/core/flag` at `#pikku/scopes` and `@pikku/core/analytics` at `#pikku/analytics` (the scopes leaf also re-exports the `DeclaredFlag` type), and the component literal-string rule ignores strings inside class builders such as `cva`, `cn` and `clsx`, so a variant like `heading: 'font-heading text-xl'` is no longer read as text to translate.

## 0.12.107

### Patch Changes

- 8bd70db: Printed unions now list their members alphabetically, with `null` and `undefined` last, in both inspectors. A union's order used to follow which file the type checker reached first, so it could differ between Node and Bun, and between the TypeScript and native inspectors, and with it the generated schema's `enum` and the function's contract hash. CLI `choices` taken from a union of string literals are sorted the same way; an `enum` keeps its declaration order.

  The first codegen after upgrading reorders those unions once. A function whose input or output is an inline union that was not already in this order gets a new contract hash, so a `versions.pikku.json` that recorded the old one reports it as modified.

- 6a9488c: perf(cli): load the TypeScript compiler only for commands that inspect. `@pikku/inspector`, `@pikku/n8n-import`, the `@pikku/code-edit` root and the mocks stub scanner are now imported inside the functions that need them, and eager values come from the new compiler-free `@pikku/inspector/lite` entry. `pikku --help` drops from ~535 ms to ~415 ms under node (~245 ms to ~195 ms for the compiled binary). Drops the unused `@openapi-contrib/json-schema-to-openapi-schema` dependency and moves `ts-json-schema-generator` (used only by the `schema` script) to devDependencies.
- 46e2c7e: The CLI no longer loads the TypeScript compiler under the native inspector. `@pikku/inspector/lite` also carries everything a consumer of an `InspectorState` needs (initial state, filtering, workflow deserializers, schema references), and the TypeScript engine and its source helpers load only once that engine is selected. The CLI process peaks about 60 MB lower on a native build.
- a0ae9bb: The generated `betterAuthStatelessSession` now reads the session cookie the way the auth config writes it. The inspector reads `advanced.cookiePrefix`, `session.cookieCache.strategy` and `session.cookieCache.version` from the `betterAuth({...})` call when they are string literals, and the CLI passes them through. Before this, an app with a custom cookie prefix was anonymous on every request, and bumping the cookie version invalidated nothing.

  If one of these options is set but isn't a string literal (an environment variable, for example), or a later spread in the same object can replace it (`{ version: '2', ...override }`), the inspector warns about it and does not pass the value on. A spread written before the option is fine, because the option wins. In that case, register `betterAuthStatelessSession({ cookiePrefix, cookieCache })` yourself with `addGlobalMiddleware`. Your registration runs before the generated one, and the generated one then does nothing. `cookieCache.jwt` is never passed through and needs that same manual registration.

- 802076e: Generate the custom types once, into `pikku-custom-types.gen.d.ts` in `outDir` (configurable as `customTypesDeclarationFile`), instead of copying them into every typed map. Each map now imports the shared file by a relative path and re-exports each custom type under its old name, so map exports are unchanged. Generated maps no longer contain absolute import paths.
- 1112955: Deploy: `wireGateway` routes reach the deployment manifest.

  A webhook gateway is now served from its handler's unit — the POST/GET wrappers, the handler they call and the services it builds — and is listed under the new `manifest.gateways` (`GatewayDefinition`). Previously the wrappers became two units of their own without the handler's services or meta, and the gateway itself appeared nowhere in the manifest.

  Websocket and listener gateways have no unit a multi-unit provider can host, so `pikku deploy plan` / `apply` now fails naming each one and its route instead of building without it. Single-unit (standalone) deploys are unaffected.

  The inspector filter now filters gateways — by handler function id, gateway name, tags or route — so a per-unit build only imports the gateway wirings it serves, and `tags` on `wireGateway` takes effect on `pikku all` as documented.

  Breaking: `DeploymentManifest` has a required `gateways` field; code that constructs a manifest by hand has to supply it.

- 674af8a: Bump every external dependency to its latest minor or patch release.
- 135811c: Move @types/node to 26.
- 2e05e48: `defineSecret` takes `generate: { size }`, the number of random bytes (at least 16) a deployment creates for the value, hex encoded. A secret with `generate` is created and replaced by the deployment, so nobody supplies its value. It must also declare a `rotationPeriod`, and `'never'` is the explicit way to generate it once. A generated secret without a `rotationPeriod`, or with a missing or too small size, fails the build. `generate` reaches the secret's meta for deployment targets to act on; this release does not generate or rotate anything yet.
- a8eb397: `addGlobalPermission` registrations now reach the runtime. The inspector never recorded them, and the generated `pikku-permissions.gen.ts` imported nothing, so a file whose only job was `addGlobalPermission([...])` was never loaded and every function ran without that global gate. The inspector records each call in `permissions.global`. The generated permissions file imports each file for its side effect, or imports and calls the exported zero-argument factory the call sits in. A permission written inline in the global array is no longer reported as unassigned. The services used by global permissions and global middleware are now counted as required.

  A factory is found in every common shape: an exported arrow with a block body, an exported `function` declaration, and a function exported through an `export { }` list. A call inside any other function that nothing calls (not exported, takes a parameter, or a default export) is no longer recorded as if it ran; the inspector warns that the global permission is not registered. `addGlobalPermission` also follows a `const` array or object, declared in the file or imported, instead of giving up on anything but a literal, so the services its permissions use are counted. The generated file imports each factory under its own alias, so two files that export a factory of the same name both register.

- ef17c47: Split `inspect()` into `analyzeProgram()` (engine-specific, needs the checker) and `finalizeInspectorState()` (shared, checker-free, served typescript-free from `@pikku/inspector/finalize`). The serialized inspector state now carries every field finalize reads, so a state produced by another engine can be finalized identically.

  Add `@pikku/inspector-go`, which runs analysis in the `pikku-inspect` binary over the `--stdin` JSON protocol and finalizes the result, plus a parity harness that diffs it against the TypeScript inspector. The CLI chooses between the two engines as described in the inspector-engine changeset.

- 6d8a949: The inspector now recognises middleware, permission, auth and function helpers by what the callee resolves to, not by its spelling (#1461). `import { addTagMiddleware as guard }`, `import * as pikku from '#pikku'`, a re-export under another name and `const guard = addTagMiddleware` all register their middleware, permissions and `pikkuBetterAuth` definition, where before they registered nothing and the gate silently never ran. The same applies to `pikkuMiddleware`, `pikkuMiddlewareFactory`, `addGlobalMiddleware`, `addHTTPMiddleware`, the channel and agent middleware helpers, `pikkuPermission`, `pikkuAuth`, `pikkuPermissionFactory` and `betterAuth` (so the `admin()` refusal still applies under an alias).

  An aliased `pikkuFunc` now requires a session. Previously `sessionless` was derived from the spelling, so `pikkuFunc as pikkuOpenFunc` produced a function the runtime ran without one.

  A middleware or permission helper used as a value — passed as an argument, put in an array or object, returned from a ternary — is reported as the new `PKU577` (`REGISTRATION_NOT_A_DIRECT_CALL`, severity `error`), because what it registers is invisible to codegen.

- 927210d: Schema generation reuses the source files the inspector already parsed instead of parsing the project a second time. `pikku all` on examples/online-shop: 4.4s → 3.4s, peak RSS 1.41GB → 1.03GB, output unchanged.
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
- Updated dependencies [674af8a]
- Updated dependencies [135811c]
- Updated dependencies [2e05e48]
- Updated dependencies [a88391a]
- Updated dependencies [3df9013]
  - @pikku/core@0.12.144

## 0.12.106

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

- Updated dependencies [fdcc821]
- Updated dependencies [33b102d]
- Updated dependencies [6a25c70]
- Updated dependencies [a084c3b]
  - @pikku/core@0.12.142

## 0.12.105

### Patch Changes

- b04e444: Fix CLI commands that come from an addon package. Auth and permissions set on such a command are now merged into the addon's own function instead of replacing it, and the command's input is shaped by the addon's own schema (for example a comma list becomes an array). The inspector now also resolves `...refCLI('addon:contract')`, spreads and `defineCLICommands` identifiers inside a command's `subcommands`.
- Updated dependencies [b04e444]
- Updated dependencies [d3d8a98]
- Updated dependencies [658da50]
  - @pikku/core@0.12.141

## 0.12.104

### Patch Changes

- 5464b86: Add the `pikku verify` command over `@pikku/code-edit/verify`: codegen, the backend and frontend type-checks and static correctness checks as structured findings with fix hints. The inspector warns about single-step workflows (PKU644) and PKU111 now names the file and line.
- Updated dependencies [f396538]
  - @pikku/core@0.12.140

## 0.12.103

### Patch Changes

- 53ac40d: An addon can ship screens: `wireAddon({ ui: true })` mounts what the package declares with `defineScreens`, the inspector reads them, `pikku all` emits the screens manifest and the installed-addons registry, and `x-pikku-addon` narrows a session to the addon's role. `pikku new addon --ui` scaffolds one; its tables must be prefixed `<name>_`.
- Updated dependencies [a196a21]
- Updated dependencies [53ac40d]
- Updated dependencies [443fd40]
- Updated dependencies [56c8047]
  - @pikku/core@0.12.139

## 0.12.102

### Patch Changes

- 3c0b151: `pikku validate` checks block libraries. The project's `pikku.config.json` lists them by package name under `blocks`; each listed package's `src/blocks` is checked. A block that renders a literal string is an error, because its words have to come from messages, and a block with no `.stories.tsx` is a warning. A block with no errors is reported as productized. A listed name that matches no package, or a package with no `src/blocks`, is an error.
- 0963b73: Every scope tree now records where it came from: `origin` on `ScopeDefinitionMeta` is `{ kind: 'app' }` for the app's own `defineScope`, `{ kind: 'generated' }` for a tree the CLI wrote into the project (a `.gen.ts`, or the `app` root derived from personas), and `{ kind: 'addon', package, displayName }` for one an installed addon declared. An addon's build stamps its own package and display name on its trees, and the host keeps that name while recording the package it actually installed. `MetaService.getScopesMeta()` reads the result, and the console's all-meta payload carries it as `scopes`.

  The console's Scopes page becomes **Permissions** and is grouped by that origin: the app's own permissions first, then what Pikku generated into the project, then one card per addon (Pikku's own before third-party, each alphabetical), each card folding to its header — the app's own starts open, every addon's starts folded, and any search or filter opens them all. Above the cards, two filters narrow the page to what one role is given (or to what no role is given yet) and to one source. A permission group no longer says "Not part of any role yet" above lines that are each given to a role.

- Updated dependencies [0c865d9]
- Updated dependencies [c36b066]
- Updated dependencies [0963b73]
  - @pikku/core@0.12.137

## 0.12.101

### Patch Changes

- 9112494: `pikku knowledge validate` reports code that no note describes as a warning rather than info, and raises one `PKU960` diagnostic for it, so `--fail-on-warn` can gate on it and the "consistent" line no longer prints while notes are missing. A plain run still exits 0: only errors fail it.

## 0.12.100

### Patch Changes

- 149faae: Webhook `receive` steps lose their boilerplate. `pikkuWebhookReceive` (from `#pikku/trigger` or `#pikku/addon/trigger`) declares one: it is public, typed to the raw request with a required `http`, and never registered as an RPC, and the inspector rejects a `receive` declared with any other wrapper. `parseJson` (in `@pikku/core/utils`, generated as `#pikku/utils` and `#pikku/addon/utils`) parses text or bytes and answers a body that is not JSON with a 400. A webhook source whose `method` includes `'head'` answers HEAD probes itself with a 200.

  `receive` no longer returns `{ respond }`: a handshake returns nothing and writes its answer to `http.response`, like any other HTTP function. The webhook route no longer returns a fetch `Response` either. An HTTP function that returns nothing is now answered with whatever status its response has (200 unless it set another), no longer a forced 204. A webhook receive is also left out of contract versioning, since nothing but its own route calls it.

- Updated dependencies [149faae]
  - @pikku/core@0.12.136

## 0.12.99

### Patch Changes

- ce3e5f5: Saga compensation for workflows. A function declares `compensate` inline; when a workflow step fails, completed steps are undone newest-first as durable `<step>:compensate` steps. New run statuses `compensating`, `compensated` and `compensation_failed`, `workflow.milestone(name)` to bound the unwind, `{ compensate: false }` to opt a call out, nested-workflow unwinding, and `PikkuWorkflowService.cancelRun` which unwinds too. Graph nodes replace `onError` with `recover` (`nodeId`, `nodeId[]` or `'ignore'`), exposing the error as `wire.graph.recoveringFrom`. **Breaking:** the DSL `onError` step option and the graph `onError` node field are removed; `getRunSteps` is now abstract on `PikkuWorkflowService`.
- Updated dependencies [ce3e5f5]
- Updated dependencies [fb36c37]
  - @pikku/core@0.12.135

## 0.12.98

### Patch Changes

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

- Updated dependencies [d327fa5]
- Updated dependencies [942ebdd]
- Updated dependencies [8ac25a8]
- Updated dependencies [6606777]
  - @pikku/core@0.12.132

## 0.12.97

### Patch Changes

- 26dbfc0: A `func` written inline in a `wireCLI` command now registers its function metadata under `cli:<program>:<command path>`, with `sessionless` taken from the helper it was built with. Before, the command pointed at an id nothing had registered. An inline channel `onMessage` still fails the build with the named "No function metadata found" error, and a test now pins that.
- 2dcc651: The inspector finds a project's source on Windows: its root directory is compared with TypeScript's forward-slash file names, not the backslash path `path.resolve` returns.
- Updated dependencies [58cccc1]
- Updated dependencies [a26c60e]
  - @pikku/core@0.12.131

## 0.12.96

### Patch Changes

- dfcd351: The deploy planner now binds a unit to the units of the functions its functions call with `rpc.invoke('name')` / `rpc.remote('name')`. Before, a caller and callee split into different units (e.g. a no-service function in `svc-base` calling a DB function in `svc-kysely`) got no service binding and failed on the deployed stage with "No service binding for function". The inspector records literal RPC names per function as `invokes` (single, double or substitution-free template quotes; `rpc!`, `wire.rpc`) and warns on a computed name, which the planner cannot see (#1883).
- cf40182: Deployed units that call `rpc.startWorkflow('x')` now get x's meta, so the call no longer fails with `WorkflowNotFoundError`. The inspector records `startsWorkflows` for literal `rpc.startWorkflow(...)` calls. It warns when a handler computes the workflow name or passes `rpc` to a helper, because the planner cannot see those calls.

  With workflow queues, the deploy planner gives a starter unit the workflow meta and orchestrator queue meta only (new `--workflowMeta` filter), plus `workflow-state` and `queue` services. Without queues the start runs inline, so the whole workflow is bundled. Core's `startWorkflow` now requires the workflow registration only for inline runs; queued runs need only the meta.

- f817f1c: Schema generation no longer re-walks every source file for each type. ts-json-schema-generator looks each root type up by name by scanning the whole program, so a project with 677 types scanned it 677 times. The inspector now builds that name index once per program. On the e2e project, TS schema generation drops from 8.7s to 0.1s and a cold `pikku all` from 38s to 8s, with identical output.
- 5bce779: Webhook trigger sources are off until someone turns them on, and addons declare their own.

  An addon calls `wireTriggerWebhookSource` in its own package, and an app that wires the addon gets the source (its route included) without declaring it: named and routed after the addon's namespace, so two instances get one each. A source the app declares under the same name wins.

  Every source now has an `enabled` switch in the `triggerSourceStore`, off by default. `reconcileTriggerSources` registers only enabled sources and records each one's `baseUrl` and `labelPrefix`; a disabled source's route answers 404 without running `receive`. New in core: `enableTriggerSource` registers a source with its provider and `disableTriggerSource` stops it receiving, then tears it down, both at the recorded address unless one is given. The admin addon exposes them as `triggerSourceEnable` and `triggerSourceDisable`. The `pikkuTriggerSource` table gains `enabled`, `baseUrl` and `labelPrefix`: run `pikku db generate` for the migration.

- Updated dependencies [dfcd351]
- Updated dependencies [cf40182]
- Updated dependencies [5bce779]
- Updated dependencies [5bce779]
  - @pikku/core@0.12.130

## 0.12.95

### Patch Changes

- 6ecf80e: Stop the services-destructure lint (PKU410) firing on the stub a wiring registers for its function. Since inline functions carry a source file, a queue worker wired to a named function failed the build with a critical PKU410 even though that function destructures its services.
- 2612a67: The services-destructure lint also skips the `helper` wiring functions `ensureFunctionMetadata` synthesizes, alongside the `inline` ones it already skips, and a test pins that an inline wiring function that records a source file is not flagged.

## 0.12.94

### Patch Changes

- 4323bcf: Inline wiring functions now record their source file, so `pikku release` leaves scaffold-injected ones out of the API surface.

## 0.12.93

### Patch Changes

- 658f047: A function whose services are all singletons no longer builds wire services, so an addon's credential-bound wire factory does not run for, or fail, a webhook `receive` step that needs no connection. The inspector decides this from the `Services` type and records it as `singletonServicesOnly` on the function's runtime meta; the runner only reads the flag.
- 658f047: Webhook signing secrets live in the credential store. `WebhookSigningSecret.fromCredential(provider, credentialService, name)` reads the secret per delivery via `load()`, so a `setup` step (or a handshake) that stores a new one with `credentialService.set` takes effect without a deploy.

  Breaking: `setup` no longer returns `secret`, `wireTriggerWebhookSource` no longer takes `secret`, lifecycle outcomes drop `secretName`/`secret`, and `pikku webhooks setup` drops `--secretsOut`.

- 658f047: A webhook source's `method` may be a list, mounting one route per method, for providers that verify the URL with a GET and deliver events with a POST (WhatsApp, Strava, Onfleet, Mailchimp), or a HEAD (Trello, Mandrill, SurveyMonkey).
- Updated dependencies [658f047]
- Updated dependencies [de63ab2]
- Updated dependencies [658f047]
- Updated dependencies [658f047]
- Updated dependencies [658f047]
- Updated dependencies [658f047]
  - @pikku/core@0.12.128

## 0.12.92

### Patch Changes

- f84e173: An addon wired from a workspace package now resolves from that package. The installed-addon check (PKU340), the remote addon `devDependencies` check and `pikku db generate`'s addon schemas all looked only at the project root, so an addon declared where it is wired — the only place bun links it — failed codegen unless it was also declared at the root.
- Updated dependencies [f02585e]
- Updated dependencies [5586749]
  - @pikku/core@0.12.127

## 0.12.91

### Patch Changes

- 5e93f30: Add `defineOutgoingWebhook({ event, title, description?, payload })` in `@pikku/core/webhook`. The CLI collects every exported declaration into `.pikku/webhooks/pikku-outgoing-webhooks-meta.gen.json` and `pikku-outgoing-webhooks.gen.ts`, which exports `OutgoingWebhooksMap`, `TypedWebhookService` and `typedWebhookService(service)`: `send` checks `data` against the declared payload for a declared event and accepts any other event unchanged. `MetaService.getOutgoingWebhooksMeta()` and the console addon's `outgoingWebhooksMeta` serve the declarations.
- 5e93f30: Add `wireTriggerWebhookSource({ name, method?, route?, secret?, events, receive?, check?, setup?, teardown? })` in `#pikku/trigger`. Each source becomes a `POST /webhooks/<name>` route whose events are validated against their schemas and queued on `pikku-incoming-webhooks` through `IncomingWebhookService`; a generated worker runs the matching `wireTrigger({ name: '<source>:<event>' })` and the queue retries it on failure. `pikku webhooks status | setup | teardown --url --labelPrefix [--previous]` registers the routes with the provider and prints one JSON line per source.

  `KyselyIncomingWebhookService` (with the `incoming-webhook` schema) records a receipt per event, drops a provider's redelivery of an event it already accepted, and keeps each dispatch's attempts and last error. `pikku dev` and `pikku serve` use it when a Kysely database is configured.

- Updated dependencies [5e93f30]
- Updated dependencies [5e93f30]
  - @pikku/core@0.12.125

## 0.12.90

### Patch Changes

- 4e05a10: Print the TypeScript text for a Zod schema directly, dropping `zod-to-ts`.

  `processZodSchema` built a TypeScript AST only to print it straight back to a
  string. `zodToTypeText` walks Zod's own definitions instead, which removes
  `zod-to-ts`, `ts.createPrinter`, `ts.EmitHint` and `ts.createSourceFile` from
  the Zod path — it no longer touches the compiler API at all. `@pikku/cli`
  declared `zod-to-ts` without importing it; that is dropped too.

  A defaulted field is now optional in the generated type. `processZodSchema`
  already strips defaulted fields out of the JSON Schema's `required`, so the two
  halves of the same contract disagreed: the validator accepted a payload that
  omitted the field, while the type said a caller had to pass it.

- Updated dependencies [1394385]
  - @pikku/core@0.12.124

## 0.12.89

### Patch Changes

- bc488cf: fix(inspector): an explicit `auth: false` declares an exposed sessionless function public, so PKU574 no longer warns about it

  A genuinely public endpoint — a published programme, a health check — had no
  honest way to quiet PKU574: the only options were an always-true permission or
  `permissionsInBody: true`, both of which claim a gate that does not exist. The
  inspector now records `auth` on function meta exactly as written instead of
  dropping `false`, and the check treats an explicit `auth: false` as the author
  declaring the function public on purpose. A sessionless function that leaves
  `auth` out still warns.

- Updated dependencies [50b59a3]
- Updated dependencies [2b946e9]
- Updated dependencies [bc488cf]
  - @pikku/core@0.12.123

## 0.12.88

### Patch Changes

- 55ab4d1: An addon's metadata now resolves from the package that calls `wireAddon`, as well as from the repo root, so a workspace addon listed only in `packages/functions` loads. When it still cannot be found, the warning names the package, the directories tried and the fix: add the dependency and install, or build the addon if it is installed but has no generated metadata.
- f6c1dd6: A fresh project with Better Auth no longer gets PKU951 for `BETTER_AUTH_SECRET` on its first `pikku all`. The secret is declared by the generated `auth-secrets.gen.ts`, which did not exist yet when the first inspection ran.
- 0210e96: Review fixes for the OpenAPI addon onboarding:

  - A delegated sign-in whose email the upstream did not return, including a login typed as an email, never links to an existing user. An authenticator that omits `syntheticEmail` counts as synthetic.
  - `pikkuActor` credentials take an optional `remove`, which drops a credential the environment no longer sets. The actor log line names the user id, not the email.
  - Basic credentials are UTF-8 encoded, and a Swagger 2 `application` OAuth flow keeps its token URL.
  - `pikku new addon` writes a `file:` path relative to each package when the app is not a workspace, and reports an auth.ts factory it cannot edit instead of half-wiring it.
  - The inspector reads an addon from the package that declares it before the root.
  - The dev credentials key file is created exclusively, so two `pikku dev` processes agree on one key.

- 86c2f1d: `pikku dev` keeps stored credentials in the dev database, so connected accounts and delegated sign-ins survive a restart. The key comes from `PIKKU_DEV_CREDENTIALS_KEY`, or is generated once into `.pikku-runtime/dev-credentials.key`. A project that declares a credential now gets the credential tables in its generated migration; without them dev falls back to the in-memory store and says so once.
- da9b931: An inline `input`/`output` schema (PKU489) is now an `error` diagnostic instead of a critical one, so `pikku dev` keeps running. The function is validated against its TypeScript type until the schema is extracted to an exported variable; `--fail-on-error` still blocks it.
- Updated dependencies [e84abd0]
  - @pikku/core@0.12.121

## 0.12.87

### Patch Changes

- a95179a: An AI agent's `providerOptions` now reaches the generated metadata.

  The inspector read `model`, `temperature`, `maxSteps` and `toolChoice` off an agent declaration but never `providerOptions`, so `agentsMeta` always showed an agent with no provider configuration — even though the type says it carries one. Runs were unaffected, since the runner takes the value from the live agent object, which is exactly why the gap went unnoticed by everything except what reads the compiled meta: the console's agent view and `infra.json`.

  The value is read as an object literal of strings, numbers, booleans, arrays and nested objects, all-or-nothing. A computed one is reported as `PKU156` rather than silently dropped.

- 145b32b: Generated type aliases are deterministic

  A type name that collided across files got a `Math.random()` suffix, so every
  `pikku all` emitted different names into `pikku-agent-map.gen.d.ts` and
  `pikku-workflow-map.gen.d.ts`. Those files sit in the schema generator's
  dependency closure, so rewriting them invalidated the schema cache partway
  through the same run and forced a full `ts-json-schema-generator` pass each
  time. The suffix now comes from the declaring file's path.

- 42b7ac3: The app decides which of an addon's functions `rpc.exposed` reaches

  `wireAddon` takes `expose?: boolean | string[]`, mirroring `mcp`. Unset or
  `true` keeps the functions the addon declared `expose: true`; `false` exposes
  none of the instance's functions; a list names exactly the functions to expose,
  whether or not the addon declared them, typed against the addon's function
  names. A listed name the addon does not publish fails the build with PKU343, a value that is not written inline fails it with
  PKU344,
  and the deploy analyzer's per-addon unit carries only what the wiring exposes.

- Updated dependencies [4a9dcd2]
- Updated dependencies [5ab24ad]
- Updated dependencies [42b7ac3]
  - @pikku/core@0.12.120

## 0.12.86

### Patch Changes

- f05fb4e: A scenario that belongs to no feature is now reported.

  Features are what the guide is written against: prose cites a feature, and the compiler fills that citation with the evidence from the scenarios the feature owns. A scenario nobody listed is therefore invisible — it runs, it captures screenshots and recordings, and none of it ever reaches a page. That failure is silent today, and it is the single reason two real projects have hundreds of captures bound to nothing.

  The inspector now walks every feature's scenario list, and any scenario not claimed by one is reported as `PKU682`. It is an error rather than a critical, so `pikku all` keeps passing by default and the list is there to work through; `--fail-on-error` makes it a wall once a project has caught up.

  Membership reads the scenario each entry names, not the entry itself. A `data` the AST cannot evaluate — `'a'.repeat(64)`, a call, anything computed — leaves the entry partial for the console but says nothing about who owns the scenario, and the check no longer treats the two as the same thing.

  An entry that names no scenario at all — a spread, a `.map()` — does leave membership unknown. That only matters once something is already unowned, so the check reports it then, as a warn naming both the unowned scenarios and the features that could be hiding them, rather than accusing a scenario that may well be in one of those arrays.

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

- Updated dependencies [b4a895e]
- Updated dependencies [b4a895e]
  - @pikku/core@0.12.118

## 0.12.85

### Patch Changes

- b312867: A project can now serve several MCP endpoints, one per connector.

  Until now every MCP tool in a project was pooled onto a single `/mcp`, so a hub offering three connectors offered one endpoint listing all three connectors' tools at once. A client pointed at it saw tools it had no business calling, and the only way to give a connector an endpoint of its own was to give it a deployment of its own — three deploys, three bills, three service graphs.

  `wireAddon` gains `mcpEndpoint`. `true` serves that instance's tools at `/mcp/<name>`; a string is the path, used as given. Leaving it unset keeps the tools on the shared endpoint, which is where they have always been, so nothing existing moves.

  A surfaced instance now gets its own manifest (`.pikku/mcp/mcp.<name>.gen.json`, carrying the path it answers on), its own deploy unit (`mcp-<name>`, routed on that path), and its own MCP server — with its own tool list, so a client pointed at one endpoint never sees another's tools. The plumbing for the per-surface manifest and unit already existed in `deploy apply`; nothing had ever produced one.

  `pikku dev` mounts every endpoint the generated tree describes, not just the default one. Without that a project that moved its tools onto their own endpoints would have served nothing locally at all — the default manifest it reads is empty precisely because they moved — and the only way to try a connector would have been to deploy it.

  The node and bun transports take `mcpSurfaces` alongside `mcpJson` and mount each at its own path, longest path first. `/mcp` claims everything beneath `/mcp/`, so without that ordering the default endpoint answers `/mcp/weather` and the surface's tools are unreachable.

  OAuth discovery is split between the endpoints rather than duplicated across them. RFC 9728 folds a resource's path into its well-known route, so each endpoint's own document is already distinct, but the path-less `/.well-known/oauth-protected-resource` predates that and describes whichever resource answers it. Only the default endpoint claims it — otherwise every unit registers the same route and the provider's router decides which resource a client is told about, and in dev a client probing it is described whichever surface sorted first.

- Updated dependencies [87971bd]
- Updated dependencies [b312867]
- Updated dependencies [51bd35a]
  - @pikku/core@0.12.116

## 0.12.84

### Patch Changes

- 238902c: A channel's `auth` flag now reaches its meta. The inspector already read it to mark the connect and disconnect functions sessionless, then dropped it, so nothing downstream could tell a public channel from a private one without reading the generated source.

  That matters in front of the channel rather than inside it. A `wireCLI({ auth: false })` program is reachable by anyone holding its address; a router or deploy that cannot see the flag either guesses or demands a token in front of a surface it was never protecting, locking out the clients the program was opened for.

  The flag is only recorded when the channel actually said. A channel that never mentioned `auth` leaves it absent rather than claiming a default it did not declare, which the runtime continues to read as requiring a session.

- Updated dependencies [238902c]
- Updated dependencies [2fd2b22]
  - @pikku/core@0.12.115

## 0.12.83

### Patch Changes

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

- Updated dependencies [cb8f57e]
- Updated dependencies [cb8f57e]
- Updated dependencies [6db6a14]
  - @pikku/core@0.12.114

## 0.12.82

### Patch Changes

- c842054: Middleware instance ids are now allocated per group across the whole inspection, not per source file, and a build that would drop a global middleware registration fails instead of shipping.

  The per-group index restarted at 0 for every file, so the second file to register against a group minted ids the first already owned and overwrote its entries in `middleware.instances` — `instanceIds` listed one key twice while `count` correctly said two. For `addGlobalMiddleware` that was not cosmetic. Global middleware belongs to no wire group, so the instance map is the only record that its module must be imported, and per-unit deploy codegen emits its side-effect imports from that map. An app file registering a global middleware was erased by the generated auth scaffold registering its own, the app's module was never imported, its registration never ran — and because auth commonly lives in global middleware, a deployed unit answered every authenticated route with a 401 against a clean build log.

  The inspector now also records each `addGlobalMiddleware` file in `middleware.globalFiles`, a plain set that no key collision can corrupt; codegen emits the side-effect imports from it, generates the middleware file when global middleware is a project's only middleware, and asserts against the text it emitted that every such file is imported — naming the files if not, rather than letting the unit deploy without its auth gate.

- dfd7019: Resolve the MCP server instance per log message, and restore the wireAddon
  declaration's source file.
- 1469e73: The app names which of an addon's functions reach MCP

  `wireAddon`'s `mcp` takes a list as well as `true`. `true` still offers every
  function the addon declared `mcp: true`; a list names the tools this deployment
  offers, whether or not the addon declared them, and is typed against the
  function names that addon publishes — a typo is a compile error rather than a
  tool silently missing from the menu.

- Updated dependencies [c842054]
- Updated dependencies [dfd7019]
- Updated dependencies [dfd7019]
- Updated dependencies [9b978e7]
- Updated dependencies [1469e73]
  - @pikku/core@0.12.113

## 0.12.81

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

- Updated dependencies [78237ac]
- Updated dependencies [add56d2]
  - @pikku/core@0.12.111

## 0.12.80

### Patch Changes

- 1c9a55a: Give `pikku dev` and `pikku serve` a database-backed flag store and analytics sink.

  Both followed `agentStorage` and friends everywhere except in being wired: with a
  local database present, `dev` built one for agents, workflows and scopes and left
  feature flags unregistered — which makes every gate resolve open — and analytics
  on the logger fallback. Both are now built from the same `kysely`, and dropped
  with a warning naming `pikku db generate` rather than failing the boot when the
  tables are not there yet.

  The inspector now counts a `featureFlag:` declaration as needing `featureFlags`
  and a `defineAnalyticsEvents` declaration as needing `analyticsService`, the same
  way a declared scope implies `scopeService`. Neither service is ever destructured
  — the runner reaches both out of the singleton services — so without this the
  declaration was invisible to service aggregation and `pikku db generate` wrote no
  tables for either.

- 52eb461: Prune a unit's addon wiring files alongside its addon declarations, so a
  deployment unit no longer imports (and registers) addons whose functions the
  unit filter dropped. `wireAddon` now records the app file that declared it, and
  a file is dropped only when every addon it wires is dropped.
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

- Updated dependencies [1c9a55a]
- Updated dependencies [1c9a55a]
- Updated dependencies [1c9a55a]
  - @pikku/core@0.12.110

## 0.12.79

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

- Updated dependencies [54138b1]
  - @pikku/core@0.12.109

## 0.12.78

### Patch Changes

- d067ac9: Skip the schema-generator retention assertion under `--coverage`. Coverage
  instrumentation keeps per-line counters alive for the life of the run, so the
  heap delta cannot discriminate a retained `ts.Program` from accumulated
  counters, and `Unit Coverage` failed intermittently while `Unit Tests` passed on
  the same commit. Matches the existing guard in `module-runner.test.ts`.

## 0.12.77

### Patch Changes

- 5c236ee: A deployment unit records why it is where it is. `DeploymentUnit` gains `groupedBy` — the `deploy.grouping` rule that put its functions together — and `targetForcedBy` — the `serverlessIncompatible` services that crossed it to `target: 'server'`. Both are absent for the fallback and for a target that was chosen rather than forced, so anything reading a manifest can tell a deliberate `server` unit from a crossed one. `resolveDeployTarget` now shares `incompatibleServicesFor` with the analyzer, so resolving a target and explaining it cannot drift.

## 0.12.76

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

- 9d7a96d: Deprioritise the generated session middleware instead of skipping it

  Two session middlewares were reconciled by having the CLI inspect the app for
  its own `betterAuthSession` / `betterAuthStatelessSession` registration and then
  generate nothing (pikkujs/pikku#754). That silently dropped everything emitted
  alongside — including the `PIKKU_CONSOLE_TOKEN` bearer, so an app that
  customized `mapSession` answered `MissingScopeError` on every `console:*` RPC.

  All three session middlewares now take a `priority`, and the CLI generates its
  registration at `lowest`. An app's own registration defaults to `medium`, so it
  resolves the session first and the generated one short-circuits on its existing
  `if (session) next()`. Nothing is detected and nothing is skipped;
  `state.auth.userStatelessSession` and `state.auth.hasUserSessionMiddleware` are
  gone.

  `betterAuthSession`, `betterAuthStatelessSession` and the session store now also
  carry the organization plugin's `activeOrganizationId` onto `session.orgId`
  without a `mapSession`, and `impersonation.loadUser` defaults to better-auth's
  own `findUserById` — the two things an app most often wrote a whole `mapSession`
  for.

- bb6abc2: The CLI's own code no longer imports the TypeScript compiler API. `collectSurface` moved out of `@pikku/cli` into a new `@pikku/inspector/surface` entry point, and the two smaller compiler needs the CLI had are exposed as `readModuleSpecifiers` and `readTsconfigOutDir`.

  `typescript` drops to a devDependency on `@pikku/cli`. It still arrives transitively through `@pikku/code-edit`, which needs a parser to rewrite your source and is loaded only by `pikku meta apply` and the console's edit RPCs.

- Updated dependencies [4c7a1b5]
  - @pikku/core@0.12.108

## 0.12.75

### Patch Changes

- b28a8c0: An addon's exposed functions get their own deployment unit

  `collectFilterNames` adds the `/rpc/:rpcName` scaffold name to every unit holding an exposed function, so that unit can serve its own `/rpc/<funcName>`. `filterInspectorState` read that same string back as "this unit is the generic dispatcher" and kept every wired addon's declaration for it, so almost every function unit imported each addon's whole package bootstrap — and the node-only modules it reaches.

  No unit retains a wired addon on the strength of a catch-all route any more. Instead the analyzer emits a unit per addon carrying that addon's exposed functions, and the unit serving `/rpc/:rpcName` dispatches to it over a service binding rather than bundling it. Granularity is per addon rather than per function because an addon publishes a single prebuilt bootstrap that registers all of its functions at once.

  `node:child_process` joins `node:fs` as a stubbed builtin: Workers have no implementation of it under any compatibility flag, and it is reached from the console addon's audit tooling.

  `DeploymentUnit` gains `dispatch`, an RPC-name → unit-name map for calls whose target unit isn't the kebab-cased RPC name. `rpc.exposed(name)` falls through to the deployment service for a namespaced name with no local metadata, and Cloudflare function units with a `dependsOn` now get a `deploymentService`, which previously only gateway units had.

- Updated dependencies [b28a8c0]
  - @pikku/core@0.12.107

## 0.12.74

### Patch Changes

- 1becc2d: Publish an MCP tool under its declared `name`

  `pikkuMCPToolFunc`'s config accepts a `name`, and it is the name an AI client
  calls the tool by, but the inspector never read it — the tool was always
  published under whatever the export happened to be called. The declared name
  now keys `toolsMeta`; `pikkuFuncId` is unchanged.

## 0.12.73

### Patch Changes

- 6519c66: Report what each inspector pass did, not only how long it took. `inspect()` now records per-pass work counters on the state (`stats`: files in the program, files reused from the previous program, type/instantiation/symbol counts, CPU and wall time, heap in use), and `pikku all` prints one `[INSPECT]` row per pass under `PIKKU_TIMING`. The codegen benchmark gates on those counts and on live heap per pass instead of on step timings, which swing with the runner, and its fixture now includes an agent so the post-agent re-inspection is actually exercised.
- 5447dba: Keep parsed source files across inspector passes. A re-inspection in `pikku all` used to re-parse and re-bind every file, because the previous `ts.Program` — the thing TypeScript reuses parses from — had to be dropped to free its type checker. The inspector now builds each program through a compiler host with a content-hashed `SourceFile` cache, so a re-inspection parses only what codegen just wrote while holding no checker: on the 500-function benchmark the re-inspection reuses all 908 files, its CPU time falls by a third, and peak heap drops.

## 0.12.72

### Patch Changes

- 202cb72: Refuse a scenario step whose prose opens with its own actor (PKU681). The
  reporter already renders the actor as the sentence's subject, so a step
  authored as `'sam' creates the client` and run as `{ actor: actors.sam }`
  reads "Given sam 'sam' creates the client" — and the hardcoded name desyncs
  the moment the call site changes actor. Only the subject position is refused:
  naming someone else mid-sentence, or an actor keyed after a role noun used as
  a noun ("creates the admin client"), is left alone.

## 0.12.71

### Patch Changes

- 9015400: Derive an addon's required parent services from what its functions actually use.

  An addon's functions are its published surface — a consumer calls them, nothing
  wires them locally — so `usedFunctions` was empty for an addon's own build and no
  function services were ever aggregated. The generated services map came out
  claiming the addon needed nothing beyond the framework defaults, and
  `requiredParentServices` was derived only from the second parameter of
  `pikkuAddonServices`, which names what the factory reads rather than what its
  functions destructure.

  The visible cost was an addon that consumed `kysely` in all fifteen of its
  functions and declared it nowhere: the consuming project was never told to supply
  it, the addon lost it at runtime, and every query failed on the first call. The
  only way out was to list the missing names under `forceRequiredServices`, which
  is a detection escape hatch and was never meant to carry a contract.

  An addon build now aggregates services from every declared function, and treats
  as parent-provided whatever it uses but does not build itself. What the factory
  builds is read from the object literals it returns, minus anything it took off
  the parent bag first — a forwarded service is not a created one, which is how
  `@pikku/addon-admin` returns `scopeService` and friends without claiming to own
  them. Names destructured from the second parameter in the function body, rather
  than in the parameter list, are picked up too.

- 8852a75: Register an agent invoked from a function body in the calling deployment unit.

  `runAgent('houseAssistant', ...)` and `rpc.agent.run('houseAssistant', ...)` resolve against the in-process agent registry, but the deploy analyzer only ever put an agent's registration in its own `agent-*` unit. A function calling one landed in a separate unit whose bootstrap never registered it, so the deployed worker threw `AI agent not found: houseAssistant`.

  The inspector now records a string-literal agent name passed to `runAgent` / `streamAgent` / `rpc.agent.run` / `rpc.agent.stream` in a function body under `agents.invokedAgentsByFile`, mirroring what it already does for `rpc.invoke` targets. The analyzer carries those names on the calling unit as `invokedAgents` and adds the `ai-model` / `ai-storage` service requirements, and per-unit codegen puts the agent — and its tools — into that unit's filter names so its wiring is generated there too. A dynamic (template-literal) agent name is warned about, as it is for `rpc.invoke`.

- Updated dependencies [f4e2e89]
  - @pikku/core@0.12.102

## 0.12.70

### Patch Changes

- d64db40: Prune a filtered-out workflow's file entry, not just its meta.

  `filterInspectorState` deleted a pruned workflow from `workflows.graphMeta` and `workflows.meta` but left it in `workflows.files`, which is what the wiring generator iterates. Per-unit deploy codegen therefore registered every workflow in the project into every unit, and — because a scenario is told apart from an app workflow by `graphMeta[name].source === 'scenario'`, which the same prune had just removed — each scenario was reclassified as an app workflow. That pulled scenario bodies, their steps, and whatever those import into deployed bundles; on Cloudflare a step reading a fixture off disk failed the whole publish with `No such module "node:fs"`.

## 0.12.69

### Patch Changes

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

- Updated dependencies [a0ed1e8]
  - @pikku/core@0.12.100

## 0.12.68

### Patch Changes

- ee9da9e: A `.transform()` in a schema used as a function's `input` now reports PKU491, naming the schema and the path to the transform, instead of surfacing downstream as PKU724 — the bad `#pikku/*` import error.
- Updated dependencies [ee9da9e]
- Updated dependencies [7a15c9c]
- Updated dependencies [ee9da9e]
  - @pikku/core@0.12.99

## 0.12.67

### Patch Changes

- af2b764: **Breaking:** extend the classification sink scan to personal data, as PKU954.
  A project that passes `pikku all --security --fail-on-error` today can fail
  after upgrading, without a line of its own code changing.

  PKU953 already followed a revealed vault secret into a logger, a queue, an
  email, an audit or a webhook. A PII column reaches those same sinks with no
  `.reveal()` to mark the moment — `Pii<T>` is simply the brand the generated row
  types carry — and nothing flagged it.

  It is not the same rule, because PII is not a secret: the question is not
  whether the value is written down, but whether writing it there hands it to
  somebody else. A log is shipped to a third-party aggregator and retained long
  past any consent, and a webhook posts to another server, so both are reported.
  An email is addressed to the data subject, an audit is a row in the operator's
  own database, and a queue payload is consumed by the operator's own worker, so
  none of those are. `private` is never reported at all — it says who may read
  the row, not that recording it is a disclosure.

  The scan is still opt-in behind `pikku all --security` and still reports at
  `error` severity, so the dev server keeps starting and `--fail-on-error` is
  what blocks a build. Where a finding is wrong, an explicit type annotation
  erases the brand (`const email: string = shopper.email`) — but the better fix
  is usually to correct the column's classification in `db/annotations.ts`.

  Also fixes a false positive in the existing PKU953 scan: property-access
  receivers were typed on the way down, and a row type is branded wherever any of
  its columns are, so `user.userId` reported the row's `email`.

- Updated dependencies [8154b1c]
- Updated dependencies [6d9c09c]
- Updated dependencies [239332b]
  - @pikku/core@0.12.97

## 0.12.66

### Patch Changes

- 2f94a0a: Stop `pikku all` failing on a diagnostic its own codegen went on to fix.

  The run inspects several times, because generating the scaffold, the leaf indexes and the type files each changes the source graph the next inspection reads. Every full inspection re-runs every validator, so the newest pass is the complete one — but the logger accumulated diagnostics across all of them, and the build gate failed the run if any pass had ever recorded a critical.

  A project whose system roles grant a scaffold-declared scope (`virtualUser:*`) therefore could not build from clean: the pass taken before the scaffold existed raised PKU124, the pass taken after was clean, and the run failed anyway. Same for PKU951 on a scaffold-declared secret.

  Validation diagnostics are now scoped to the pass that recorded them, so a later pass supersedes an earlier one. Diagnostics reported outside a validation pass — by a generator or a command — are untouched, and a fault every pass reports still fails the run.

- 7eeff81: Record `rpc!.invoke(...)` as an invocation

  `rpc` is optional on the wire, so a caller that knows it is there writes
  `rpc!.invoke('someFunction', …)`. The inspector matched the receiver as a bare
  identifier, but a non-null assertion is a node of its own wrapping that
  identifier, so those call sites were never recorded.

  That is silent rather than loud. An invocation is what puts a function that is
  not `expose: true` into the runtime registry, so the target was left
  unregistered and the dispatch failed with `Function not found` — at run time,
  on a call site that type-checked.

  The generated virtual-user scaffold dispatches exactly this way, which meant
  `executeVirtualUserRun` was never registered: every virtual-user run sat at
  `running` forever with nothing logged, because the scaffold's own
  `.catch(() => {})` swallowed the rejection.

  The receiver is now unwrapped through non-null assertions and parentheses
  before it is matched.

- Updated dependencies [88629af]
- Updated dependencies [f1ccfe3]
  - @pikku/core@0.12.96

## 0.12.65

### Patch Changes

- b5e79c1: Resolve `Config`, `SingletonServices` and `Services` by declaration rather than
  by name.

  Service extraction read `typesLookup` under the hardcoded names the scaffold
  happens to use, but the lookup is keyed by whatever the project named its
  interface. A project that renamed one satisfied every required-type check and
  then resolved to no services at all, surfacing much later as PKU724 or as every
  singleton service turning optional. These now go through the import maps, which
  carry the real name.

  `pikku workflow` carried the same lookup as its fallback when aggregation came
  back empty, so a project with a renamed interface was told
  `WORKFLOW_ORCHESTRATOR_NOT_CONFIGURED` while holding a perfectly good
  `workflowService`.

- Updated dependencies [1cc50ef]
- Updated dependencies [a3deea4]
- Updated dependencies [2a02288]
  - @pikku/core@0.12.95

## 0.12.64

### Patch Changes

- 0b1bf53: Refuse better-auth's `admin()` plugin, and point at `ban()`.

  `admin()` authorizes its endpoints against a `user.role` column while pikku
  authorizes on scopes, so wiring it means running two authorization models and
  projecting one onto the other — coarsely, since any single `admin:users:*` scope
  has to project to `role='admin'` and thereby unlocks every one of its endpoints
  underneath. Pikku dropped that projection when user management moved to
  `@pikku/addon-admin`'s scoped RPCs, so nothing reads the column any more.

  The inspector now throws when `admin()` appears in a `betterAuth({ plugins })`
  array, naming the replacement:

  ```ts
  import { ban } from '@pikku/better-auth'
  betterAuth({ plugins: [ban()] })
  ```

  `ban()` keeps the one capability `admin()` had that pikku cannot supply from
  outside better-auth: the `banned`/`banReason`/`banExpires` columns and the
  session hook that refuses a banned user a session.

  `pikku validate` reports the same thing without a prebuild, and additionally
  warns about the quieter half of the migration — an app that dropped `admin()`
  and never wired `ban()`, which keeps its ban columns and its ban UI while
  silently enforcing nothing.

  Both resolve the plugin's provenance before applying the policy: the entry has
  to be better-auth's `admin`, imported from `better-auth/plugins` — by name, by
  alias or through a namespace — and actually present in the `plugins` array. A
  project's own helper called `admin` passes, and an import left behind after the
  call was removed configures nothing.

- Updated dependencies [0b1bf53]
  - @pikku/core@0.12.94

## 0.12.63

### Patch Changes

- 274cab3: The singleton intersection moves to the leaves that name it, the runtime stops
  creating schema, and `db generate` writes only the runtime tables a project's
  services own

  `WiredSingletonServices` was exported from the generated function leaf so the
  auth leaf could import it. Nothing outside a generated leaf ever names it —
  emit declarations for a project of any size and it appears in none of them —
  so the auth and middleware leaves derive the intersection themselves and the
  function leaf keeps it private. `WiredServices` stays exported: 147 `.d.ts`
  files name it, and unexporting it asks every wired module to name each member
  service through a specifier it does not have.

  `ensurePikkuSchema` is gone. `requirePikkuSchema` replaces it: a service calls
  it at boot, it looks, and it issues no DDL at all. `pikku db generate` writes
  the declaration down as a migration and `pikku db migrate` applies it, and
  those two are now the only way pikku's runtime tables come into existence. A
  service that finds them missing says so and stops, naming both commands.
  Half-present is no longer a distinct case — the remedy is the same migration
  either way. `audit` and `virtual-user` join `pikkuSchemas` as a consequence:
  boot was the only thing that had ever created them.

  `pikku db generate` applied all of `pikkuSchemas`, so a project with no agents,
  no channels and no workflows still had `agent_threads`, `channels` and
  `workflow_runs` written into its migrations, and then carried them forever. A
  schema now names the services that own it, and generation gates on
  `requiredServices` — the set the inspector already builds for service
  tree-shaking. The gate is one-sided: a schema that names no owner is always
  written, because the session and secret stores and the deployment record are
  reached by the runtime itself and nothing in a project's source implies them.
  Declared scopes now imply `scopeService`, which nothing destructures because
  the generated auth layer is what reaches it.

  Drift keeps asking the unscoped question. A table already in a database has to
  stay recognisable as a runtime table after the service that needed it is
  dropped — scoping it there would report those tables as unexplained.

  Every project in this repo that had been relying on boot-time creation now says
  where its tables come from. `createConfig` moves into its own `config.ts` in the
  templates — `pikku db` looks for it there — and the three postgres templates plus
  the workflow verifier declare `postgresUrl` and run `pikku db generate && pikku
db migrate` before the server starts, from the single connection string their
  runtime opens. The e2e harness cannot: its databases are in-memory sqlite built
  inside the services factory, so nothing outside the process can migrate them. It
  applies the schemas it owns with `applyPikkuSchemas` instead — the same DDL, run
  by the one process that has the database.

- Updated dependencies [32616af]
- Updated dependencies [6848cd9]
  - @pikku/core@0.12.89

## 0.12.62

### Patch Changes

- 985b87b: Follow through on the variable `required` → `optional` rename: regenerate the
  core API report and update the inspector's `defineVariable` gating-flag test,
  both of which #1369 left describing the deleted `required` flag.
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

## 0.12.61

### Patch Changes

- ab52d8e: Raise an addon's deploy conflict only where the consuming app wires it. A
  function an addon publishes as `deploy: 'serverless'` while naming one of its
  own services serverless-incompatible previously failed the build of any app
  that merely declared the addon, whether or not that function was used.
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

- 6eef0a0: Bump every dependency to its latest compatible minor/patch across the monorepo.
- 20d8a39: Drop better-auth's `admin()` plugin.

  `admin()` bundles three unrelated things: a `role` column, fifteen HTTP
  endpoints authorized against that column, and the enforcement that stops a
  banned user from getting a session. Pikku only ever wanted the third. The
  endpoints were never reachable directly — each sat behind a pikku function with
  its own `admin:users:*` scope — so all the plugin added was a second gate on a
  column that had to be kept in step with the scopes it duplicated. That sync
  (`syncProjectedAdminRole`, run on every authenticated request) is now gone
  along with the column.

  User administration is implemented against better-auth's internal adapter
  instead, exported from `@pikku/better-auth` so `@pikku/addon-admin` and the
  `scaffold.userAdmin` generator share one implementation:

  ```ts
  import {
    createAuthUser,
    deleteAuthUser,
    revokeAuthUserSessions,
    setAuthUserBanned,
    setAuthUserPassword,
  } from '@pikku/better-auth'
  ```

  Ban keeps its schema and its enforcement, in a plugin that does nothing else:

  ```ts
  import { ban } from '@pikku/better-auth'

  betterAuth({ plugins: [ban()] })
  ```

  `ban()` adds `banned`, `banReason` and `banExpires` to `user`, refuses to create
  a session for a banned user, and lapses an expired ban at the sign-in that would
  otherwise be refused. It makes no authorization decision of its own, so it never
  needs to know about scopes.

  Breaking:

  - Remove `admin()` from your better-auth `plugins`, and add `ban()` if you ban
    users. `pikku db generate` writes the migration; `user.role` and
    `session.impersonatedBy` are no longer declared by anything.
  - `callAdminApi`, `AdminApiHttpWire`, `syncProjectedAdminRole`,
    `projectedAdminRole` and `ADMIN_ROLE_SCOPES` are removed. `ADMIN_SCOPES`,
    `ADMIN_SCOPE_ROOT` and `ADMIN_SCOPE_TREE` are unchanged.
  - The `scaffold.userAdmin` codegen no longer fails without `admin()`. It now
    fails only when there is no better-auth at all, and warns when `ban()` is
    missing — banning is one capability of six, so the other five still generate.
  - The scope on each function is now the whole authorization decision. Anywhere
    that relied on `user.role` as a backstop no longer has one.

- 727671b: Make the public surface an artifact the CLI produces.

  `@pikku/cli` now ships `surface.json`, computed when the CLI is built by
  generating one application and one addon and reading what each `#pikku/*` leaf
  exports, plus a curated `@pikku/core` entry point for people building on the
  ecosystem. Consumers resolve it as `@pikku/cli/surface.json`.

  `pikku all` writes the matching per-project overlay to
  `<outDir>/surface-usage.gen.json`: how often each export is imported and which
  source areas it was seen in. The counting happens inside the sweep the inspector
  already makes over every source file, so a prebuild pays no extra pass.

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

- 20d8a39: Generate the schemas a first build used to leave out.

  A contract type reaches the schema generator only through a file that imports
  it, and for a type exported by nothing but its own function file that file is
  the RPC internal map — which `pikku all` writes _after_ schemas. On a first
  build there is no map to read yet, so those schemas came out missing from a run
  that otherwise succeeded, and the RPC failed with `MissingSchemaError` on its
  first call in a deployment. A second `pikku all` fixed it, which is why this
  only ever bit fresh checkouts and CI.

  `pikku all` now re-inspects and re-generates schemas when the build that just
  wrote the RPC internal map for the first time left contract references
  unresolved — the condition PKU463 already reports. Confined to that build: a
  project whose references are unresolved for some other reason would otherwise
  pay a second inspection on every run for a re-generation that cannot help it.

  `@pikku/inspector` exports `unresolvedSchemaReferences(state)`, the check behind
  PKU463, so the decision can be made without re-deriving it.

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
- 2b57ca8: A persona can name the `app` they sign into, and a browser run takes a url per app (`--app-url <app>=<url>`, or `appUrls` on the environment). Each actor's browser context navigates against its own app's base, so a product that is more than one frontend can be proved in one run — including a scenario that crosses from one app to the other. A run whose personas name an app nobody gave a url for is refused rather than browsing the wrong app's pages.
- 456c88b: Keep an addon function's contract on a route that reaches it through `ref()`, whether or not `.pikku` already exists.

  The input and output types were read off the type checker, which can only see them once the consumer's own RPC map already lists the addon's functions — that is, on the second run. A first, cold generation widened the route's input to the whole `FlattenedRPCMap`, so the same sources produced a different http-map on CI than on a developer's machine, and a client compiled against the good one failed to build against the other. The addon's own metadata says what the contract is either way, and its published declaration file is where those names live.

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

## 0.12.60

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
  - @pikku/core@0.12.84

## 0.12.59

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
- ad63f47: feat(cli): warn before codegen when a linked dependency splits a package's type identity

  `pikku all` now runs the split-type-identity check as a preflight, beside the
  existing `@pikku/core` one, and warns with `PKU719` naming each package, both
  versions and both paths.

  It has to run _before_ the work rather than after it fails. The failure it
  explains is a V8 heap OOM, which aborts the process — `process.on('exit')`,
  `uncaughtException` and `finally` never run, so nothing printed after the fact is
  ever seen. By the time there is a symptom, the only thing that can help is
  already on screen above it. Without this the user sees a codegen step that dies
  of memory pressure with no indication that two copies of one package are the
  reason, and the obvious next move is to raise `--max-old-space-size`, which
  hides it further.

  Warns rather than throws: a skewed linked dependency is a strong signal, not a
  certainty, and refusing to build on a heuristic would break working setups.
  `PIKKU_SKIP_TYPE_IDENTITY_CHECK=1` silences it, matching
  `PIKKU_ALLOW_DUPLICATE_CORE`. It also swallows its own errors — it runs on every
  codegen, so it must never be the reason a build stops.

- Updated dependencies [02c4fe5]
- Updated dependencies [438b776]
- Updated dependencies [438b776]
  - @pikku/core@0.12.83

## 0.12.58

### Patch Changes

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

- Updated dependencies [063f43a]
- Updated dependencies [ce66bf8]
- Updated dependencies [d0307a8]
- Updated dependencies [ce66bf8]
- Updated dependencies [3ad2131]
- Updated dependencies [b930dca]
- Updated dependencies [b95e77d]
- Updated dependencies [fd9d834]
- Updated dependencies [8978fbd]
  - @pikku/core@0.12.82

## 0.12.57

### Patch Changes

- e110c55: Wire `pikkuAIScorer` / `pikkuAIJudge` through the inspector and codegen, and let an agent name the scorers that grade it.

  The inspector reads a scorer's lane off which constructor was called rather than
  off a field, so the two lanes cannot disagree with the code that produced them,
  and refuses a scorer with no name or description — the meta is the only thing
  that names it at runtime. An agent naming a scorer that was never declared is a
  build error (`PKU155`) rather than an agent that quietly grades nothing forever.

  Codegen emits a `ScorerName` union, so `scorers` on an agent is checked against
  the scorers the project actually declares, plus the scorer wirings and meta.
  `pikku validate` now also flags a scorer declared outside a `*.scorer.ts` file,
  for the same reason scenarios have to live in files named for them: a rubric
  buried in an agent definition is one nobody reviews as a rubric.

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

- Updated dependencies [e110c55]
- Updated dependencies [e110c55]
- Updated dependencies [e110c55]
- Updated dependencies [acc8077]
- Updated dependencies [905f737]
- Updated dependencies [3cc6428]
- Updated dependencies [c524adf]
- Updated dependencies [e110c55]
  - @pikku/core@0.12.81

## 0.12.56

### Patch Changes

- 7e60867: Delete exports nothing references

  A sweep of the `@pikku/core` surface for exports with no consumer anywhere in the repo — no package, template, verifier or e2e project imports them: `ExtractFunctionOutput`, `CLICommandDefinition`, `RequestHeaders`, `HTTPFunctionsMeta`, `HTTPWiringMiddleware`, `JsonRpcError`, `TriggerSourceInfo`, `getMCPResources`, `getMCPPrompts`, `onGraphNodeComplete` and `InputRef`.

  Every one was a compatibility promise with nothing on the other end of it. Removing them narrows what 0.13 has to keep stable.

  `isRef` looked like the twelfth, and isn't. It is the type guard that reads what `createRef` writes — the `__isRef` brand marking a graph node input as "substitute another node's output here". Nothing imported it because neither it nor `RefValue` was reachable from any entry point, so the one consumer that needed it, the inspector's graph serializer, had reimplemented the same four conditions privately as `isRefValue` along with its own structural copy of `RefValue`. Deleting `isRef` would have made that duplicate permanent, with the brand's shape asserted in two places free to drift apart.

  So `isRef` and `RefValue` are exported from `@pikku/core/workflow` instead, and the inspector imports them rather than keeping its own copy.

- a879ab3: **Codegen reports a schema it named but never generated (PKU463).** A named
  contract type that is declared but not exported is imported by the virtual
  source file the schema generator compiles, resolves to nothing, and yields no
  schema — while the function meta still carries the name. `pikku all` exited 0
  and the first call to that function failed in a deployment with
  `MissingSchemaError`. The reference is now checked once addon schemas are
  merged, since an addon supplies its own and checking earlier would report every
  one of them as unresolved.
- Updated dependencies [41c1a95]
- Updated dependencies [ce96383]
- Updated dependencies [7e60867]
- Updated dependencies [f8f1244]
- Updated dependencies [dcf20cb]
- Updated dependencies [6512384]
- Updated dependencies [e3b4c14]
- Updated dependencies [efd0ed1]
- Updated dependencies [cba98fb]
- Updated dependencies [ce96383]
- Updated dependencies [f8f1244]
- Updated dependencies [f8f1244]
- Updated dependencies [6e93a35]
- Updated dependencies [6dada45]
  - @pikku/core@0.12.80

## 0.12.55

### Patch Changes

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

- Updated dependencies [e848eb2]
- Updated dependencies [b170489]
- Updated dependencies [ae4e898]
  - @pikku/core@0.12.79

## 0.12.54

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

- 9dddff8: Read schema-qualified annotations, and let a project name its default schema.

  `DbClassificationMap` nests tables under their schema whenever a project sets
  `db.schema`, but `loadAnnotations` read the sidecar as a flat table→column map.
  It therefore took the schema for a table and each table for a column, found no
  recognised fields, and dropped every annotation on the floor — so a project
  could mark a column `secret` and watch it generate as `private`, with no error
  anywhere. The parser now detects the extra level (a column entry's values are
  primitives; a table's are objects) and flattens it, so both shapes load.

  New `db.defaultSchema` drops one schema's qualifier from the generated types:
  with `defaultSchema: 'app'`, `app.user` is queried as `selectFrom('user')` and
  typed as `User` rather than `AppUser`, matching what a project whose
  `search_path` already resolves the schema actually writes. Tables in other
  schemas stay qualified. Where dropping the qualifier would make two tables
  share a name, the table keeps its qualifier and the codegen warns (PKU485)
  rather than letting one silently shadow the other — queries against the loser
  would have typechecked against the wrong columns.

  The generated key is what Kysely puts in the SQL, so this is opt-in and
  separate from `db.schema`: setting it for a schema the connection does not
  resolve gives you queries that compile and then fail to find their table.

- 155528a: The PKU910 sessionless-output diagnostic advised marking a column `@public`, a
  SQL-comment annotation syntax that no longer exists. Column classification is
  sourced solely from the hand-authored `db/annotations.ts`, so the message now
  points there.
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

- Updated dependencies [62ea4cc]
- Updated dependencies [9dddff8]
- Updated dependencies [78b29f0]
  - @pikku/core@0.12.76

## 0.12.53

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

- d041d5b: Let a generated file declare scopes, roles and personas without taking the
  single-declaration slot.

  `defineScope`, `defineSystemRole` and `definePersonas` are one-per-codebase, and
  the CLI generates declarations of its own — `user-admin.gen.ts` ships the whole
  `admin` scope tree. Any project that scaffolded one therefore had two
  declarations and failed codegen with PKU583, and the losing file's scopes were
  dropped from the metadata rather than merged.

  The rule exists to name the one place a person reads from and adds to, and
  nobody adds to a file the next codegen run overwrites. A generated declaration
  is still extracted; it just neither claims the slot nor collides with the app's
  own.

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

- Updated dependencies [32277d5]
- Updated dependencies [ea8aabf]
- Updated dependencies [33e96ab]
- Updated dependencies [fd72e58]
- Updated dependencies [fd72e58]
- Updated dependencies [fd72e58]
- Updated dependencies [894b2f8]
- Updated dependencies [dd19aa7]
- Updated dependencies [50ec500]
  - @pikku/core@0.12.75

## 0.12.52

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

- Updated dependencies [6a307f0]
- Updated dependencies [afef587]
- Updated dependencies [8075f6a]
  - @pikku/core@0.12.74

## 0.12.51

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

## 0.12.50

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

- b89d3b3: Invalidate the TS-schema cache when a type it was built from changes

  The on-disk schema cache was keyed on the synthesized custom-types source, the
  generator options and the inspector version — but not on the types it actually
  resolves. A named type (anything a function declares as its input or output)
  appears in that source only as a name; its definition is read out of a project
  file or a dependency's `.d.ts`. Change the shape without changing the name and
  the key is identical, so pikku serves a schema for a type that no longer looks
  like that, and requests are validated against it.

  The stale schema also outlives `rm -rf .pikku`, because the cache lives in
  `node_modules/.cache/pikku/ts-schemas.json`.

  Codegen now records the files each schema set was derived from, storing their
  mtime and size beside it, and regenerates when any of them moves or disappears.
  The schema program is rooted at the virtual types file, so its source files are
  exactly the transitive closure the schemas depend on. A cache written by an
  earlier version carries no dep list and is treated as stale. The check costs
  about 3ms per cache hit, and also guards the in-process cache, so `pikku dev`
  picks up a type edit without a restart.

- Updated dependencies [384e484]
- Updated dependencies [b5a73fb]
- Updated dependencies [6be5ab0]
  - @pikku/core@0.12.72

## 0.12.49

### Patch Changes

- 426610a: Scenario instrumentation is no longer scaffolded into projects, and no longer deploys.

  `scaffold.scenarios` generated four functions — `pikkuScenarioTakeLiveCoverage`, `pikkuScenarioResetLiveCoverage`, `pikkuScenarioResetStubs`, `pikkuScenarioGetStubCalls` — into the project's own source. As project source they were indistinguishable from application code: registered in the app bootstrap, listed in the app's function and RPC meta, and shipped `expose: true` inside every deployed bundle. Coverage and stub inspection are things you do to a development server; production carried two endpoints that fingerprint the build and one that resets a global tracker, gated only by whether a metadata file happened to sit beside the bundle.

  `pikku dev` now registers the implementations itself, after the app bootstrap. Nothing is generated, nothing is written to the project, and a bundle cannot carry what was never in its bootstrap — `pikku serve` and every deployed unit have no trace of them. The scenario runner reaches them over `/rpc/<name>` exactly as before.

  Also:
  - The inspector ignores these four names wherever it finds them, so a project that has not regenerated — and still has the scaffolded file checked in — stops deploying it immediately. Codegen deletes the retired scaffold on its next run.
  - They no longer count towards a project's function total, so `pikku scenario --coverage` stops reporting four permanently-uncovered functions that were never the project's to cover.
  - The instrumentation no longer carries schemas (there was nothing to validate but one optional string), which drops the `zod` dependency the scaffold silently required of every project that enabled it.
  - They are registered sessionless, so `scaffold.scenarios: true` — as opposed to `'auth'` — now genuinely means "no session required". As a sessioned `pikkuFunc` with `auth: false`, it demanded a session anyway and logged a warning saying so.

- 09973b9: Scenarios, features and steps no longer reach a deployment.

  Steps were already held back from the app bootstrap, so a deployed server never imported a step body. Everything _about_ a scenario still travelled with the application: a `pikkuScenario(...)` is a function, so its name, schemas and hashes sat in the app function meta; the schemas it and its steps validate against sat in the app's `register.gen.ts` — on one project 458 of the 582 registered schemas belonged to tests; its name sat in the internal RPC meta; and because a scenario is _also_ a workflow, the inspector synthesised a `wf-orchestrator-<scenario>` queue worker for each one. The deploy analyzer, which reads inspector state rather than the partitioned codegen output, then read all of it back as application code: a unit per scenario, a `WorkflowDefinition` per scenario, and a real queue per scenario. A 13-scenario suite turned into 13 production queues named after tests, waiting for a provider to create them.

  The existing scenario/app partition is now applied everywhere it was missing. `FunctionRuntimeMeta` gains a `scenario` marker (the counterpart of `scenarioStep`) so a scenario body is recognisable without walking the workflow graph; scenario bodies join their steps on the scenario side of the function-meta and registration split; schemas only a scenario or step needs are written and registered under `.pikku/scenarios/schemas/` and imported by the scenario bootstrap alone; scenario names are dropped from the internal RPC meta; no orchestrator queue worker is synthesised for a scenario; and the deploy analyzer drops both scenario functions and scenario workflows before it decides what a deployment contains.

  The MCP metas are keyed by wiring rather than by function, so a scenario wired as an MCP tool, resource or prompt was the one id that still reached the manifest after the function and workflow filters — as an endpoint on the gateway plus a gateway dependency on a unit that was never emitted. Those ids are now filtered too.

  `scenarioSchemaDirectory` is rejected when it resolves to the same directory as `schemaDirectory`. A schema write owns its directory — it emits `register.gen.ts` and prunes every schema file its own required-set does not name — so sharing one would replace the application register with the scenario-only one and delete the app's schema files, which nothing downstream can detect.

  Nothing changes for `pikku scenario run` — the scenario bootstrap still registers every scenario, feature, step, meta and schema. What changes is that a bundle stops carrying them.

- Updated dependencies [8a2c993]
- Updated dependencies [a261006]
- Updated dependencies [09973b9]
  - @pikku/core@0.12.71

## 0.12.48

### Patch Changes

- 04b8607: Make the unmodellable-for-of diagnostic tell you what is actually wrong. It always blamed the iterable ("its iterable must be a data array"), which was false whenever the real cause was a `workflow.do` nested inside an `if`/`switch` — a DSL fanout body is a flat list of steps with no branch member, so the diagnostic now says so and points at `.filter` or `pikkuWorkflowComplexFunc`. Also stops the same diagnostic firing on a `for-of` that contains no workflow call at all: a loop that only massages locals has no step to lose, so erroring on it was a false positive.
- 7c8f015: Hard-error on a for-of a DSL workflow can't model, instead of silently dropping it.

  A `pikkuWorkflowFunc` (DSL) whose body contained a computed/counting loop — e.g. `for (const i of [...Array(n).keys()])` — used to serialize with **zero steps**: the DSL extractor only models a for-of as a sequential fanout over a data-array identifier/field (`data.items`), so a non-path iterable made `extractSequentialFanout` return null and the extractor dropped the loop _and every `workflow.do` inside it_. The invoked functions then never entered `invokedFunctions`, so they got no `addFunction()` registration and threw `Function not found` at runtime — a silent codegen footgun that bricked every prod sandbox create.

  Now the extractor pushes a validation error naming the offending for-of, so `pikkuWorkflowFunc` reports `INVALID_DSL_WORKFLOW` at codegen. A genuine control-flow/counting loop belongs in `pikkuWorkflowComplexFunc`, which falls back to the basic AST walk that _does_ register loop-invoked functions.

- 5962e51: Give the inspector's program the project's tsconfig path mappings.

  The inspector builds its own TypeScript program rather than reusing the project's, which is what keeps a cold run affordable — but it hand-rolled its compiler options and so had no `paths`. An import the project resolves only through a `paths` entry therefore did not resolve inside the inspector, and the factory the inspected function was passed to came back as `any`. A function whose input type comes from that factory's contextual type — rather than an explicit generic or a named `input:` schema — then recorded no input at all, silently, with no diagnostic.

  `inspect` takes a new `tsconfig` option (the CLI passes `config.tsconfig`, including on a setup-only run, where `schemaConfig` is absent). Only resolution keys are copied across — `baseUrl`, `paths`, `rootDirs`, `pathsBasePath`. Type-inference options such as `strict` deliberately stay the inspector's own, because changing those would change the types it records.

  This was latent rather than live: the generic path reads type _nodes_, the schema path reads an identifier, output types come from the handler body, and JSON schemas are generated by a separate tsconfig-aware program — so nothing in the tree reached the contextual-type fallback. Regenerating the e2e project and the `functions` template produces byte-identical output.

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

- a436645: Redesign the console's scenarios screen as living documentation of a project's BDD features.

  The inspector now statically extracts `pikkuFeature` declarations — name, description, tags, the scenarios each one groups (including `{ scenario, data }` examples), and whether it declares `before`/`after` — and the CLI writes them to `<outDir>/scenarios/features.gen.json`, which `MetaService.getFeaturesMeta()` reads and the console addon returns from `getAllMeta`.

  The scenarios page reads that back as a document: features on the left, and on the right the selected feature's scenarios, each rendered as the given/when/then ladder of prose its author actually wrote, with repeats shown as `for each x in xs`, `Examples:` tables for parameterised entries, skip reasons stated rather than hidden, and each scenario's cast of personas inline. The Flows/Personas segmented control is gone; tags filter the document the same way `pikku scenario run --tags` filters a run.

- 47478a4: Let a scenario declare why it is held out of a default run.

  `pikkuScenario({ skip: 'why' })` keeps the scenario in the plan and reports it as `SKIP <name> (<reason>)` on the ladder, instead of the alternatives available until now: deleting it, commenting it out, or leaving it red. Naming it directly with `--flows` clears the quarantine and runs it; selecting the feature it belongs to does not, because a feature is a group and running the group should not silently drag a quarantined member in.

  The run report's `skipped` list now carries a reason per scenario rather than assuming `--no-browser`, so a browser scenario held back on a machine with no browser reads differently from one the project quarantined itself.

  `@pikku/console` gains a test id on the addon detail page's Setup tab, which was previously only reachable through its translated label.

- 2434f1b: Fix two silent losses in scenario step extraction.

  Destructuring a scenario step result (`const { threadId } = await scenario.given(...)`) dropped the
  step from the graph without a diagnostic — the step stayed fully typed and present in the step map,
  then failed at runtime with `Function not found`. It now reports PKU679, like every other step form
  the DSL cannot model.

  A constant referenced as step input (`{ resourceId: RESOURCE_ID }`) was serialized as
  `{ $ref: 'trigger', path: 'RESOURCE_ID' }` — a read of a trigger field that does not exist. A `const`
  with a literal initializer is now inlined as that literal.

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

- Updated dependencies [539ee0b]
- Updated dependencies [a1a6816]
- Updated dependencies [dc3e11e]
- Updated dependencies [24da616]
- Updated dependencies [04bfe3f]
- Updated dependencies [5962e51]
- Updated dependencies [5962e51]
- Updated dependencies [cd6453c]
- Updated dependencies [a436645]
- Updated dependencies [46cf63e]
- Updated dependencies [9e666bc]
- Updated dependencies [1c841d8]
- Updated dependencies [47478a4]
- Updated dependencies [9e666bc]
- Updated dependencies [5962e51]
- Updated dependencies [5962e51]
- Updated dependencies [61b9bf8]
  - @pikku/core@0.12.70

## 0.12.47

### Patch Changes

- 91077ff: The auth factory's services are read from the auth definition, not from the handler generated out of it.

  `pikkuBetterAuth((services) => ...)`'s destructured services are what `authorize` and the session callbacks actually use, and they reach the generated services map by being stamped onto the auth handler's function meta. On the first run in a clean checkout that handler's file has not been written yet — so there is nothing to stamp, nothing to aggregate, and the map comes out marking those services unused. Run it a second time, with the file now on disk, and it says the opposite.

  The consequence is not cosmetic: `RequiredSingletonServices` is built from that map, so a clean build types the services as optional and tree-shakes them out of the deployed auth worker — the exact failure the stamping exists to prevent, reintroduced by the one case where it cannot run. A CI checkout is always the first run.

  The definition is inspected from hand-written source on every pass, so its services are now folded into the required set directly. A clean build and an incremental one give the same answer.

## 0.12.46

### Patch Changes

- a8f9a7d: Distinguish an unresolvable schema type from an unsupported schema library.

  Both failures shared one message, so a plain `z.object({...})` whose type TypeScript
  could not resolve — a file outside tsconfig `include`, or a generated file such as
  `.pikku/db/zod.gen.ts` that had not been written yet — was reported as
  "Ensure your schema is imported from a supported validation library". The schema is
  dropped either way (`inputSchemaName: null`, no generated schema file), so the message
  is the only signal that a function has silently lost its input contract, and that
  advice is unactionable when the schema already is zod.

- eaabcbf: fix(inspector): don't reject plain destructuring in DSL workflows

  `extractDestructuredDeclaration` reported "Destructuring a step result is not
  supported in DSL workflows" for EVERY destructuring statement whose initializer
  wasn't `await Promise.all([...])` — including ordinary local bindings that
  involve no step at all, such as `const { runId } = input`.

  Destructuring the workflow's own input is the single most idiomatic line in a
  DSL workflow, so this rejected working workflows wholesale under a message
  about step results that named nothing the author had written.

  The diagnostic now fires only when the destructured initializer really is a
  step (`await workflow.do(...)`, a parallel group, or a parallel fanout).
  Anything else passes through as a non-step, exactly as the identifier path
  already does for `const x = someLocal`.

- Updated dependencies [f11675f]
  - @pikku/core@0.12.68

## 0.12.45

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

- Updated dependencies [ae4f59a]
  - @pikku/core@0.12.67

## 0.12.44

### Patch Changes

- 1a86d3f: Stop silently dropping DSL workflow constructs during extraction.

  Four constructs produced a wrong workflow graph with no diagnostic:
  - A property access on the fanout item (`users.map((u) => workflow.do(..., { userId: u.id }))`)
    was dropped from the step's inputs — `extractInputSource` resolved property
    access against the input param and output variables but not loop variables.
  - `const [org, user] = await Promise.all([...])` dropped **both** steps, because
    extraction bailed on any non-identifier binding name before reaching the
    `Promise.all` branch. Array destructuring now binds each name to its matching
    child step's output.
  - A brace-less `for (const x of xs) await workflow.do(...)` dropped the entire
    loop, since only block bodies were walked.
  - Object destructuring of a step result and multi-declarator statements now
    report a diagnostic instead of vanishing.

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

- 1a86d3f: Keep a numeric `retryDelay` numeric through the graph round-trip. The serialized
  graph typed it as `string` and the DSL→graph conversion called `.toString()`, so
  `retryDelay: 500` regenerated as `retryDelay: '500'` — a different value to the
  runtime, which parses strings as durations.
- 1a86d3f: Stop silently dropping switch cases and spread returns from workflow graphs.
  - A fall-through case (`case 'a': case 'b': ...`) recorded only the last value.
    A run entering on `'a'` therefore appeared to match no case at all. Empty
    clauses now carry through to the entry they fall into — the next non-empty
    case, otherwise `default`, otherwise the switch exit.
  - `return { ...r, extra: 1 }` produced a return node listing only `extra`, so
    the graph claimed an output shape the workflow does not have, with no
    diagnostic. `return r` produced no return node at all. `ReturnStepMeta` now
    records a `spread` list, and the regenerated code emits it.

- 1a86d3f: Stop deleting code when regenerating a DSL workflow from its graph.

  Regenerating a workflow (as the console's graph editor does) silently dropped
  steps:
  - Only the **first** step of an `if` arm survived. The walk stopped via a
    heuristic that tested whether the next node id contained `_then_`/`_else_`,
    but node ids are step names, so it never matched. Branch and switch bodies now
    walk the `next` chain up to an explicit exit boundary — the enclosing flow
    node's own `next`.
  - Switch cases emitted only their entry node, never walking `next` at all.
  - Every step was renamed to `Call <rpcName>`, because the graph conversion never
    wrote `stepName` onto the node. Step names are the durable replay cache key,
    so a round-trip silently invalidated in-flight runs.
  - `workflow.suspend()` had no graph node, yet the preceding step's `next` still
    pointed at its id — traversal dead-ended there and every following step was
    deleted. `suspend` is now a real flow node, and both `suspend` and `approval`
    have deserializer cases.
  - Numeric and boolean `switch` case values were emitted quoted (`case '1':`),
    so the case could never match. Step names and reasons containing a quote are
    now escaped.

  Also fixed in the same pass:
  - `const [org, user] = await Promise.all([...])` regenerated as a bare
    `await Promise.all([...])`, leaving both names unbound.
  - A step result assigned inside a branch was re-declared with `const` inside
    that branch, so any later reference was out of scope. Hoisting analysis was
    keyed off the same dead node-id heuristic and never fired.
  - A top-level step whose _name_ contained `_case`, `_item_`, `_then_`,
    `_else_`, `_child_` or `_default_` was silently deleted, because node ids are
    step names and were matched against those structural substrings. Ownership is
    now read from the parent constructs themselves.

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
- 314ace3: Cut the schema generator's ts.Program cost — the dominant contributor to `pikku all` memory and time.

  Two independent fixes: the program is now scoped to the virtual file's import
  closure (870 source files instead of the whole tsconfig's 2572), and it is
  released once schemas are generated instead of being pinned at module scope for
  the life of the process. On a 279-function tree this cuts cold codegen ~20% and
  in-pass live heap ~21%, with byte-identical schema output.

- 3d76f51: Add an optional `docsUrl` to `wireSecret`, `wireVariable`, and `wireCredential`, so a console or deploy UI reporting a missing value can link the user to where they obtain it instead of showing a bare identifier.
- Updated dependencies [1a86d3f]
- Updated dependencies [1a86d3f]
- Updated dependencies [1a86d3f]
- Updated dependencies [1a86d3f]
- Updated dependencies [1a86d3f]
- Updated dependencies [1a86d3f]
- Updated dependencies [3d76f51]
  - @pikku/core@0.12.65

## 0.12.43

### Patch Changes

- c478794: Simplify authorization to be session + function based (#972). Permissions are now function-scoped only: global permissions AND together, a function's own permissions OR together, and the two are independent gates that both must pass — a broad global can no longer satisfy an admin-only function. Removed wire-, tag-, and HTTP-route-level permissions (`addTagPermission`, `addHTTPPermission`, wire-level `permissions` on HTTP/channel/MCP wirings). Tags are now organizational only. `auth` (session presence) and tag/HTTP middleware are unchanged.
- b714fd4: Merge an addon's credential meta into the consuming app during inspection, the
  same way addon secrets and variables are already merged. Without this, a
  credential declared by an addon (e.g. an OAuth2 integration) never reached the
  app's `CREDENTIAL_OAUTH2_CONFIGS`, so the `credential-oauth` provider and the
  credential service could not resolve it — the addon's Connect flow and status
  silently no-op'd. Addon credentials are added as fallbacks: an app-declared
  credential of the same name still wins.
- cb079cc: `pikkuAIAgent` gains a `workflows: []` capability: a referenced workflow is exposed to the LLM as a tool that runs inline and returns its output.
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

- ca0d14f: Apply `credentialOverrides` when merging an addon's credentials into the consuming app, mirroring the existing `secretOverrides`/`variableOverrides` handling. Previously the credentials merge ignored overrides and always registered the addon's logical credential name, so a second instance of the same package (`wireAddon` with a `credentialOverrides` map) failed `validateCredentialOverrides` and both instances shared one OAuth provider. Now each override's resolved name is provisioned as its own credential — and since the credential name doubles as the better-auth providerId, two instances surface two distinct providers instead of a shared account pool.
- 13474a6: feat: propagate an addon's declared scopes to the host

  An addon can now declare scopes with `wireScope`, and a host that wires it picks
  them up: they merge into the host's `ScopeId` union and its declared set, so a
  host function can require an addon scope and the `pikku_scopes` foreign key
  accepts granting one. This mirrors how addon secrets and variables are loaded.

  The generated `pikku-scopes.gen.ts` now imports its metadata sidecar and derives
  `SCOPES` from it, rather than inlining the list. TypeScript only emits a `.json`
  into the build output when something imports it, and an addon publishes only
  that output — without the import, an addon's scopes never reached a host.

- cb079cc: `pikkuWorkflowGraph` nodes accept an optional `notes?: string` and the graph an optional `notes?: string[]`; notes are documentation only and excluded from `graphHash`.
- cb079cc: Fix two corpus type-check failures: n8n `graph:sort`/`graph:summarize` enum rows now emit `as const`, and the inspector's `sanitizeTypeName` prefixes an underscore when a name starts with a digit.
- 8601505: Make `wireCredential` the single source of truth for an addon's OAuth2 config: `pikku-credentials.gen.ts` exports `CREDENTIAL_OAUTH2_CONFIGS`, generated services import from it, the OpenAPI importer emits a `wireCredential`, and the inspector now extracts `oauth2.additionalParams`.
- 70fa400: Add outgoing webhooks — `webhookService.send()` enqueues signed deliveries onto a retrying queue, `@pikku/kysely`'s `KyselyWebhookService` persists per-attempt delivery history, and `@pikku/console` gains a read-only `/webhooks` page; also caches resolved secrets in `TypedSecretService` and registers inline-`func` metadata for queue/scheduler/trigger/gateway wirings.
- 3c75366: Key `secretOverrides`/`variableOverrides` on the secretId/variableId (the string the addon actually reads by — its typed map is keyed by id, e.g. `getSecret('MAILGUN_CREDENTIALS')`), not the logical meta name. The runtime aliaser already keys on the id, but the inspector merge + validation keyed on the logical name, so a correctly-keyed override failed validation and never provisioned its target whenever an addon's logical name differed from its id (the common case — `mailgun`/`MAILGUN_CREDENTIALS`). The existing test masked it by using a secret whose name equalled its id. The merge now resolves and provisions by id (with a name-fallback for older meta), validation checks ids, and the console install codegen generates overrides keyed by id.
- 7b2ea23: `wireAddon` can install one addon package as multiple named instances, each with its own per-instance singleton services and `secretOverrides`/`variableOverrides`/`credentialOverrides` that alias logical names to real project secrets/variables/credentials.
- 13474a6: Extract `wireScope` declarations and validate scope references.

  Functions referencing a scope that no `wireScope` declares now fail the build
  with an `INVALID_VALUE` critical listing the available scopes, so a typo like
  `admin:invoice:create` is caught at codegen rather than at runtime.

  `wireScope` declarations wrapped in a cast (`as const`, `as any`) are unwrapped
  before extraction rather than being silently skipped.

- d2a6eea: Add `wireRemoteAddon` — consume a hosted addon's `remote: true` RPCs transparently over HTTP, with the addon installed as a devDependency (types only). `rpc('ns:fn', input)` dispatches to the host's `/remote/rpc/:rpcName`, authenticating as a client with a token bound from a local source (`{ credentialId }` per-user, `{ secretId }` platform, or a custom `resolve()`), or omitted for a public surface. This is any-machine → hosted-library client auth, distinct from the trusted mesh (`PIKKU_REMOTE_SECRET`). A new `.remote.gen.d.ts` RPC map exposes only the `remote: true` surface to consumers. `pikku` verify errors if a `wireRemoteAddon` package is a production dependency (or missing) instead of a devDependency, and if a bound `credentialId`/`secretId` isn't wired.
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

## 0.12.42

### Patch Changes

- 854c342: Fix workspace addon integration: exclude nested pikku projects from inspection (prevents "More than one CoreUserSession/CoreConfig found" when a workspace addon is linked), widen the generated addon service `call()` data param to `unknown` so schema-less function inputs compile, and add `@pikku/inspector` + `@standard-schema/spec` to the generated addon devDependencies so its `.pikku` gen files typecheck.

## 0.12.41

### Patch Changes

- bb65430: Fail codegen with a clear error when the installed `@pikku/core` violates the CLI's peer range (PKU718).

  Some package managers (bun, yarn) install straight past an unsatisfied `peerDependencies` range instead of failing, so `@pikku/cli` could end up next to a `@pikku/core` outside the range it declares — and the only symptom was a cryptic missing-export crash deep in codegen or at runtime (e.g. `The requested module '@pikku/core/dev' does not provide an export named 'reloadGeneratedMeta'`).

  The existing preflight that catches a _split_ core (two installed versions, `PKU717`) now also validates the _single_ installed core's version against the CLI's own `@pikku/core` peer range, and fails with the exact versions and the fix (`@pikku/cli` and `@pikku/core` move together — bump both to the same release, update any overrides/resolutions pins, reinstall). Set `PIKKU_ALLOW_CORE_SKEW=1` to downgrade the failure to a warning if you have verified the installed pair is compatible, mirroring `PIKKU_ALLOW_DUPLICATE_CORE`.

- 982d3f5: Webhook gateway routes are now fully compiled instead of runtime-registered. The inspector projects `wireGateway` into the generated HTTP and function meta (deterministic `gateway__<name>__post`/`__verify` ids), and the gateway runner no longer mutates meta state at runtime — it only registers the handler implementations at module load, like every other wire. Previously the runtime-only meta was invisible to codegen and the dev-server meta reload wiped it, 500ing every gateway request.

  Also fixes the GET verification echo: string challenges return as a raw body (platforms compare byte-for-byte; the old JSON quoting failed Meta's check), object responses stay JSON, and failed verification now throws `UnauthorizedError` (401) instead of returning 200 with an error body.

- Updated dependencies [982d3f5]
  - @pikku/core@0.12.61

## 0.12.40

### Patch Changes

- 1f3f510: Warn when a Pikku function body performs a runtime dynamic `import(...)`.

  The inspector now flags any `pikkuFunc`/`pikkuSessionlessFunc` (and friends) whose handler body contains a dynamic `import(...)` call — including nested callbacks — with the new `PKU498` diagnostic. Function bodies run on every invocation, so a dynamic import there adds per-call latency and defeats bundling/tree-shaking; the import belongs at the top of the module or in your services/`wireServices` setup instead.

  Type-only positions like `import('x').Foo` are not flagged. The rule defaults to `warn` — a printed yellow warning that does not fail the build — and is configurable via `lint.functionDynamicImport` in `pikku.config.json` (`'off'` to silence, `'error'` to make it a hard build failure), matching the existing `servicesNotDestructured`/`wiresNotDestructured` lints.

- Updated dependencies [1f3f510]
  - @pikku/core@0.12.59

## 0.12.39

### Patch Changes

- 4f92e6f: `pikku db` schema-codegen warnings are now coded diagnostics routed through the CLI logger instead of raw `console.warn`, so they participate in the existing `--fail-on-warn` gate.

  Each warning now carries a PKU code and `warn` severity: `PKU481` (JSON/JSONB column with no concrete `tsType`, degrading to `unknown`), `PKU480` (column named like a date/bool but whose DB type contradicts it), and `PKU482` (a `format` annotation ignored on a non-string column). Running `pikku db migrate --fail-on-warn` (e.g. in CI) now turns these into a hard failure, forcing the `db/annotations.ts` entry — closing the loophole where an untyped jsonb column silently degrades type-safety. Default behaviour is unchanged: the warnings still print, and only fail the build when `--fail-on-warn` is set.

- daec082: Drop Node 22 support — the minimum supported runtime is now Node 24 (LTS).

  Node 22 deadlocks `pikku dev` at `loadUserBootstrap` (tsx `register()` + `require(esm)` cycle handling on node 22.12+), and Node 20 is already below our floor. The `engines.node` requirement is raised to `>=24` across all packages, matching `.nvmrc` and the CI test matrix. Closes #751.

- ad26273: Remove 16 dormant `ErrorCode` enum entries that were defined but never emitted anywhere in the framework. These were placeholder registrations that were never wired to a diagnostic, or codes whose emission sites were removed in later refactors (e.g. `PKU901`, `PKU431`). A whole-repo audit found zero emission sites — no user could ever see them — so they only cluttered the registry and demanded docs pages for errors that cannot occur.

  Removed: `PKU300`, `PKU426`, `PKU427`, `PKU431`, `PKU488`, `PKU529`, `PKU568`, `PKU685`, `PKU715`, `PKU736`, `PKU787`, `PKU835`, `PKU836`, `PKU901`, `PKU937`, `PKU975`.

  A new guard test (`error-codes-emitted.test.ts`) fails if any `ErrorCode` value has no `ErrorCode.<NAME>` or raw `PKU###` reference in the source, so dead entries can't silently accumulate again.

- Updated dependencies [7b17b14]
- Updated dependencies [daec082]
- Updated dependencies [e0fd352]
  - @pikku/core@0.12.58

## 0.12.38

### Patch Changes

- 66f3dae: Move `@pikku/core` from `dependencies` to `peerDependencies` in the last packages that still declared it as a regular dependency.

  `@pikku/core` holds a single `pikkuState` registry and must resolve to exactly one copy at runtime — every wiring (workflows, RPCs, queue workers, middleware) registers into the copy it imports, and the runner reads the copy it imports. 35 packages already declare core as a peer for this reason; these six were the stragglers. Because they carried a regular `@pikku/core` dependency, bumping any one of them could leave a second, older core locked in a consumer's tree, splitting the registry so wirings silently fail to resolve (surfaced as `[PKU717] Multiple @pikku/core versions installed`).

  Making core a peer everywhere means the consuming app provides the one copy (the react/react-dom singleton pattern), so duplication is structurally impossible. `@pikku/core` is also kept as a devDependency in each package so it still builds/typechecks standalone.

  Backward-compatible for consumers that already list `@pikku/core` directly (every template does). A consumer that only pulled core transitively now gets a loud install-time peer warning instead of a silent runtime split — strictly better.

- Updated dependencies [ded4f90]
  - @pikku/core@0.12.54

## 0.12.37

### Patch Changes

- efb0406: Add in-process V8 precise coverage (`pikku dev --coverage` / `pikku serve --coverage`) with per-scenario attribution.
  - `@pikku/core`: new `V8CoverageService` (node:inspector precise coverage with snapshot + reset), exposed as the optional `coverageService` singleton service.
  - `@pikku/inspector`: function meta now records `bodyStart`/`bodyEnd` body spans (verbose meta only) so coverage can be mapped without a runtime TypeScript dependency.
  - `@pikku/cli`: `--coverage` on `pikku dev` and `pikku serve` starts the collector in-process; `pikku scenario run --coverage` resets/snapshots the server between flows and writes `.pikku/coverage/scenario-coverage.json` with per-scenario function coverage.
  - `@pikku/addon-console`: new exposed `takeLiveCoverage` / `resetLiveCoverage` RPCs; V8 ranges are mapped through inline source maps to original TypeScript lines (offset-based, so esbuild/tsx single-line output keeps full resolution).

- Updated dependencies [efb0406]
- Updated dependencies [fe4f5ca]
  - @pikku/core@0.12.53

## 0.12.36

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

- 472a349: Rename the userflow concept to scenario (#862). `pikkuUserFlow` becomes `pikkuScenario`, `pikku userflow run/list` becomes `pikku scenario run/list`, the workflow meta flag `userFlow` becomes `scenario`, actor types are now `ScenarioActor`/`ScenarioActors`/`ScenarioActorConfig` (`createHttpScenarioActors`), pikku.config.json's `userFlows` key becomes `scenarios`, the generated actors file is `pikku-scenario-actors.gen.ts` (`createScenarioActors`), the actor sign-in secret env var is `SCENARIO_ACTOR_SECRET`, and the console's User Flows view is now Scenarios.
- Updated dependencies [61c9ce9]
- Updated dependencies [f1f39f8]
- Updated dependencies [c45e98d]
- Updated dependencies [472a349]
  - @pikku/core@0.12.52

## 0.12.35

### Patch Changes

- 7ebea62: Tree-shake addon registrations in filtered inspector states (per-unit deploy codegen).
  - `filterInspectorState` drops an addon's `wireAddonDeclarations`/`usedAddons` unless something kept actually references it (kept wiring targeting `namespace:*`, kept agent/MCP tool, or a body-level `rpc.invoke('namespace:*')` from a file that still contains a kept function). The generated per-unit bootstrap no longer imports unused addon package bootstraps — previously every deploy unit registered every addon's entire function surface, which pulled dev-only code (e.g. `@pikku/addon-console`'s static `node:fs` imports) into Cloudflare Worker bundles and failed upload with `No such module "node:fs"`.
  - Body-level `rpc.invoke()` targets are now tracked per source file (`rpc.invokedFunctionsByFile`) so wiring-level `ref()` targets no longer pin an addon into every unit.
  - `aggregateRequiredServices` computes addon parent services per used addon function (from the addon's shipped per-function `services` meta) instead of blanket-adding `addonRequiredParentServices` — and matches namespaced ids only, so bare project function names colliding with addon function names no longer force the blanket.
  - Addon builds keep per-function `services` in the shipped `pikku-functions-meta.gen.json` so parent projects can do the above; addons built before this fall back to the blanket.
  - HTTP route meta records `refTarget` for `ref('namespace:fn')`-wired routes, so per-unit filtering keeps the addon registration (and only that function's services) when the route deploys.

- Updated dependencies [7ebea62]
- Updated dependencies [e57dd65]
  - @pikku/core@0.12.51

## 0.12.34

### Patch Changes

- 92bd643: User flows in the console: workflow graph extraction now captures
  `workflow.expectEventually` steps and per-step actor names (`{ actor:
actors.x }`), workflow meta carries `actors`/`title` into the serialized
  graph, the CLI emits `user-flow-actors.gen.json` for the new
  `MetaService.getUserFlowActorsMeta()`, and the console Workflows page gains a
  Workflows / User Flows / Personas toggle. Also fixes complex-workflow graphs
  being clobbered by a duplicate basic-extraction pass after successful DSL
  extraction.
- Updated dependencies [35a9bab]
- Updated dependencies [92bd643]
  - @pikku/core@0.12.50

## 0.12.33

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

- Updated dependencies [4c17f7e]
  - @pikku/core@0.12.49

## 0.12.32

### Patch Changes

- 8dfddc3: pikkuUserFlow: user flows as workflows. A complex workflow whose steps can run
  as actors over the real transport — `workflow.do(step, rpc, data, { actor:
actors.yasser })` — plus `workflow.expectEventually(...)` for polling async
  effects. Actor steps never queue and never dispatch internally, so auth
  middleware/permissions are exercised end-to-end; flows double as e2e tests and
  staged/production health checks. Ships UserFlowActor types +
  createHttpUserFlowActors (lazy sign-in via `/auth/sign-in/actor` with a
  server-held secret), inspector source `'user-flow'`, and a console badge.
- Updated dependencies [5f2c566]
- Updated dependencies [8dfddc3]
  - @pikku/core@0.12.48

## 0.12.31

### Patch Changes

- 029fe2c: Fail `pikku all` when more than one `@pikku/core` version is installed. A split
  `@pikku/core` produces two separate `pikkuState` registries at runtime, so wirings
  (workflows, RPCs, queue workers, middleware) register into one copy while the runner
  reads the other and they silently fail to resolve (e.g. `WorkflowNotFoundError` for a
  workflow that is clearly registered). The preflight scans the project's `node_modules`,
  and errors (`PKU717`) with the offending versions/paths. Override with
  `PIKKU_ALLOW_DUPLICATE_CORE=1` to downgrade to a warning.
- Updated dependencies [e9a778f]
  - @pikku/core@0.12.45

## 0.12.30

### Patch Changes

- 41ce2cb: Upgrade to TypeScript 6 and raise the minimum Node.js version to 22.

  All packages now build against `typescript@^6.0.3` and declare `engines.node >= 22`. Internal tooling (`ts-json-schema-generator`, `zod-to-ts`) was bumped to TypeScript 6-compatible releases.

- Updated dependencies [41ce2cb]
  - @pikku/core@0.12.44

## 0.12.29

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

- Updated dependencies [7b5b10a]
  - @pikku/core@0.12.42

## 0.12.28

### Patch Changes

- 66d43d1: Add `deploy.defaultTarget` to `pikku.config.json` to override the default deploy target ('serverless') for functions without an explicit `deploy` flag.
- a8c9e6d: feat(inspector): add PKU940 — block type casts on rpc.invoke() calls

  The inspector now emits a critical PKU940 error when `rpc.invoke()` is called
  with an `as` cast on an argument (`rpc.invoke('fn', data as any)`) or when its
  result is cast (`rpc.invoke('fn', data) as any`). Both patterns defeat Pikku's
  generated type safety and are rejected at build time.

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

- Updated dependencies [ba1ab08]
  - @pikku/core@0.12.40

## 0.12.27

### Patch Changes

- 41ff485: fix(inspector): register functions in a dedicated pass before wiring resolution

  The deterministic-codegen change sorted `program.getSourceFiles()` so generated
  output is byte-identical across runs. But function registration (`addFunctions`)
  ran in the same sweep as wiring resolution (`visitRoutes`), so once traversal
  became alphabetical, a wiring file could be visited before the file that defines
  the function it references — e.g. an addon contract (`hello.contracts.ts`)
  before `hello.functions.ts` — producing a spurious `PKU559` ("No function
  metadata found for channel handler").

  Function registration now runs in its own pass (`visitFunctions`) over the
  sorted files, completing before any transport/wiring resolution, so resolution
  no longer depends on source-file order. Also sort the `register.gen.ts` schema
  imports (driven by a `Set`) so that file is stable too, and opt the PII-check
  tests into the now-opt-in classification scan.

- d2078c8: fix(inspector): make codegen output deterministic across runs

  Two sources of non-reproducible `pikku all` output are fixed:
  1. **Random placeholder ids.** Anonymous/unnamed functions and inline (non-exported) permissions were given a `__temp_${randomUUID()}` id, so a referenced-but-not-exported `pikkuPermission` const (e.g. `permissions: { admin: [requiresPlatformAdmin] }`) produced a fresh UUID in the generated meta on every run. The placeholder is now derived deterministically from the call expression's source location (relative path + start offset), still `__temp_`-prefixed so downstream name resolution is unchanged.
  2. **Unstable file-traversal order.** The two inspector sweeps iterated `program.getSourceFiles()` in glob + import-graph order, which varies run to run, so meta keys (and anything serialized in insertion order) were emitted in a different order each time — making a plain `git diff` of generated files look like functions were appearing/vanishing when the set was identical. Source files are now sorted by file name before the sweeps.

  Net effect: byte-identical generated output across repeated runs with no source changes (verified across the full `.pikku` tree of a 331-function project).

- e6fd12b: perf(inspector,cli): persist generated TS schemas to disk across runs

  `generateAllSchemas` already cached its `ts-json-schema-generator` output
  in-memory (keyed by the generated custom-types content), so the 2nd and 3rd
  inspector passes within a single `pikku all` were near-free. But the cache
  never survived the process, so every fresh `pikku all` paid the full cold cost
  of building a second TS program + running ts-json-schema-generator — on a
  331-function project that's ~2.2s, the single largest line item of a run.

  The cache is now also persisted to disk (`node_modules/.cache/pikku/ts-schemas.json`,
  gitignored by convention), keyed by a hash of the custom-types content plus the
  generator options that affect output. A warm `pikku all` whose function types
  are unchanged loads the schemas from disk and skips schema generation entirely;
  the cold first pass drops by ~3.4s in practice (it also primes the in-memory
  cache for the re-inspect passes). Zod schemas are still regenerated every run
  (already ~1ms each). Output is byte-identical to a cold run (verified across the
  full generated tree). The key is derived from the same content the in-memory
  cache uses, so any type change busts it. It also folds in the `@pikku/inspector`
  package version, so upgrading the inspector (the channel a schema-format change
  ships through) auto-invalidates every cache; `SCHEMA_CACHE_VERSION` remains a
  manual lever for in-development format changes between releases.

  Opt-out: omit `schemaConfig.cacheDir` (the CLI sets it by default).

- 244d892: perf(cli,inspector): make the data-classification scan opt-in (`pikku all --security`)

  `pikku all` was spending the bulk of its wall-clock on the data-classification
  leak check. For every function, on every inspector pass, it called
  `checker.getReturnTypeOfSignature` to infer the handler's return type and scan it
  for `Private`/`Pii`/`Secret` brands — the single most expensive type-checker
  operation. On a 331-function project that was ~7.3s (≈half the total), repeated
  across all three inspector passes, even though the scan only emits diagnostics
  and never affects generated output.

  The scan is a security lint, not codegen, so it's now **off by default** and gated
  behind a new `--security` flag (or `security: true` in the config). A plain
  `pikku all` skips return-type inference entirely; run `pikku all --security`
  (optionally with `--fail-on-error`) in CI/pre-deploy to enforce it. On the
  331-function project this cut `pikku all` from ~15.3s to ~9.6s.

  Also: the `all` command now reads back the run's recorded per-step durations and,
  under `PIKKU_TIMING=1`, prints a slowest-first timing table — making it easy to
  see where codegen time goes without adding any hot-path instrumentation.

- 940c253: Populate `plannedSteps` and `deterministic` on serialized DSL workflow graphs. For a DSL workflow with no loops (fanout), the inspector now records every named step in source order, so a UI can render the run's step skeleton up front without executing it or hand-listing steps. `deterministic` is `true` only for a flat, loopless, branch-free workflow (exact sequence known ahead of time); a branchy-but-loopless workflow lists all possible steps with `deterministic: false`; any fanout makes the count runtime-dependent so neither field is emitted (just `deterministic: false`). Only `source: 'dsl'` workflows are planned — `complex` step trees omit inline branches and flatten loops, so their plans would misreport determinism. The runtime already threads these fields from workflow meta onto each run via `getRun`.
- Updated dependencies [4be205f]
- Updated dependencies [061c717]
- Updated dependencies [2c55e13]
- Updated dependencies [c745c26]
- Updated dependencies [57900b5]
- Updated dependencies [72694f6]
  - @pikku/core@0.12.39

## 0.12.26

### Patch Changes

- ed548d5: fix(auth): skip the generated global `betterAuthSession()` when the user registers their own

  The CLI's `auth.gen.ts` unconditionally wired a global
  `addHTTPMiddleware('*', [betterAuthSession()])` (default map) on the stateful
  path. A project that needs a customized session bridge — `mapSession`,
  `impersonation`, `apiKey` — had to register a second global
  `betterAuthSession({...})`, leaving two in the chain; the generated default ran
  first and short-circuited (`if (session) next()`) so the custom one never took
  effect.

  The inspector now records `state.auth.hasUserSessionMiddleware` when it sees a
  user-authored **global** `betterAuthSession` registration (route-scoped and
  `.gen.ts` registrations are ignored, so regeneration never self-suppresses).
  The CLI omits its own global `betterAuthSession()` from `auth.gen.ts` when that
  flag is set — exactly one session bridge in the chain, the user's. Mirrors the
  existing stateless skip (`userStatelessSession`, #754).

## 0.12.25

### Patch Changes

- b6ba601: fix(lint): don't flag pikkuAuth's session param as a non-destructured wire

  `pikkuAuth`'s handler is `(services, session)` — the second parameter is the
  resolved user session, not a wires bag. The inspector was extracting "wires"
  from that parameter (`extractUsedWires(handler, 1)`), so a permission like
  `pikkuAuth(async ({ logger }, session) => !!session)` tripped
  `wiresNotDestructured` even though `session` cannot be destructured. pikkuAuth
  exposes no user-facing wires parameter, so no wires meta is recorded for it.

- ae7fc5d: Include gateway platform and auth fields in inspected gateway metadata.
- decdad5: fix(lint): don't fail the build on framework-synthesized functions

  The `servicesNotDestructured`/`wiresNotDestructured` defaults (`error`) were
  tripping on functions the user can't edit: generated `.gen.ts` wrappers (the
  opaque `authHandler`, the cli channel raw dispatcher) and synthetic route→addon
  bridges (`http:<method>:<route>`, no source file). `computeDiagnostics` now skips
  any function without a real, non-generated source file, so the lint only nudges
  hand-written user code. Also destructures the CLI's own `all` command.

- Updated dependencies [ae7fc5d]
- Updated dependencies [fa7a09c]
  - @pikku/core@0.12.37

## 0.12.24

### Patch Changes

- 5fe3f47: fix(better-auth): skip the auto-generated stateless session middleware when the
  project registers its own. Closes #754.

  With `session.cookieCache` enabled the CLI generates a global
  `betterAuthStatelessSession()` using the default `{ userId }` map. Because session
  middleware short-circuits once a session is set (`if (session) next()`) and the
  generated file is imported before user wirings, that default-map middleware ran
  first and **pre-empted** a project's own `betterAuthStatelessSession({ mapSession })`
  — silently dropping custom session fields (`role`, `locale`, …).

  The inspector now detects a user-owned global registration (a
  `betterAuthStatelessSession(...)` call inside `addGlobalMiddleware` or the global
  form of `addHTTPMiddleware` — the array form or the `'*'` pattern, not a
  route-scoped `addHTTPMiddleware('/path', …)`; ignoring `.gen.ts` files and bare
  standalone calls) and
  sets `state.auth.userStatelessSession`. When set, the CLI skips writing
  `auth-middleware.gen.ts` (and removes a stale one) so the project's own middleware
  — with its custom `mapSession` — is the only one registered. Projects without a
  custom map are unaffected: the default middleware is still generated.

- 3ba12ca: Stop consumed-addon parent services from polluting every per-unit deploy bundle, and stub the AI SDKs out of non-agent units.

  `aggregateRequiredServices` added `addonRequiredParentServices` (the services a consumed addon needs from its parent — e.g. `aiAgentRunner`, `deploymentService`, `metaService`) to **every** unit's `requiredServices` unconditionally. For any project that consumes an addon, this marked those services required on all units, so the per-unit service tree-shaking (and the gen-file/module stubs that key off the `false` flags) never fired — every unit shipped the full set. These parent services are now added only to units that actually deploy an addon function (its `pikkuFuncId` appears in `usedFunctions`); a unit that only calls the addon over RPC, or never touches it, no longer carries them.

  On the back of the now-honest flags, the bundler stubs the AI SDK packages (`@pikku/ai-vercel`, `@ai-sdk/*`, `ai`) out of any unit where `aiAgentRunner` is not required, via a new service→module stub map alongside the existing gen-file stub map. The shared services factory must guard runner construction behind a defined-check on the dynamic import so a stubbed unit simply skips building the runner.

## 0.12.23

### Patch Changes

- 807a8d0: Add `refHTTP` / `refChannel` / `refCLI` so a consumer can wire an addon's HTTP routes, channel actions, and CLI commands directly from the addon's published `.pikku` contract metadata — no addon source is imported and nothing is hand-wired. These mirror the existing `ref('namespace:fn')` helper: each reference resolves the addon's already-loaded contract (via `wireAddon`) and proxies every function through `ref()` (RPC) at runtime.
  - **Inspector:** `wireHTTPRoutes`/`wireChannel`/`wireCLI` now expand `refHTTP('ns:contract')` / `refChannel('ns:contract')` / `refCLI('ns:contract')` call expressions against `state.exportedContracts.addon{Http,Channel,Cli}` (already namespaced and `packageName`-tagged by `loadAddonFunctionsMeta`). An optional second argument overrides the mount basePath, e.g. `refHTTP('ext:helloRoutes', { basePath: '/ext' })`; otherwise the addon contract's own basePath is preserved.
  - **CLI codegen:** the generated `pikku-function-types.gen.ts` now emits `refHTTP`/`refChannel`/`refCLI` (exported through `#pikku`) backed by const maps built from each wired addon's contract metadata, with every function pre-bound to `ref('ns:fn')`. Type-checking and runtime wiring resolve from the same generated artifact, so a reference can never be an inert marker.
  - **Addon authoring bans:** when inspecting an addon package (`isAddon`), the inspector now raises a critical error if the addon calls a transport wiring helper (`wireHTTP`/`wireHTTPRoutes`/`wireChannel`/`wireCLI`/`wireScheduler`/`wireQueueWorker`/`wireMCPPrompt`/`wireMCPResource`/`wireTrigger`/`wireTriggerSource`/`wireGateway`/`wireAddon`) — these are the consuming app's responsibility (`PKU920`) — or if a `define*` contract carries `middleware`/`permissions`, which the consuming app applies, not the addon (`PKU921`). Service declarations (`wireSecret`/`wireVariable`/`wireCredential`) and function-level middleware/permissions remain allowed.
  - **Deploy-bundle fix:** the HTTP/channel/CLI codegen commands now always emit their wiring and meta gen files once they report the category as active (truthy return), including the contracts-only or synthetic-route case where there are no local `wireHTTP`/`addChannel`/`wireCLI` source files. The generated bootstrap imports those files unconditionally, so skipping them left per-unit deploy bundles (e.g. Cloudflare units for scheduled tasks and workflow steps) unable to resolve `pikku-http-wirings.gen.js` and failing to build.

## 0.12.22

### Patch Changes

- 06234a9: Fix DSL `Promise.all` fanout silently failing to register its child RPC (causing a runtime "Function not found").

  Two distinct causes are addressed:
  - A fanout/group captured into a variable (`const results = await Promise.all(array.map(e => workflow.do(...)))`) was dropped entirely, because the `const`-declaration path had no `Promise.all` branch — fanout handling only ran on the bare/assignment path. The declaration path now extracts fanout and parallel groups too.
  - `extractStringLiteral` threw on a `+` concatenation with a non-static operand (e.g. `'Enrich ' + (e.id ?? e.name)`), unlike a template literal (`` `Enrich ${e.id ?? e.name}` ``) which never threw. The throw was uncaught while scanning workflow invocations and aborted the run. The `+` branch now falls back to `${...}` placeholders to match template literals, and a step's cosmetic display name can no longer block RPC registration.

- 8e72c93: Exclude `node_modules` from inspector source scanning. A locally-installed addon (under the project's `node_modules`) is a dependency, not project source — scanning it double-counted the addon's own application types (`CoreConfig`/`CoreServices`/`CoreSingletonServices`) and failed `pikku all` with "More than one … found". Addons still contribute via their generated metadata, not by being re-scanned as source.
- 6645e7a: Add a severity model for coded diagnostics so security findings can surface without blocking the dev server.
  - `InspectorLogger` gains `diagnostic({ severity, code, message })` (`severity: 'warn' | 'error' | 'critical'`). `critical(code, message)` is now sugar for `diagnostic({ severity: 'critical', ... })`.
  - The CLI fails the build only on `critical` diagnostics by default. New global flags `--fail-on-error` and `--fail-on-warn` (implies `--fail-on-error`) opt into stricter gating; `--fail-on-critical` is always on.
  - Data-classification leaks (`PKU910`) are now emitted at `error` severity instead of `critical`. They are still printed, but no longer abort `pikku all` / the dev server — pass `--fail-on-error` (e.g. at deploy) to make them blocking and recommend a fix.
  - Contract-immutability drift (`PKU861`) during `pikku versions update` (run inside `pikku all`) no longer calls `process.exit(1)`. It is surfaced as an `error` diagnostic and skips saving the manifest, so a stale baseline can't crash-loop the dev server. `pikku versions check` remains the hard gate, and `--fail-on-error` makes `pikku all` block on it at deploy.

- Updated dependencies [6bca38f]
  - @pikku/core@0.12.35

## 0.12.21

### Patch Changes

- ef50347: Tree-shake the better-auth server out of non-auth units.
  - `@pikku/better-auth`: add `betterAuthStatelessSession()` — a session middleware that verifies the signed better-auth cookie cache via `better-auth/cookies` (`getCookieCache`) using only `BETTER_AUTH_SECRET`, with no `services.auth()`, DB round-trip, or full server import. Mark the package `sideEffects: false` so unused barrel re-exports drop.
  - `@pikku/cli`: when `session.cookieCache` is enabled in the better-auth config, generate the stateless session middleware into a separate `auth-middleware.gen.ts` and wire it globally, keeping the full `/api/auth/**` server only in the auth unit. Deploy artifacts (esbuild metafile + sourcemap) are now off by default; `--debug-artifacts` re-enables them.
  - `@pikku/inspector`: ensure the orphan `auth-middleware.gen.ts` (imported by nothing) is still inspected so its global `addHTTPMiddleware('*')` registration is not dropped.

  Net effect: a non-auth unit carries ~22KB (cookie-verify floor) instead of the full ~1.25MB better-auth backend.

## 0.12.20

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

- Updated dependencies [a027a8e]
- Updated dependencies [a027a8e]
- Updated dependencies [a027a8e]
- Updated dependencies [a027a8e]
  - @pikku/core@0.12.32

## 0.12.19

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

- Updated dependencies [fe70fe0]
  - @pikku/core@0.12.31

## 0.12.18

### Patch Changes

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

- Updated dependencies [cd101a5]
- Updated dependencies [ac16265]
- Updated dependencies [a05e864]
- Updated dependencies [20750fd]
  - @pikku/core@0.12.30

## 0.12.17

### Patch Changes

- 2cf67be: Add inline option to pikkuFunc/pikkuSessionlessFunc for workflow step dispatch

  By default, workflow steps now run inline (no queue hop). Set inline: false on a function to force dispatch through the queue for that step.

- Updated dependencies [2cf67be]
  - @pikku/core@0.12.28

## 0.12.16

### Patch Changes

- 646c5a8: Fix inspector failing to extract descriptions written as string concatenation (`+`). Descriptions like `'line one ' + 'line two'` are now correctly resolved to their full value. The `checker` parameter is also threaded through `getCommonWireMetaData` so all wiring types benefit from static string evaluation.

## 0.12.15

### Patch Changes

- 0db854e: Fix workflow DSL extractor treating `x = await workflow.do(...)` as a set-step when `x` was previously declared as `null`. The referenced function is now correctly registered in `invokedFunctions` and `internalFiles`, so it appears in the generated `pikku-functions.gen.ts`.
- 8249f6f: Fix `isStringLike` to unwrap type assertion expressions (`as T` / `<T>expr`) so that `workflow.do('step', 'rpcName' as any, data)` is correctly parsed as an RPC step rather than silently dropped as an inline step. Also removes the `as any` cast from the `Emails` step in `all.workflow.ts` now that the inspector handles it, and ensures `pikku all` generates email template artifacts.
- f373a87: Fix PKU910 classification semantics and Postgres annotation propagation.

  **Inspector (`@pikku/inspector`):**
  - `findPiiPaths()` now returns `ClassifiedField[]` (path + classification level) so `private`/`pii` and `secret` brands are distinguished
  - `Secret<T>` fields are blocked in the output of all exposed functions (sessioned or not)
  - `Private<T>` / `Pii<T>` fields are only blocked in sessionless functions — authenticated (sessioned) functions may return private-classified data to their callers

  **CLI (`@pikku/cli`):**
  - Fix missing `rootDir` in the Postgres `generateSchemaTypes` call — the annotations sidecar file (`db/annotations.gen.json`) was silently ignored during Postgres migrations, causing columns annotated `@public` to remain branded as `Private<T>` in the generated schema

## 0.12.14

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

- Updated dependencies [4b5c75b]
- Updated dependencies [4b5c75b]
  - @pikku/core@0.12.27

## 0.12.13

### Patch Changes

- 665bdb0: Add end-to-end data classification for SQLite and Postgres projects.

  **Core (`@pikku/core`):** New `Private<T>` and `Secret<T>` intersection brands, `ClassificationManifest`, `ColumnClassification`, and `AnonymizeStrategy` types exported from `data-classification.ts`.

  **CLI (`@pikku/cli`):**
  - SQL comment annotations: `-- @public`, `-- @private[:strategy]`, `-- @secret[:strategy]` on `CREATE TABLE` columns and `ALTER TABLE ... ADD COLUMN` statements. Unannotated columns default to `private`.
  - `pikku db migrate` now emits a `classification.gen.ts` manifest alongside `schema.d.ts`.
  - New `pikku db audit` command — prints a per-column classification summary and warns on `private`/`secret` columns with no anonymize strategy.
  - Postgres dialect support in `resolveDb`, `PostgresMigrationExecutor`, and `PostgresIntrospector`.

  **Inspector (`@pikku/inspector`):** New PKU910 check — `findPiiPaths()` walks inferred function return types looking for `__pii__` brands (including inside `Array<T>`, `Record<K,V>`, and index signatures) and fails the build if a function exposes branded fields in its output.

- Updated dependencies [665bdb0]
  - @pikku/core@0.12.25

## 0.12.12

### Patch Changes

- 9060165: Agents now declare their model directly as `<provider>/<model>` (e.g. `openai/gpt-4o`). The `models`, `agentDefaults`, and `agentOverrides` config blocks have been removed.

  **Migration:** replace any bare `model: 'alias'` values with the full provider-qualified form and remove those blocks from `pikku.config.json`.

- Updated dependencies [9060165]
- Updated dependencies [9060165]
- Updated dependencies [9060165]
  - @pikku/core@0.12.21

## 0.12.11

### Patch Changes

- 033d172: Log a critical inspector error when multiple functions resolve to the same `pikku` function name, instead of silently allowing routing map collisions. This may cause builds to fail if multiple functions previously resolved to the same `pikku` function name.
- Updated dependencies [b9ed73e]
  - @pikku/core@0.12.19

## 0.12.0

## 0.12.10

### Patch Changes

- ba8d6ff: Support inline functions in pikkuWorkflowComplexFunc with full DSL extraction
- d3ace0e: Inspector now captures the `deploy: 'serverless' | 'server' | 'auto'` option
  from `pikkuFunc` / `pikkuSessionlessFunc` calls, alongside the other runtime
  metadata (`expose`, `remote`, `mcp`, `readonly`, `approvalRequired`).

  Previously this field was defined on `FunctionRuntimeMeta` but never read
  from the user's source, so `deploy: 'server'` was silently dropped. That
  left downstream consumers — notably `@pikku/cli`'s deployment analyzer,
  which routes server-targeted functions to a container unit — treating
  every function as `serverless` regardless of its declared intent.

- Updated dependencies [311c0c4]
  - @pikku/core@0.12.18

## 0.12.9

### Patch Changes

- 2ac6468: Fix workflow inspector crash when workflow.do() data object has a 'description' property
- fbcf5b9: Add version awareness to RPC handler: versioned functions now appear in the exposed RPC type map (e.g. `getData@v1`, `getData@v2`), enabling type-safe `rpc.invoke('getData@v1', data)` calls. Tree-shaking respects specific version filters without pulling in all versions. HTTP wirings correctly resolve versioned function IDs.
- Updated dependencies [fbcf5b9]
  - @pikku/core@0.12.16

## 0.12.8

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

## 0.12.7

### Patch Changes

- 2ce0733: Fix credential services template variable passing, duplicate body/path param collision, and add credentialOverrides to wireAddon.
- Updated dependencies [2ce0733]
  - @pikku/core@0.12.13

## 0.12.6

### Patch Changes

- 84f01ad: Add credentialOverrides to wireAddon for remapping credential names, fix credential services template to pass variables argument.
- Updated dependencies [84f01ad]
  - @pikku/core@0.12.12

## 0.12.5

### Patch Changes

- 65eccc6: Cache Zod schema generation between re-inspection passes and batch imports by source file. Schemas are cached using a fingerprint of schemaLookup entries + file mtimes, so reinspections skip Zod generation entirely when schemas haven't changed. Source file imports are grouped so each file is imported once instead of per-schema. Reduces `pikku all` from ~5 minutes to ~13 seconds on projects with many Zod schemas.
- 0f59432: Add per-user credential system with CredentialService, OAuth2 route handlers, and KyselyCredentialService with envelope encryption
- Updated dependencies [0f59432]
- Updated dependencies [52b64d1]
  - @pikku/core@0.12.10

## 0.12.4

### Patch Changes

- 5866b66: Add critical error (PKU490) when Zod schemas and wiring calls (wireHTTPRoutes, addPermission, addHTTPMiddleware) coexist in the same file. The CLI uses tsImport to extract Zod schemas at runtime, which executes all top-level code — wiring side-effects crash in this context because pikku state metadata doesn't exist. Schemas and wirings must be in separate files.
- e412b4d: Optimize CLI codegen performance: 12x faster `pikku all`
  - Reuse schemas across re-inspections (skip redundant `ts-json-schema-generator` runs)
  - Cache TS schemas to disk (`.pikku/schema-cache.json`) for cross-run reuse
  - Pass `oldProgram` to `ts.createProgram` for incremental TS compilation
  - Cache parsed tsconfig in schema generator between runs
  - Auto-include direct `addPermission`/`addHTTPMiddleware` in bootstrap via side-effect imports
  - Skip `pikkuAuth()` errors when nested inside `addPermission`/`addHTTPPermission`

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

## 0.12.3

### Patch Changes

- 508a796: Fix MCP server not exposing addon tools: resolve namespaced function IDs in MCP runner, load addon schemas after schema generation, and use resolveFunctionMeta for MCP JSON serialization
- 387b2ee: Add approval description inspection, track packageName on wire metadata, and resolve addon package names in channel/RPC wirings
- Updated dependencies [387b2ee]
- Updated dependencies [32ed003]
- Updated dependencies [7d369f3]
- Updated dependencies [508a796]
- Updated dependencies [ffe83af]
- Updated dependencies [c7ff141]
  - @pikku/core@0.12.3

## 0.12.2

### Patch Changes

- 3e04565: chore: update dependencies to latest minor/patch versions
- Updated dependencies [cc4c9e9]
- Updated dependencies [3e04565]
  - @pikku/core@0.12.2

## 0.12.1

### Patch Changes

- 62a8725: Rename 'external' to 'addon' throughout the codebase. All types, functions, config keys, and CLI options previously named `external` or `External` are now named `addon` or `Addon` (e.g. `ExternalPackageConfig` → `AddonConfig`, `externalPackages` → `addons`, `function-external` → `function-addon`).
- 8eed717: Add `readonly` flag to function config and runtime enforcement. Functions can be marked `readonly: true` in their config. At runtime, if a session has `readonly: true`, only functions marked as readonly can be called — otherwise a `ReadonlySessionError` (403) is thrown.
- 62a8725: `pikku versions check` now prints rich, human-readable output for all contract version errors instead of raw error codes. Each error type (PKU861–PKU865) shows the function name, separate input/output schema hashes with a `prev → current` arrow, and clear next-step instructions.

  The version manifest now stores separate `inputHash` and `outputHash` per version entry (backward-compatible — old string-hash manifests still load and validate correctly). `VersionValidateError` gains optional detail fields (`functionKey`, `version`, `previousInputHash`, `currentInputHash`, `previousOutputHash`, `currentOutputHash`, `nextVersion`, `latestVersion`, `expectedNextVersion`) for use by tooling.

- 62a8725: Replace config-based addon declarations with the new `wireAddon()` code-based API. Addons are now declared directly in wiring files using `wireAddon({ name, package, rpcEndpoint?, auth?, tags? })` instead of the `addons` field in `pikku.config.json`. The inspector reads these declarations from the TypeScript AST at build time.
- 62a8725: Add `secretOverrides` and `variableOverrides` support to `wireAddon()`. These optional maps allow an app to remap an addon's secret/variable keys to its own names (e.g. `secretOverrides: { SENDGRID_API_KEY: 'MY_EMAIL_API_KEY' }`). The inspector validates that all override keys exist in the app's own secrets/variables definitions.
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

- AI agent metadata extraction
- HTTP route groups analysis
- Trigger and trigger source analysis
- Secret and variable declaration extraction
- Workflow graph inspection and DSL extraction
- Contract hashing for change detection
- OpenAPI spec generation (moved from CLI)

## 0.11.2

### Patch Changes

- db9c7bf: Add workflow graph inspection and DSL extraction
- Updated dependencies [db9c7bf]
  - @pikku/core@0.11.2

### Features

- f35e89da: Add workflow graph inspection and DSL extraction
  - Workflow graph inspection with `add-workflow-graph.ts`
  - DSL workflow extraction utilities (extract, deserialize, validate)
  - DSL to graph conversion for metadata generation

## 0.11.1

### Patch Changes

- 4b811db: chore: updating all dependencies
- 28aeb7f: breaking: extract docs in the wiring meta
- ce902b1: feat: adding in pikkuSimpleWorkflowFunc
- 06e1a31: breaking: change session services to wire services
- Updated dependencies [4b811db]
- Updated dependencies [e12a00c]
- Updated dependencies [4579434]
- Updated dependencies [28aeb7f]
- Updated dependencies [ce902b1]
- Updated dependencies [06e1a31]
  - @pikku/core@0.11.1

### Minor Changes

- Add workflow inspection and analysis
- Add enhanced type extraction utilities

# @pikku/inspector

## 0.10.2

### Patch Changes

- 1967172: Update code generation to support channel middleware enhancements

  **Code Generation Updates:**
  - Update channel type serialization to include middleware support
  - Improve WebSocket wrapper generation for middleware handling
  - Update CLI channel client generation with better type support
  - Enhance services and schema generation for channel configurations

  **Inspector Updates:**
  - Improve channel metadata extraction for middleware
  - Better type analysis for channel lifecycle functions
  - Enhanced post-processing for channel configurations

- 753481a: Add bootstrap command, performance optimizations, and CLI improvements

  **New Features:**
  - Add `pikku bootstrap` command for type-only generation (~13.5% faster than `pikku all`)
  - Add configurable `ignoreFiles` option to pikku.config.json with sensible defaults (_.gen.ts, _.test.ts, \*.spec.ts)
  - Export pikkuCLIRender helper from serialize-cli-types.ts with JSDoc documentation

  **Performance Improvements:**
  - Add aggressive TypeScript compiler options (skipDefaultLibCheck, types: []) - ~37% faster TypeScript setup
  - Add detailed performance timing to inspector phases (--logLevel=debug)
  - Optimize file inspection with ignore patterns - ~10-20% faster overall

  **Enhancements:**
  - Fix --logLevel flag to properly apply log level to logger
  - Update middleware logging to use structured log format
  - Improve CLI renderers to consistently use destructured logger service
  - Fix middleware file generation when middleware groups exist

- 44d71a8: fix: fixing inspector ensuring pikkuConfig is set
- Updated dependencies [ea652dc]
- Updated dependencies [4349ec5]
- Updated dependencies [44d71a8]
  - @pikku/core@0.10.2

## 0.10.1

### Patch Changes

- 778267e: fix: fixing inspector ensuring pikkuConfig is set
- Updated dependencies [778267e]
  - @pikku/core@0.10.1

## 0.10.0

This release includes significant improvements across the framework including tree-shaking support, middleware/permission factories, enhanced CLI functionality, improved TypeScript type safety, and comprehensive test strategies.

For complete details, see https://pikku.dev/changelogs/0_10_0.md

## 0.9.6-next.0

### Patch Changes

- feat: running @pikku/cli using pikku
- Updated dependencies
  - @pikku/core@0.9.12-next.0

## 0.9.5

### Patch Changes

- 501c120: fix: rpc internal meta file wasn't being imported

## 0.9.4

### Patch Changes

- 6059c87: refactor: move PikkuPermission to pikkuPermission and same for middleware for api consistency to to improve future features
- 6db63bb: perf: changing http meta to a lookup map to reduce loops
- Updated dependencies [6059c87]
- Updated dependencies [6db63bb]
- Updated dependencies [74f8634]
- Updated dependencies [766fef1]
  - @pikku/core@0.9.6

## 0.9.3

### Patch Changes

- 9691aba: fix: add-functions should support both functions only and objects
- 2ab0278: refactor: no longer import ALL functions, only the ones used by rpcs
- 81005ba: feat: creating a smaller meta file for functions to reduce size
- b3c2829: fix (using ai): generating custom types broke imports.. this fixes it, but needs more robust training
- Updated dependencies [9691aba]
- Updated dependencies [2ab0278]
- Updated dependencies [81005ba]
  - @pikku/core@0.9.3

## 0.9.2

### Patch Changes

- 6cf8efd: feat: Adding PikkuDocs to function definition

  refactor: renaming APIDocs to PikkuDocs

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

## 0.8.1

### Patch Changes

- 44e3ff4: feat: enhance CLI filtering with type and directory filters
  - Add --types filter to filter by PikkuEventTypes (http, channel, queue, scheduler, rpc, mcp)
  - Add --directories filter to filter by file paths/directories
  - All filters (tags, types, directories) now work together with AND logic
  - Add comprehensive logging interface to inspector package
  - Add comprehensive test suite for matchesFilters function
  - Support cross-platform path handling

- 7c592b8: feat: support for required services and improved service configuration

  This release includes several enhancements to service management and configuration:
  - Added support for required services configuration
  - Improved service discovery and registration
  - Added typed RPC clients for service communication
  - Updated middleware to run per function

- Updated dependencies [3261090]
- Updated dependencies [7c592b8]
- Updated dependencies [30a082f]
  - @pikku/core@0.8.1

## 0.8.0

### Major Features

- **Model Context Protocol (MCP) Analysis**: Added comprehensive MCP endpoint analysis
- **Queue Worker Analysis**: Added queue analysis
- **Enhanced Service Analysis**: Added service destructuring analysis for better code generation and type safety

## 0.7.7

### Patch Changes

- 8b4f52e: refactor: moving schemas in channels to functions
- Updated dependencies [8b4f52e]
- Updated dependencies [8b4f52e]
- Updated dependencies [1d70184]
  - @pikku/core@0.7.8

## 0.7.6

### Patch Changes

- faa1369: refactor: moving function imports into pikku-fun.gen file

## 0.7.5

### Patch Changes

- c5e724c: fix: rerelease as previous publish is missing something

## 0.7.4

### Patch Changes

- 598588f: fix: generating output schemas from function meta
- Updated dependencies [598588f]
  - @pikku/core@0.7.4

## 0.7.3

### Patch Changes

- 534fdef: feat: adding rpc (locally for now)
- Updated dependencies [534fdef]
  - @pikku/core@0.7.3

## 0.7.2

### Patch Changes

- 7acd53a: fix: ignore return type if it's void
- Updated dependencies [bb59874]
  - @pikku/core@0.7.2

## 0.7.1

### Patch Changes

- ebfb786: fix: only inspect function calls with pikku\*func in name

## 0.7.0

This has changed significantly. The inspector now finds all functions and then links them to events.

This means we can now get:

- RPCs out of the box
- Schemas are per function, not event
- Supports inline functions, external functions, anonymous functions

## 0.6.4

### Patch Changes

- 60b2265: refactor: supporting request and response objects
- Updated dependencies [60b2265]
  - @pikku/core@0.6.22

## 0.6.3

### Patch Changes

- c1d8381: feat: adding filtering by tags to minimize produced payload
- ee5c874: feat: moving towards using middleware for http and channels
- Updated dependencies [c1d8381]
- Updated dependencies [ee5c874]
  - @pikku/core@0.6.14

## 0.6.2

### Patch Changes

- a40a508: fix: Fixing some generation bugs and other minors
- Updated dependencies [a40a508]
  - @pikku/core@0.6.5

## 0.6.1

### Patch Changes

- f26880f: feat: extracting inspector and adding unique type references
- Updated dependencies [f26880f]
  - @pikku/core@0.6.4
