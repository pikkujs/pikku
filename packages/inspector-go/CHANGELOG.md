# @pikku/inspector-go

## 0.12.34

### Patch Changes

- bb2c5d0: A host can inject a `messageDeliveryService`. What the app sends with `messaging`, directly or through a route, then goes to it in place of the provider, so a Studio can show the messages of an app that is being built. Sending with what `wireMessaging` returned instead of with the `messaging` service is reported as `PKU959`.

  `messaging.<name>` is now typed and wired in an app that has no graph or time series too: the pass that writes the types did not look for `wireMessaging`.

- Updated dependencies [bb2c5d0]
  - @pikku/inspector@0.12.142

## 0.12.33

### Patch Changes

- 7d8808a: An app may build its `messagingHost`, and add its messages to the host's: `messaging: { ...existingServices.messaging!, ...registry }`. Both were `PKU726`, so an app that set up messaging as documented could not be published. Starting such an app no longer warns that it discards what the host passed in.
- c801cd6: Generate the types file quickly when a project has very large types. Each name in a type is looked up once instead of at every use.
- d7a3367: Middleware an app registers with `addHTTPMiddleware` now runs on the routes it mounts from an addon with `refHTTP`, with the app's own services. It was silently skipped before, so a gate on `'*'` did not cover those routes. Run `pikku all` again for it to take effect.
- 57f781f: An addon can publish a route or channel action whose function is a `pikkuSubscribeFunc`, and an app mounts it with `refHTTP` or `refChannel` like any other. The generated types no longer name it as an RPC, which it is not. A contract with `tags` now type-checks as well, and mounting such a route without `sse: true` is reported as PKU956.
- 216799c: An addon says where it has to run: `"addon": { "extension": "embedded" }` inside an app, sharing its database, or `"sealed"` on its own, never inside an app. Left out, whoever installs it decides. `"extension": true` is now `"embedded"`.

  `pikku all` also writes `sealed/` for every addon that is not embedded: all of its code in one file, and what it does and which servers it needs. A host can then run it without a network and without giving it the key. When that is not possible, `pikku-addon-sealed.gen.json` says why. That file is an ordinary request handler, `POST /rpc/<function>`, so the addon behaves as in an app. `content` keeps files at its host, and `rpc.agent.run` works for agents that name a `defineModel`: the host picks the model and pays.

- Updated dependencies [c801cd6]
- Updated dependencies [23b118b]
- Updated dependencies [216799c]
  - @pikku/inspector@0.12.140

## 0.12.32

### Patch Changes

- b8e6383: `import css from './styles.css?inline'` no longer stops `pikku all` with PKU465 when the stylesheet is there. The check for imports that resolve to nothing now ignores a bundler's `?query` when it looks for the file.
- 42716b6: An import of a file that codegen has yet to write, or of a file another tsconfig reads, is no longer reported as unresolved. A contract that names `JSONValue` without importing it gets its schema.
- 4c6dc68: `pikku all` now reports an import or type that does not resolve (PKU465) instead of generating `any`, and reports an input or output written as `any` or `unknown` (PKU466).
- 27b14b2: Add `defineTimeSeries` and the injected `timeSeries` service: scoped readings of numbers and text with retry ids, range and aggregate queries, in-memory and Kysely (SQLite, PostgreSQL) providers, and support inside addons. `ColumnType` gains `double`.

  Named graphs now work inside addons too, and a `double` collection column reads as a number.

- 9c95d8c: `pikku all` now fails on what `pikku validate` used to report about a project's structure (PKU467): missing `@pikku/core` or zod, misplaced scaffolds, split package identities and unexported workspace subpaths. It warns about the layout.
- Updated dependencies [9f8db8c]
- Updated dependencies [97ca624]
- Updated dependencies [c9b4d01]
- Updated dependencies [4c6dc68]
- Updated dependencies [27b14b2]
- Updated dependencies [9c95d8c]
  - @pikku/inspector@0.12.137

## 0.12.31

### Patch Changes

- 382dc58: Rename declarative workflows to `pikkuFlow` and expose node state and branching on `wire.flow`. Change `scaffold.graph` to `scaffold.flow`, then run `pikku update --update` and `pikku all`. The built-in functions now use `@pikku/addon-flow` and the `flow:` namespace. Drain runs that still reference `graph:*` before switching.
- 1106fa4: Expose exported graphs and messaging providers as typed named services. Generate provider imports per deployment and report dynamic registry access with PKU958. Use `dynamicServices: ['messaging']` or `dynamicServices: ['graph']` on functions that intentionally select providers at runtime.

  Remove `MessagingRegistry.add`. Register providers through exported `wireMessaging` declarations. Tests can supply providers for one test with `setTestMessagingProviders(t, providers)` from `@pikku/test`.

- 81b4e3a: Node.js 26 is now the minimum. Node 24 and older are no longer supported. Projects and addons that `pikku` creates depend on `@types/node` 26.
- Updated dependencies [9f33cfd]
- Updated dependencies [382dc58]
- Updated dependencies [1106fa4]
- Updated dependencies [81b4e3a]
  - @pikku/inspector@0.12.136

## 0.12.30

### Patch Changes

- ee04401: Declare short, typed storage operations with `pikkuAtomicFunc`. Run `pikku all` to compile their checks and writes to Lua. A host can install the generated functions with `createValkeyAtomicStore` and inject `atomicStore` for one server-side call per operation.
- 252e9ba: Declare agent model aliases with `defineModel` and run `pikku all` for autocomplete and capability checks. A host can supply `agentModelResolver` to select the binding on each run and resume. Packages without declarations keep their current model configuration.
- 281554b: Let validation check each import and re-export before suggesting generated imports, including when a project renames a binding.
- Updated dependencies [ee04401]
- Updated dependencies [252e9ba]
- Updated dependencies [281554b]
  - @pikku/inspector@0.12.135

## 0.12.29

### Patch Changes

- c4b11aa: `pikku addons remove <name>` takes an add-on out of an app. It removes the dependency with the project's own package manager, deletes the file that wires it, and runs `pikku all`. A package the app wires a second time stays installed. It never drops tables or deletes saved keys, and says so. It refuses an add-on that is not wired, one that another wired add-on uses, one whose package other files import, and a wiring file that holds other code, without changing anything; if the package manager fails, the add-on stays wired. On Windows, `pikku addons add` and `pikku addons remove` now run the package manager's `.cmd` shim through the shell.

  Secrets and variables can now say `hostProvided: true`, which reaches `pikku-secrets-meta.gen.json` and `pikku-variables-meta.gen.json` so a console can stop asking for what a managed host supplies. The generated auth declarations mark the OAuth-proxy secret, its three settings, and the provider secrets an app does not configure itself.

- a451499: Expose literal incident policies keyed by defining export in the function metadata of both inspectors.
- e8b208d: A `pikkuListFunc` needs a session, as its types already said. It was registered as sessionless, so an exposed list with no `auth`, `scopes` or `permissions` answered callers who were not signed in. Set `auth: false` on the function to make a list public.
- f4dcde6: Register outbound providers and conversations with `wireMessaging` from `#pikku/messaging` or `@pikku/core/messaging`. Use `wire.messaging.reply` or return a message to reply in the originating Slack thread. Run `pikku update --update` to migrate legacy imports and recognized handler references, then run `pikku all`. The listener service is now `LocalMessagingService` from `@pikku/core/services/local-messaging`. Studio setup uses `definePlugin({ messaging })` and the admin status query uses `admin:messagingStatus` with `admin:messaging:read`. Review the runtime status table rename in the migration guide before applying schema changes.

  Messaging adapters can specialize the shared input and reply contracts. Use `InboundMessage` and `OutboundMessage` for portable handlers, or the provider’s types for metadata and rich content. `wireMessaging` checks the handler against its adapter.

- Updated dependencies [e8b208d]
- Updated dependencies [21909d7]
- Updated dependencies [f4dcde6]
  - @pikku/inspector@0.12.134

## 0.12.28

### Patch Changes

- e07d1ba: Discover harnesses by asset media type with `pikku graph asset image/png`. Let a trusted host run a harness against isolated outputs without requiring Git commits. Bind read-only research tools to a harness run and revoke access when it stops.
- c24062c: Allow schedules to run under a declared service account. Enable service accounts on the Better Auth machine user plugin, migrate the stage, sync its system roles and provision the reviewed accounts before enabling a bound schedule. Regenerate with a matching CLI and inspector. Existing unbound schedules keep their caller semantics.
- Updated dependencies [c24062c]
  - @pikku/inspector@0.12.133

## 0.12.27

### Patch Changes

- 48d32f9: PKU492 no longer reports the places a function written inline in a wiring says `unknown` in its own input or output. Pikku's generated webhook source routes and worker are inline and take `unknown` input by design, so every app with a `wireTriggerWebhookSource` failed `pikku all --failOnError`, and with it publishing.
- a87007f: `pikku validate` fails on `setTimeout`, `setInterval` and `node:timers` / `timers/promises` imports in app source (PKU731, error by default; `lint.timers` can be `warn` or `off`), because a serverless function stops after the event that woke it; a timer inside a function declared `deploy: 'server'` is not reported. `pikku deploy plan` and `apply` warn when a project deploying to a serverless target without a long-running trigger worker wires a `wireTriggerSource` that has consumers, since the source never starts. The deploy docs and the trigger, deploy and build skills now say which wiring serverless targets can run.
- Updated dependencies [a87007f]
  - @pikku/inspector@0.12.132

## 0.12.26

### Patch Changes

- d758611: A harness workflow can run as a step of another workflow, and `pikkuWorkflowFunc({ queue: { batchSize } })` sets the worker config of that workflow's orchestrator queue
- ca1c168: Fix a function whose output is inferred from a returned object literal that holds a named type (`return { events: [{ data: event }] }` with `event: StripeEvent`): the type was never imported into the schema program, so the schema failed with PKU456 "unknown node <nil>" and PKU463. The references of an inferred output now include named types reached through object literals, and a type that contains itself (`type Tree = { children: Tree[] }`) no longer overflows the stack while they are collected. The Rust inspector also stops printing a `thread 'main' panicked` banner for a caught schema error, and reports any other panic inside the schema generator as a PKU456 diagnostic instead of aborting.
- c338992: Preserve session state and start trigger subscriptions in local development. Give gateway handlers and webhook receivers separate spans, report waiting workflows without false errors, and use registered scorer keys for sampled agent evaluations. Report workflow names, run IDs and step IDs from the start of each step span. Record trigger subscription names and the virtual user session flag in telemetry. Apply outbound channel middleware to local WebSocket replies returned by handlers as well as messages sent explicitly. Restore the input and output contracts for remote channel capabilities in the Go and Rust inspectors.

  Trace remote addon calls and reverse channel operations as client spans, retaining the registered addon namespace across protocols. Include remote functions in generated addon metadata and export the attention read and refresh helpers from the generated attention module.

- f3e1500: Refresh third-party dependencies across the workspace. The Vite plugins now accept Vite 8, the browser service accepts Puppeteer Core 26.2.0, and React Email accepts Paraglide 3, Magic String 1 and Oxc Parser 0.163 alongside the existing peer versions.
- ca1c168: Stop rejecting or dropping valid function contracts in the schema generator. A function returning a ternary of two object literals with different keys (`cond ? { ok: true, n } : { ok: false, reason }`) no longer fails with a false PKU492: TypeScript types the missing key of each branch as `key?: undefined`, which is a property that must be absent, not a type the generator lost. A top-level output or input of `Named[]` is no longer silently left without a schema when the type is called `Name`, `In`, `Out` or `Key` (the custom-types file skipped any type naming one of those inside brackets, to hide undeclared generics; a declared type of that name now counts). An enum member (`Color.Red`) or `keyof User` used as a member type now imports its enum or type into the schema program instead of failing with PKU456. A mapped type with `as` key remapping (``[K in keyof T as `get${Capitalize<K & string>}`]: T[K]``) now expands, because `"id" & string` is the literal `"id"` rather than `string`. Only @pikku/inspector's custom-types fix applies to the TypeScript inspector; the rest is in the Go and Rust inspectors.
- Updated dependencies [573a1e3]
- Updated dependencies [f3e1500]
- Updated dependencies [ca1c168]
  - @pikku/inspector@0.12.131

## 0.12.25

### Patch Changes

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
- 33728e3: `pikkuWorkflowComplexFunc` is removed. A workflow is a `pikkuWorkflowFunc` (compiled to a graph), a `pikkuWorkflowGraph` or a `pikkuScenario`, and the runtime runs only the compiled graph: a workflow whose meta has no graph fails when it starts, naming the workflow, instead of running its TypeScript body. A call to `pikkuWorkflowComplexFunc` fails `pikku all` with `PKU643`, which used to say complex workflows were not allowed, and `allow.complexWorkflows` is refused in `pikku.config.json`. Also removed: the inline form `workflow.do(name, async () => …)` (move the closure into a pikku function and call it by name), `InlineStepMeta`, the `'inline'` graph flow, the `'complex'` workflow source and the `dsl` field of workflow meta. A harness run is now a compiled workflow: declare it with `pikkuHarnessWorkflowFunc({ harness })`, which compiles to a graph of one `wireCall` to `runHarness`, and host it with `harnessRunExtension(setup)` from `@pikku/harness/engine`, which gives a harness workflow's wire `runHarness` and records each closure as an inline step. See `docs/MIGRATION.md`.

  A workflow's function can no longer be called by name (`rpc.invoke`, RPC, HTTP, a queue): it is started, and a call as a function fails with a `BadRequestError`. A run whose workflow no longer exists is marked `failed` (`WORKFLOW_NOT_FOUND`) instead of staying `running`. `PikkuWorkflowService.addRunExtension` adds a run extension, and a service now holds several (scenarios and harness runs together); `setRunExtension` is deprecated and adds rather than replaces.

- 417266e: feat: word a trigger on its wireTrigger and declare webhook source setup in definePlugin

  `wireTrigger` takes an optional `title` next to its `description`, both plain English and recorded in the trigger meta. `definePlugin` takes `triggerSources` (keyed by a webhook source's name: the gateway setup steps without `link`, plus a new `manual` step for what only a person can do at the provider's console; a `keys` step names the source's credential). It is typed at `#pikku/screens`, read statically by both inspectors and carried into the screens meta and the host's `installedAddons`. A webhook source's `events` now record each event's schema (`eventSchemas`) in the generated meta.

  New checks: a `wireTrigger` no source fires (PKU374), a source with no trigger (PKU375, a warning only), a wired trigger with no `description` (PKU376), a webhook source with no `triggerSources` entry (PKU377) and a `keys` step naming a secret that is neither a `defineSecret` nor the source's credential (PKU378); all but PKU375 fail under `--strict-meta`.

- cac979e: Reject untranslated workflow syntax during compilation. Preserve pinned workflow step versions across deployments and allow suspended runs to resume after restoring a missing function. Explain when a scenario step is passed to `scenario.do`.
- 79a22df: Resume the step whose pinned RPC was missing without replaying exhausted siblings or forwarding a refused version to another deployment. Restore Cloudflare workflow resumption, preserve cancellation run IDs and wrapped wire reads, and identify addon scenario steps passed to `scenario.do`.
- Updated dependencies [5c88547]
- Updated dependencies [3129e14]
- Updated dependencies [d53e6cd]
- Updated dependencies [853926a]
- Updated dependencies [539ad26]
- Updated dependencies [88937cb]
- Updated dependencies [33728e3]
- Updated dependencies [417266e]
- Updated dependencies [cac979e]
- Updated dependencies [79a22df]
  - @pikku/inspector@0.12.130

## 0.12.24

### Patch Changes

- d9c1f53: A DSL workflow no longer stops early at compile-time shapes the graph dropped. An `if`, `switch` or `try` that is the last statement of an `if` arm now continues to the statements after the outer `if`; before, the run ended inside the inner construct. A `try` block no longer runs the statement after it a second time. Two steps (`workflow.do`, `sleep`, `waitFor`, inline) that share a name are now refused with PKU641 ("step name 'X' is used by more than one step ... step names must be unique"), even in exclusive if/else arms, and even in two loops that use the same template name, because the name is the graph node id and the second one replaced the first and ended the run. The same call site run once per item of a loop is unaffected. A step named like a generated node id (`step_1`, `step_0_branch0_1`) is refused too. An empty `if` arm now does nothing instead of running the `else`; a `case 'a': break` does nothing instead of running the next case's steps. A switch clause that has statements but does not end in `break`, `return` or `throw` (implicit fallthrough), and a `default` that is not the last clause, are PKU641. The compiled graph meta changes for workflows with a `try` that is followed by a step, so their `graphHash` changes.
- ef703ad: A `pikkuWorkflowGraph` node's `recover` (a node id, a list of ids, or `'ignore'`) and `compensate: false` now reach the compiled graph meta. The compilers read `onError` instead, a key `pikkuWorkflowGraph` never declared, so neither made it from source into the meta the runtime reads. The `onError` alias is gone, and, like any unknown config key, it is ignored without a diagnostic: rename it to `recover`. A node reached only by recovery is no longer an entry node. A node key written as a computed string (`['send welcome']: 'emailSend'`) is read as the same key as the quoted form; before, the node was dropped and its predecessors pointed at a node that did not exist. The compiled meta changes for graphs that use these, so their `graphHash` changes.
- ee7825a: A `pikkuWorkflowGraph` the compiler cannot convert now fails the build with PKU646 instead of being compiled with the unreadable part left out. It refuses a node entry or key that cannot be read, a non-literal function name, a `config` entry for a node that is not in `nodes`, a config that is not an object literal, an unknown option (including the removed `onError`, which names `recover`), and an option value it cannot represent (`compensate` other than `false`, a non-literal `retries`, `retryDelay`, `mode` or `notes`, or a `next`, `recover`, `forEach` or `input` it cannot read). Go and Rust emit the same message.

  It also refuses a `next` or `recover` target that is not a node of the graph, a `template(...)` placeholder with no matching argument, an unknown top-level key, and a graph `name` that is not a string literal.

- 63a6031: A `pikkuScenario` body now compiles to a graph under the workflow DSL rules, and the runtime runs only that graph. The graph holds each scenario call as one generic `wireCall` node (a wire method name and expression arguments) that core calls without knowing what it does; `@pikku/test` provides the methods, resolves the virtual user a call names, and fails a step whose virtual user the run was not given. Only the scenario API compiles to a `wireCall`, and the scenario's meta lists them as `wireMethods`. `virtualUsers.x` in a guard reads the run's wire. What the compiler cannot convert fails the build with `PKU679`, worded for a scenario author:

  - a scenario takes no services: `{ logger }`, `{ config }` and `logger.*` are refused (`PKU673` now lists every destructured service). Log from a `pikkuScenarioStep`, or assert on a step's result.
  - an inline `scenario.do(name, async () => …)` closure, and a bare `virtualUsers.x.invoke(…)` or `.converse(…)`, are refused. Move the call into a `pikkuScenarioStep`.
  - a virtual user that is computed (`virtualUsers.a ?? virtualUsers.b`, `Object.values(virtualUsers)[0]`), `Date.now()`, `JSON.parse`, a module const that is not a literal and a computed object key are refused. A regular expression in `expectError`'s `matches` is refused too: write the text the message must contain. A `virtualUser` must be `virtualUsers.x` of the scenario's own third parameter, or a `const` name taken from it (a lookalike, a value from `data` or a step result, a destructuring default or a shadowed name is refused), and an `expectEventually` or `waitFor` predicate takes one parameter.

  For every DSL workflow, a `catch (e)` binding now carries `e.status` beside `name`, `message` and `code`, and `Boolean(x)` and `JSON.stringify(x)` (one argument) are allowed in a body. The seven scenario examples the CLI scaffolds from no longer log. See the 0.13 migration guide.

  The compilers also stop reading a literal `0`, `false`, `''` or `null` as absent: an `inputExpr` of `0`/`false`/`null`, and the `times`, `atLeast`, `atMost`, `calledWith`, `within`, `interval`, `matches` and `reference` options of a scenario call, now reach the graph (`times: 0` used to read as "called at least once"), and a `description` on a `workflow.do` call reaches its node. The runtime throws, as the body did, for a node that names a virtual user the run was not given and for a `scenario.context` write through a missing value, and a scenario run whose definition changed fails with `VERSION_CONFLICT` instead of resuming without its scenario wire.

  Core calls a scenario's wire methods only when the graph lists them in its `wireMethods`, the run extension declared them (`decorateWorkflowWire` now returns `{ methods, readable }`) and the wire holds them as its own functions; the `["wire", …]` expression root reads only declared properties and never a function; and each call of a lambda argument gets its own evaluation budget. `runScheduledTask` is a recorded step, a `return await scenario.do(...)` returns the call's result, and `@pikku/knowledge`'s hollow-scenario check, `@pikku/test`'s scenario coverage and `pikku graph` read the scenario's `wireCall` nodes.

- Updated dependencies [ee7825a]
  - @pikku/inspector@0.12.129

## 0.12.23

### Patch Changes

- ea76001: Audited functions now get their wire services:

  - On a channel, an audited route or lifecycle function builds its own wire services for the call, instead of reusing the ones built once for the connection, so its database writes are recorded. Other routes keep the connection's.
  - A service the factory was handed, such as a singleton, is no longer closed after the call.
  - `audit` set through a spread is now detected.

  Run `pikku all` again to update the generated metadata.

- e1951a8: A DSL workflow ending in `return await workflow.do(...)` returns that step's result again. Since workflows run from their compiled graph, the returned step compiled to a plain step and the workflow's output was `undefined`.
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

- dbfc0f8: An approval gate's schema in a `pikkuWorkflowFunc` must now be an exported module-level const (`export const Decision = z.object({...})`); anything else fails the build with PKU641. Generated code imports it and registers it with the new `addWorkflowApprovalSchema` (`@pikku/core/workflow`), so workflows with an approval gate also run from their compiled graph and still validate the decision with the real schema.
- 3ec904b: DSL workflows may declare variables inside blocks (`const r = await workflow.do(...)` inside an `if`, a loop or a `try`), and a parallel loop body may choose its one step per item with `if` or `switch`.
- 5a9331c: A `pikkuWorkflowFunc` body that uses anything outside the workflow DSL (a call to a helper function, an unknown name, `while`, `break`, `JSON`, a service, ...) now fails the build with PKU641 and says how to fix it, instead of compiling to a graph that silently drops or guesses that part.
- 068d2d7: A ternary (`a ? b : c`) is allowed in `pikkuWorkflowFunc` workflows; it compiles to an expression tree instead of failing the build with PKU641.
- 394ef48: A DSL workflow's compiled graph now carries every value its body computes, as expression trees: conditions, assignments (`=`, `+=`, `++`, `.push`, `obj.a = ...`), step inputs and names, loop sources and return values. Loop bodies keep their assignments and branches, a local variable is no longer read as an input field of the same name, and `throw new Error(...)` compiles to a fail step. `@pikku/core` gains the evaluator for those trees.
- 7e232c1: `try { ... } catch (e) { ... }` is now allowed in `pikkuWorkflowFunc` workflows: a step that fails after its retries (or a `throw`) runs the catch with `e` as `{ name, message, code }`. A workflow pausing, suspending or being cancelled is never caught. `finally` is not supported.
- 0c92dea: New `workflow.waitFor(name, { check, input, until, every, timeout })`: calls the `check` RPC every `every` until `until(result)` holds or `timeout` passes, as durable steps and sleeps (no worker is held). It resolves to `{ timedOut, result, attempts }` and does not throw on timeout. Usable in `pikkuWorkflowFunc` workflows.
- 87d34ce: A function's Zod `output` is now typed from the schema's output side. A field with `.default()` or `.prefault()` is required there, as it is in `z.output`, where before it was printed optional (the input side). A workflow step that returns the result of `workflow.do(...)` now matches the function's own output type. Inputs are unchanged.
- Updated dependencies [07f6c52]
- Updated dependencies [ea76001]
- Updated dependencies [1bd1a93]
- Updated dependencies [8100875]
- Updated dependencies [87d34ce]
  - @pikku/inspector@0.12.128

## 0.12.22

### Patch Changes

- 4221f42: A `pikkuAttentionFunc` is no longer registered as an RPC and no longer gets an input or output contract. `pikku all` stops reporting PKU463 for it, and it leaves the internal RPC map, where calling it would have failed with `MissingSchemaError`. Its body is still checked like any function.
- b6537c1: Attention works across instances and per-unit deploys. The generated timer and `refreshAttention` run each attention func with `rpc.invoke`, so an attention func is an unexposed RPC again, with a `{ projectKey }` input and score output the inspector declares. An app's own attention func is `remote`, so a split deploy with `scaffold.meshRpc` can route to it. A `timeout` must be a number literal. `@pikku/kysely` gains `KyselyAttentionResultStore` on a new `pikku_attention` table, provided by `pikku dev` and `pikku serve` when there is a database. With a `leaseService`, timer checks on different instances do not overlap for the same project and widget unless a check outlives its lease. A manual refresh takes no lease.
- c85dd4f: Functions with `audit: true` now always run `createWireServices`. A function that read only singleton services was marked `singletonServicesOnly`, so a factory that wraps `kysely` for auditing was skipped and its database writes were not recorded. Run `pikku all` again to update the generated metadata.
- e212b3e: Collections: a list filters and sorts by the type of each column. New filter operators `contains` (text, email, url; at most 200 characters, with `%`, `_` and the escape character taken as plain text), `startsWith` (text), `isEmpty` (a missing value, and an empty text), `between` (inclusive, either order), `not` and `notIn` (both keep a row with no value); `in` and `notIn` take up to 100 values and a sort up to 2 columns. `list.filter` and `list.sort` are `true` (or left out) for every readable column that has behaviour (never a `pii`, secret, hashed, sealed or json column, which also fail the build when named; a long text, rich text and a picture only filter by `isEmpty`, rich text and a picture do not sort), or a list of columns, which is then all that may be filtered or sorted. `false` is refused with a message pointing to `true` or a list (a build that said `false` now fails; say `true` or name the columns). A relation column sorts by the title of the record it links, so it is left out of the default sort when that title is `pii` or secret, and naming it in `list.sort` or `list.initialSort` fails the build. `list.search` refuses a `pii` column. New `list.initialSort`: the order a list opens in when a request gives no sort, up to 2 entries, each a column or `{ column, direction: 'asc' | 'desc' }` and each allowed by `list.sort` (a request that sends `sort: []` gets primary-key order). An addon's own collection is not defaulted: it must name its columns (`true` fails the build there) and refuses `list.initialSort`; an addon's handlers keep the operators they know. `list.filter` and `list.sort` may name any column a row holds, not only those in `list.columns`.

  Migration: a collection that said `filter: false` or `sort: false` now fails the build; say `filter: []` / `sort: []` to allow none, or leave it out for every column.

  The `filter` of a list request is one object over the collection's own columns, and `and`, `or` and `not` nest it: `{ or: [{ and: [{ price: { gt: 50 } }, { bounceRate: { gt: 40 } }] }, { and: [{ price: { lt: 50 } }, { bounceRate: { gt: 20 } }] }] }`. An object of columns holds every condition in it; a group is never mixed with a column key and never empty; a bare array is not a filter. A filter nests groups up to 3 deep and holds 20 conditions, 100 values and text of 200 characters. A column named `and`, `or` or `not` fails the build when it is filterable. `not` is the complement: a row with no value is one it brings back. An addon's handler gets the tree as `query.filter` (the former `query.conditions` list is gone). The generated client type of a filter is a named recursive alias (`CollectionItemFilter`), and the request's JSON schema refers to it with `$ref`; `zodToTypeText` in `@pikku/inspector-go` prints a zod schema that refers to itself and has an `id` (`.meta({ id })`) as a type of that name rather than `any`, and prints a strict object without the `[key: string]: never` that forbade its keys.

  A list row carries every readable, non-secret, non-`pii` column, so an existing app's list responses and generated list schemas gain fields; `list.columns` stays the set shown by default. `describeCollections` is additive: `list.available`, `list.initialSort`, per field `filterable` (operator names) and `sortable`, and `system` (the primary key as 'Reference number' and `createdAt` / `updatedAt` columns of a timestamp type).

  Text sorts without regard to case, with numbers inside it by value ("Lesson 2" before "Lesson 10"), a number or time by value, a missing value last in both directions, a relation by the title of the record it links, and the primary key last. SQLite builds the key with a recursive query, Postgres with a regular expression (no ICU collation needed), other engines by length then text.

  The generated list functions also answer `totalCount` (the rows matching the filter and search, whatever the page), so their output is the shape of `ListOutput` that the generated infinite-query hook detects. `nextCursor` stays an offset into the same query. An addon's list may leave `totalCount` out.

  The filter, sort and page logic is no longer written into each project's `collection-runtime.gen.ts`: `@pikku/core/collections` now exports `collectionFilterTree`, `collectionFilterOperators`, `collectionListDefaults`, `collectionPage` and the other helpers, and the new `@pikku/core/collections/sql` entry exports the Kysely SQL for a filter and a sort (`collectionWhere`, `collectionSort`). `kysely` is an optional peer dependency of `@pikku/core`, needed only for that entry. The generated runtime re-exports them, so generated functions are unchanged.

  On MySQL, the text sort and the `contains`, `startsWith` and `isEmpty` filters cast to `CHAR`, the one string type MySQL accepts; Postgres and SQLite keep `TEXT`. A column named in a collection's `pii` that `list.columns` does not show is no longer added to the rows a list reads, and a reference to a column that is not another collection's primary key is a plain value, so a personal title behind it does not refuse its sort.

  `AjvSchemaService` compiles a schema that declares JSON Schema 2020-12, which is every schema made from zod, with Ajv's 2020-12 validator, and the draft-07 schemas made from TypeScript types with the draft-07 one as before. A zod input schema used to fail to compile under it (the 2020-12 `$schema` and `prefixItems` were refused).

- ca4cffb: A harness can declare its agent (prompt, skills, tools, extensions, MCP servers, variables and a `talk`
  override) and the paths it may change. `@pikku/harness/pi` gains `piProfile`, an open conversation
  (`piSession`), and `piAgent` can fork a conversation and be steered while it builds.
- 035b284: Both inspectors report PKU124 for a spread or computed key in a harness, its agent, `talk` or an MCP server, or in a
  gate or gate agent, instead of leaving what it holds (a `writes` among them) out of the meta.
- 8dc3d59: `@pikku/inspector-go` is now the Go engine only: the `pikku-inspect` binaries and a loader. `binaryPath()` says where this platform's binary is (`PIKKU_INSPECTOR_GO_BIN`, `prebuilt/`, `bin/`, beside the executable). The wrapper (`inspect`, `InspectorSession`, the helpers, the protocol) moved to `@pikku/inspector/native`, and the Rust engine ships in `@pikku/inspector-rs` instead of under this package's `prebuilt/`. `setInspectorEngine`, `findInspectorBinary` and the other engine-selection exports are gone: choosing an engine is the CLI's job.
- 29ebd71: `wireMCPResource` and `wireMCPPrompt` no longer fail the build with PKU463 for a function that is not exported. Its output defaulted to `MCPResourceResponse` or `MCPPromptResponse` without a schema being generated for it.
- 55134eb: PKU463 (a function contract names a schema that was never generated) is now a critical diagnostic, so `pikku all` exits nonzero instead of printing an error and finishing. Calling such a function throws `MissingSchemaError` at runtime, so the build is where it has to stop.
- ef9ec16: Remove `writeJsxStyle` and `JsxStyleError` from `@pikku/code-edit`, and the `writeJsxStyle` helper from `@pikku/inspector-go` and the `pikku-inspect` binaries. Callers write Tailwind classes themselves, with `readJsxProps` and `writeJsxProp` still available for literal props.
- 55134eb: The schema program now imports every declared input and output type by name, instead of finding it only when some other imported file happened to import its file. A cold `pikku all` on an addon such as `pikku-admin` (whose `#pikku/addon/function` barrel does not exist until the first pass writes it) no longer reports PKU463 for 8 contracts whose schemas were then generated on the second pass. The Rust inspector gets the same change so the two stay identical.
- Updated dependencies [c85dd4f]
- Updated dependencies [8dc3d59]
- Updated dependencies [55134eb]
- Updated dependencies [29ebd71]
  - @pikku/inspector@0.12.127

## 0.12.21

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

- 960c49a: The inspector records in each function's meta `throws`: every `new X(...)` of a `PikkuError` subclass in its own body, including one built in a factory such as `executeTakeFirstOrThrow(() => new X())`, with the status and message of its `addError` when the class is in the project. `errorsOfFunction` merges these with the declared `errors` and the 401 and 403 a session and permissions imply, so mocks can give one error example per class.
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
  - @pikku/inspector@0.12.126

## 0.12.20

### Patch Changes

- 34929df: Experimental harness declarations: `pikkuHarness`, `pikkuHarnessGate` and `pikkuHarnessGateAgent` in `@pikku/core/harness`. Both inspector engines read them; `pikku all` writes `.pikku/harness/pikku-harness-meta.gen.json` and the `HarnessGateName` union, and refuses a harness that lists an undeclared gate (PKU157). Gates carry `harness: true`, `failOn` and `writes` in their function meta and are left out of the app's registrations, schema register and every deployment unit. Nothing runs a harness yet.
- d340ea3: Harness gates are declared. A `pikkuHarnessGate` gets `wire.gate` (`worktree`, `base`, `attempt`, `changeId`, the run's `input`, `scratch`, `signal`, `tool(name)` for a binary pinned for the run, and `runCli`) and may list the rules a person can waive (`waivable`). A gate that writes nothing keeps `writes: []` in its meta. PKU644 no longer reports a complex workflow, whose inline steps (a harness run's) are not in its graph. `pikku changes done` runs its check and page compare with the running CLI, asynchronously, and no environment variable turns them off (`PIKKU_CHANGES_CHECK_GATE`, `PIKKU_COMPARE_GATE` are gone). `pikku changes next` takes `--merge-one`, and `--no-merge` replaces `PIKKU_CHANGES_NO_MERGE`. The changes addon's source may not import `spawnSync`, `execSync` or `execFileSync` (oxlint).
- 0a6fe35: The Rust inspector, which the CLI runs by default, now handles `live` scopes as the Go inspector does. It reads `live` from `defineScope`, refuses one that is not a literal `true` or `false`, and sets `liveScopes` on every function that requires a live scope, directly or through an ancestor. Without it a function behind a live scope ran on the session's cached grants, so with `scopesTtlSeconds` set a revoked grant kept working until the cache expired. Run `pikku all` again to rewrite the function metadata.
- 080bd26: The Rust inspector no longer aborts when two schema files reach a module that fails to link. A module that re-exports an unavailable package with `export * from`, or that uses `Intl` while it loads, now converts. A schema built from either is still reported as an error.
- 7aaecc6: The public surface doc describes `pikkuFunc` and `pikkuSessionlessFunc` by the overloads that take a body. An overload tagged `@hidden` stays out of an export's signature and option keys, and the mock overloads carry that tag. The `pikkuAuth` and `pikkuApprovalDescription` examples are real code from the online-shop template, so neither shows an escaped code fence.
- aaad408: Contributors are removed, with `@pikku/core/contributors`, `wireAddon({ contributors })`, the contributors command and config keys, and a deploy provider's `contributorSupport`. Services are ordinary code in three layers: a host's platform services (`createPlatformServices`, named by a deploy provider's `platformServicesModule(ctx)` or by `--platform-services`), `pikkuServices` and `pikkuWireServices`. Only the platform layer receives the raw environment. A `kysely` the platform module returns gets the app's column coercion map. See docs/MIGRATION.md.
- Updated dependencies [6f7b3a1]
- Updated dependencies [34929df]
- Updated dependencies [d340ea3]
- Updated dependencies [32d3ae5]
- Updated dependencies [fdca6f2]
- Updated dependencies [aaad408]
  - @pikku/core@0.12.163
  - @pikku/inspector@0.12.125

## 0.12.19

### Patch Changes

- a6a1b07: `srcDirectories` is no longer read (the loader accepts and ignores it). A project's packages are found by role markers instead of keys in the root config: the root `pikku.config.json` holds every setting, and a workspace package's own `pikku.config.json` is only a marker. `"main": true` marks the one package that owns the wirings and services (inspected in place by the root); an `"addon"` section with a `"namespace"` marks each addon. The root finds them in its package.json `workspaces`, never in `node_modules`, `.pikku`, `dist` or a nested fixture. Zero or one `main` is allowed (a project with none is its own main); two is an error naming both, and so is a workspace package config with neither marker or with both. `base` and `addons` in the root config are refused with a message pointing at the markers. Root `pikku all` runs each addon in dependency order, then the main package, then assembles the backend SDKs. The main package's config holds only `"main": true` (any other key is refused, pointing at the root), and its pass reads the root's config, so its environments, scenarios, scaffold and db come from the root while it inspects only its own directory into its own `.pikku`; an addon's pass reads its own config; a backend filter can select an addon with `names: ["<namespace>:*"]`. The inspectors take a `baseDir` and PKU368 reports an addon service the project's `SingletonServices` does not provide (a wire service does not count), for every function of the addon. A `wireAddon` is matched to an addon by package: exactly one call may point at each addon, under its `namespace`; a different name or a second call is an error, an addon nothing wires is a warning. The scaffold and `pikku new` files are written in the main package. `pikku validate` checks the root, not the main package, as the project. See docs/MIGRATION.md.
- Updated dependencies [140d08a]
- Updated dependencies [a6a1b07]
  - @pikku/core@0.12.162
  - @pikku/inspector@0.12.124

## 0.12.18

### Patch Changes

- 6da4140: `srcDirectories` is no longer read (the loader accepts and ignores it) and two keys replace it: `base`, the one package that owns the wirings and services (inspected in place by the root), and `addons`, the addon directories each with a required `namespace`. Root `pikku all` runs the addons in dependency order, then the base, and assembles the backend SDKs; a backend filter can select an addon with `names: ["<namespace>:*"]`. The inspectors take a `baseDir` and PKU368 reports an addon service the project's `SingletonServices` does not provide (a wire service does not count), for every function of the addon. A `wireAddon` is matched to an addon by package: exactly one call may point at each addon, under its `namespace`; a different name or a second call is an error, an addon nothing wires is a warning. The base lives inside `rootDir`, and the scaffold and `pikku new` files are written in it. `pikku new addon` writes a `namespace`. See docs/MIGRATION.md.
- fa51478: A list function's generated input schema now comes from the real `ListInput<F, S>`. `filter` is the recursive `Filter<F>` through `$ref`, `sort.column` is an enum of the declared sort columns, and the fields of F are no longer merged into the top level. `pikku-inspect` also reports `PKU492` (error) when a generated input or output schema contains an `unknown` that the source did not declare, or any `never`. `LeafFilter` no longer admits `undefined` for optional fields.
- 21eb299: A function can be declared `mock: true`: input and output, no `func`. `pikkuFunc` and `pikkuSessionlessFunc` refuse a config with both or neither. The inspectors (Go and Rust) record `mock: true` in the function meta and keep the function in every map and client, but leave it out of the version manifest. Calling a mocked function on a backend fails with a 501 naming it. `pikku info functions --mock` lists the mocked functions, `pikku meta functions` shows the flag, and `pikku validate` reports each one as an error (a warning under `--skipDeployChecks`).
- Updated dependencies [6da4140]
- Updated dependencies [cbfc133]
- Updated dependencies [5bee160]
- Updated dependencies [fa51478]
- Updated dependencies [21eb299]
- Updated dependencies [57ddb6d]
- Updated dependencies [2d788a3]
  - @pikku/inspector@0.12.123
  - @pikku/core@0.12.161

## 0.12.17

### Patch Changes

- b2fe534: Add `wireContributors({ package, contributors })` to opt a package's deploy contributors in without declaring an addon, put the deploy provider on the contributor platform, and add a `nats` contributor in `@pikku/queue-nats` that replaces the in-memory queue and scheduler in standalone deploys only. It attaches to the stage's own JetStream stream (`pikku_<project>_<stage>`) as a restricted user and needs `NATS_URL`, `NATS_USER`, `NATS_PASSWORD`, `PIKKU_PROJECT` and `PIKKU_STAGE`; it refuses to start without them.
- 0d0762f: `wireContributors` is refused with PKU362 when the same package is wired by two calls, or when an entry is a spread, shorthand or computed property that could change the package or contributor list. Before, the second call replaced the first and a spread or shorthand was skipped silently.
- f6753b2: A Pikku `wire*` call (`wireHTTP`, `wireChannel`, `wireContributors`, `wireAddon`, `wireRemoteAddon` and the rest) inside a function is now a critical diagnostic, PKU367. Calls at the top level of a file are unchanged. Move the call out of the function; a wiring that depends on a name only a function knows has to be declared once per name instead.
- Updated dependencies [b2fe534]
- Updated dependencies
- Updated dependencies [f6753b2]
  - @pikku/core@0.12.160
  - @pikku/inspector@0.12.122

## 0.12.16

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
- Updated dependencies [278f2d5]
- Updated dependencies [83e1d1f]
  - @pikku/core@0.12.159
  - @pikku/inspector@0.12.121

## 0.12.15

### Patch Changes

- 5679af0: Breaking: `db/annotations.ts` is removed. Column annotations (`security`, `form`, `keyId`, `classification`, `kind`, `tsType`, `format`, `description`) are declared only on the columns in `db/tables.ts`; a table the migrations create is declared `declareOnly: true`. `pikku db migrate`, `generate`, `check` and `pikku validate` refuse a project that still has `db/annotations.ts`, pointing at docs/MIGRATION.md. `pikku db annotate`, `.pikku/db/classification-map.gen.d.ts` and `DbClassificationMap` are gone. `db/annotations.gen.json` is still written, now from the declaration alone, and removed when there is no `db/tables.ts`. The PKU910 hint, error messages, docs and skills name the column in `db/tables.ts`.
- 4c2f5c4: `pikkuFunc({ telemetry: { spans } })` sets whether a function's invocations record a span: `'on'` (the default: record unless the caller is unsampled), `'off'` (never, nor the calls it makes), `'always'` (record even under an unsampled caller, as a root of the same trace, and record the calls it makes) or `{ sample: p }` (record a call that starts a trace with probability `p`, from 0 to 1; under a caller, follow it). The decision is made once when the call starts and carried in the trace's sampled flag (`traceparent` flags `00`/`01`), so RPC calls, queue jobs, scheduled RPCs and workflows started by the call follow it. Logs, audit entries, analytics and errors are unaffected. `addFunction` refuses an invalid value. Both inspectors write the setting to the function's metadata as `telemetry`.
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

## 0.12.14

### Patch Changes

- 71ba80d: The generated metadata now says how things are reached. Each CLI program lists its `entrypoints` from `cli.entrypoints` in pikku.config: `{ type: 'local' }` for a CLI that runs the app in-process, `{ type: 'channel', channel, route }` for one that talks to a running app, with the same default name (`<program>-cli`) and route (`<globalHTTPPrefix>/cli/<program>`) the generated channel registers. A webhook source with `verify`, written out or as a shorthand `verify,`, records it as `verify: { kind, header?, algorithm? }` (`hmac`, `token`, `publicKey` or `function`; header and algorithm only when written as string literals) beside the `credential` that holds its secret. A shorthand `verify,` now also declares that secret credential, which it previously skipped. Behaviour change for apps that set `globalHTTPPrefix`: a channel CLI client generated without a configured `route` now connects to `<globalHTTPPrefix>/cli/<program>`, the route its channel is registered on. It previously left the prefix out and connected to the wrong URL. Apps without `globalHTTPPrefix`, or with an explicit `route`, are unaffected.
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
  - @pikku/inspector@0.12.120

## 0.12.13

### Patch Changes

- 9bdfec9: A virtual user can declare `backend`, the backend it signs into. `pikku scenario run` builds one HTTP virtual-user set per backend, each against that backend's url in the run environment.
- 7763691: A `pikkuWorkflowFunc` body that uses a construct the workflow graph cannot show now fails with `PKU641` instead of being dropped from the graph while still running on replay. Newly rejected: `forEach`, `reduce` and a bare `map` that wraps workflow calls or stands as a statement, ternary expressions (use `if`/`else`), a `Promise.all(x.map(...))` that does not match the parallel fanout shape (the message says which part did not), and what replay would repeat: `Date.now()`, `new Date()`, `Math.random()`, `crypto.randomUUID()` and `await` of a call that is not a workflow step. `for..of` and `Promise.all(items.map(...))` stay valid, and `pikkuWorkflowComplexFunc` and scenarios are unchanged. The `online-shop` checkout and the field-service quote approval and a few verifier workflows were rewritten to match. See `docs/MIGRATION.md`.
- Updated dependencies [bcdb663]
- Updated dependencies [9471201]
- Updated dependencies [7ff1d77]
- Updated dependencies [70e4eee]
- Updated dependencies [9bdfec9]
  - @pikku/core@0.12.155
  - @pikku/inspector@0.12.119

## 0.12.12

### Patch Changes

- 502ad55: A `pikkuPermission` that never uses its `data` argument is now reported as PKU586, because it should have been a `pikkuAuth`. It is a warning, and a critical under `pikku all --strict-meta` and `pikku validate --strict --codegen`, which now runs codegen with `--strict-meta`. The inspector reads these cases, and anything that cannot be determined is left alone. `pikku doc PKU586` explains it. `pikku new permission` now scaffolds a `pikkuAuth`. See docs/MIGRATION.md.
- 54173f6: `pikkuPermission` now refuses a call with no session without running the check, like `pikkuAuth`, so `session` is always defined inside a check. `skipWithoutSession: true` on either makes the check pass with no session instead, and the function decides what that caller may see. A check without it on a sessionless function, directly or as a global permission, is now the error PKU587. `pikku doc PKU587` explains it. See docs/MIGRATION.md.
- 81ff938: Add `pikku graph <functionId>`, which joins the generated meta for one function: the routes, channels, schedulers, queues, triggers, MCP and CLI wirings, workflow steps, agent tools and functions that call it, what it invokes or starts, and the permissions and middleware that gate it. Add `--json` for the full record. The output has no `unresolved` section: the build refuses what would hide an edge, and the command prints nothing but the graph on stdout (no banner). An unknown id lists near matches.

  The inspectors (Go and Rust) now fail the build on four code gaps, all critical with no opt-out. `PKU941`: `rpc.invoke`, `rpc.mesh` and `rpc.startWorkflow` with a computed name (it was a warning; a `const` string literal is accepted). `PKU942`: handing the wire itself (`wire`, `rpc`, `http`, `channel`, `queue` and the other capability members, matched by symbol) to a function declared outside the handler, as an argument to a call or `new`. Closures that only call the wire, functions declared inside the handler, data read from a wire, and callees declared in a `@pikku/*` package are allowed. `PKU943`: a computed rpc name in `workflow.do` or `workflow.expectEventually`. `PKU944`: an `invokes` or `startsWorkflows` name that is not a function, workflow or wired addon function. See `docs/MIGRATION.md`.

- 031aeed: The Rust inspector records `auth` and `expose` on workflows, treats a workflow as session-requiring unless it declares `auth: false`, and refuses a `workflow.approval()` with no `approvers` (PKU645), the way the Go inspector does, so the two agree on every project
- 1be4b68: A workflow or agent with `auth` unset now requires a session, like any function, and only an explicit `auth: false` is anonymous. The generated routes take an optional session and leave the decision to the declaration: they reach only `expose: true` names, through `rpc.exposedAgent` and `rpc.exposedWorkflow`, which hold the `expose` gate the way `rpc.exposed` does, so generated code holds no access logic, and a start records who started the run; the workflow judges its own auth, scopes, permissions and input when it runs, so a refused start leaves a failed run. Status, streams and approve look the workflow up by name, confirm the run belongs to it and check its owner. A run with an owner is only for that owner. A run stores only its owner's user id and loads the session from `sessionStore` every time it executes, running the full checks each time, so a permission revoked mid-run stops it; a run with an owner and no `sessionStore` stops with an error. Schedules and triggers with no user need `auth: false`; see `docs/MIGRATION.md`.
- Updated dependencies [be90d6c]
- Updated dependencies [2e4e7ab]
- Updated dependencies [502ad55]
- Updated dependencies [54173f6]
- Updated dependencies [81ff938]
- Updated dependencies [1be4b68]
  - @pikku/core@0.12.154
  - @pikku/inspector@0.12.118

## 0.12.11

### Patch Changes

- e5a83ec: A `workflow.approval` whose outcome is bound to a variable now appears in the workflow graph and `plannedSteps`, so branching on the decision works and PKU644 no longer fires on a gated workflow. Both inspector engines only read the gate as a bare `await workflow.approval(...)` or an assignment, never as `const decision = await workflow.approval(...)`. Destructuring the outcome now fails with PKU641 instead of losing the gate, and a gate assigned to a variable declared with a literal stays a gate. See docs/MIGRATION.md.
- daca7c7: `pikku doc ContentService` now prints the service's methods, its real name on `services` (`content`), and the whole upload, save, read and agent attachment loop from `templates/online-shop`. Every interface read straight off a package had been printing no keys at all, which `collectSurface`'s new `ownMembers` option fixes for `email`, `eventhub`, `webhook` and the rest too.

  `pikku dev` and `pikku serve` now honour the `content` block in `pikku.config.json`. It was never read, so `sizeLimit: '10mb'` in the starter and the online shop did nothing and uploads over 1mb were refused. A key set in `createConfig` still wins.

  The content docs no longer claim bucket policies that nothing enforces. The `file-upload` example now passes `visibility` on the read, which closes a hole where a caller could claim `public` to skip the owner check and receive a signed URL to another user's private file.

- 0e75982: `pikku doc` now shows the doc comments of everything exported from a `.tsx` file, which is every `@pikku/react` hook.
- 2121973: `pikku doc` now answers more from one call. `TypedWorkflow.do` and the `func`, `input`, `output` and `permissions` keys of function factories are listed, because the surface keeps documented keys of generated files. `WorkflowApprovalOptions`, `ApprovalOutcome`, `WorkflowStepOptions`, `ListInput`, `ListOutput`, `Filter` and `defineVirtualUsers` are reachable from their barrels. New doors cover `@pikku/react` and core exports with no barrel: `PikkuWire`, `telemetryOuter`/`telemetryInner`, `definePlugin`, outgoing webhooks, `EmailService` and `EventHubService`. Corrected the `wireAddon` `tags` doc, which is added to function tags at runtime, and the online-shop `limit` cap.
- Updated dependencies [e5a83ec]
- Updated dependencies [daca7c7]
- Updated dependencies [0e75982]
- Updated dependencies [2a90c35]
- Updated dependencies [2121973]
- Updated dependencies [942c8ba]
- Updated dependencies [fa8c796]
- Updated dependencies [54def56]
  - @pikku/inspector@0.12.117
  - @pikku/core@0.12.153

## 0.12.10

### Patch Changes

- f585fc5: The Rust inspector now converts Zod schemas that import a package under `node_modules` (such as `defineAnalyticsEvents` from `@pikku/core/analytics`) and finds `zod` installed beside the schemas rather than at the project root, so `pikku all` no longer fails with `Cannot find module 'zod'` or `Could not convert Zod schema ... without Node` on a bun or pnpm workspace.

## 0.12.9

### Patch Changes

- 90e6a50: `pikku all` no longer hangs when the schema helper fails to exit. The inspector takes the helper's answer as soon as it is complete and stops the process, and a helper that never answers now fails after two minutes with a clear error. Set `PIKKU_VENDOR_SCHEMA_TIMEOUT_MS` to allow longer.
- 91e7fc8: The Rust inspector (`pikku-inspect-rs`) can now be selected beside the Go one with `PIKKU_INSPECTOR=go|rs`, `--inspector` or the `inspector` key of `pikku.config.json`, with `PIKKU_INSPECTOR_RS_BIN` to point at a binary; `@pikku/inspector-go` ships it for linux-x64, linux-arm64 and darwin-arm64. The default engine is now Rust; set `PIKKU_INSPECTOR=go` for the Go reference.
- 7aedf4e: Fix Cloudflare Workers apps crashing at startup: `@pikku/inspector-go` read `import.meta.url` when the module loaded, which a Workers bundle does not have. The package paths are now resolved when the binary is first used.
- 8d4195c: Schema generation treats `NoInfer<T>` as `T` in both inspectors instead of failing with `unknown intrinsic method: NoInfer`
- c254266: The TypeScript inspector engine is retired: `pikku-inspect` (the Go binary built on typescript-go) is the only inspector. No Pikku package depends on TypeScript 6 any more.

  - `@pikku/cli`: the `--inspector` flag, the `PIKKU_INSPECTOR` variable, the `inspector` key in `pikku.config.json`, `pikku inspector parity` and `pikku experiment native-comparison` are removed. A CLI with no `pikku-inspect` binary for its platform fails at inspection and names `PIKKU_INSPECTOR_GO_BIN`; it no longer falls back.
  - `@pikku/inspector` keeps only its types, `ErrorCode`, serializers and data helpers, and drops its `typescript`, `ts-json-schema-generator`, `zod`, `tsx`, `path-to-regexp` and `openapi-types` dependencies. `inspect`, `analyzeProgram`, `finalizeInspectorState`, `collectSurface`, `readModuleSpecifiers`, `readJsxLiteralText`, `readTsconfigOutDir`, `findWireRemoteAddonSpecs` and the `./lite`, `./finalize` and `./schema-generator` entry points are gone; `InspectorState` has no `typesLookup` or `program`, and `InspectorOptions` has no `oldProgram` or `sourceFile`. `./surface` exports the surface types only.
  - `@pikku/inspector-go` gains the helpers that replace the compiler API (`readSyntaxErrors`, `scanMessageUsage`, `readJsxProps`, `writeJsxProp`, `writeJsxStyle`, `findPikkuCall`, `readImports`, `findWireRemoteAddonSpecs`, the `scan*` source checks), an `InspectorSession` for the type-checking `serve` process, and the Zod helpers the Node schema fallback uses. `output.schema.json` lists `stats.filesReused`.
  - `@pikku/code-edit` and `@pikku/n8n-import` no longer depend on `typescript`. `TypeScriptService.diagnostics()` is now async and the service has a `dispose()` method; the console's `get-file-diagnostics` awaits it.

- Updated dependencies [c254266]
  - @pikku/inspector@0.12.115

## 0.12.8

### Patch Changes

- 5d48c4a: A screen can also set `defaultChat: false` to hide Studio's general Chat tab beside its agent tab (with no `agent`, the screen has no chat). It defaults to `true`, must be a boolean literal (PKU345 otherwise), and is recorded only when declared.

  The agent and its skills ship in the addon's package: `pikku new addon <name> --ui` now puts `agents` and `skills` in `package.json` `files`, and writes the `studio` block Studio links an addon by, `"studio": { "addon": "<name>", "ui": "./src", "messages": "./messages/{locale}.json" }`. `pikku all` fails with PKU366 when a `files` list leaves out `agents/` while a screen names a valid agent the addon ships (one that is already PKU365 gets that error alone), or leaves out `skills/` while the addon has a `skills/<name>/SKILL.md`. A package with no `files` field is not checked.

- dfc98a4: Port the classification scan to the native inspector. `pikku all --security` on
  the default engine silently skipped PKU910, PKU953 and PKU954, so a secret or
  personal data reaching a log or a sessionless return type went unreported. The
  checks now run in Go with the same messages as `@pikku/inspector`.
- 8a61814: Refuse `permissionsInBody: true` in the native inspector unless the project sets
  `allow: { permissionsInBody: true }`, as `@pikku/inspector` does (PKU576). The
  native engine ignored the opt-in, so the flag silenced the exposed-and-ungated
  audit in every project.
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
  - @pikku/inspector@0.12.114

## 0.12.7

### Patch Changes

- edd7abf: Platform-service contributors are plain objects an addon registers with `defineContributors` (new `@pikku/core/contributors`) and a project opts in to by name with `wireAddon({ contributors })`. `dev.contributors`, `deploy.contributors`, addon `pikku.contributors`, the string-emitting `PlatformServiceContributor` API and its helpers, the adapter `contributors` option and the `devPlatformServicesFile` config output are removed, and a leftover one is a hard error: the CLI refuses the config keys by name and the inspector reports an addon `package.json` with `pikku.contributors` as PKU364 (see `docs/MIGRATION.md`). Contributors can declare `onServerStart` / `onServerStop`, run around the app's server lifecycle in `pikku dev`, `pikku serve`, the generic server entry, standalone and the Cloudflare container entry (which now runs the app's own `serverLifecycle`); on a Worker `onServerStart` is a build error. `ProviderAdapter.contributorSupport` gains a required `runsServerLifecycle`. `@pikku/core` is a new peer dependency of the deploy packages and `@pikku/kysely` of `@pikku/deploy-cloudflare`. The names in `wireAddon({ contributors })` are typed from the addon's published contributors meta, so a name the addon does not register fails `tsc` and completes in the editor. A project gets a generated `#pikku/contributor` (`defineContributors` and `Contributor` typed against its own singleton services, type-only apart from core's helper); addons keep using `@pikku/core/contributors`.
- 8a4233a: Breaking: `pikkuStudio` is now `definePlugin`. An addon declares the screens and nav it brings to Studio with `definePlugin({ title, screens })` from `@pikku/core/addon`. The manifest shape is unchanged; rename the import and the call. `pikku new addon-ui` scaffolds the new name.
- Updated dependencies [3562771]
- Updated dependencies [edd7abf]
- Updated dependencies [8a4233a]
  - @pikku/core@0.12.148
  - @pikku/inspector@0.12.112

## 0.12.6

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
- Updated dependencies [6524233]
- Updated dependencies [2fdd2d2]
- Updated dependencies [fd0c346]
- Updated dependencies [3abfbf4]
- Updated dependencies [28a0d77]
- Updated dependencies [576f2f2]
  - @pikku/core@0.12.147
  - @pikku/inspector@0.12.111

## 0.12.5

### Patch Changes

- c416188: `wireRemoteAddon({ package: '@scope/name@^1.4.0' })` pins a remote addon by version range instead of a devDependency. The first step of `pikku all` resolves the range against the addon registry (`registry` in `pikku.config.json`, default `https://registry.pikkustudio.app`), verifies the SDK's sha512, extracts it to `.pikku/remote/<name>@<version>` and records it in the committed `pikku-addons.lock`. Codegen imports the remote addon's RPC, workflow and agent maps from the SDK, PKU338 checks the SDK against the lock, and `pikku update` reports versioned addons with the exact hand edit (file:line, old and new literal); it never rewrites source, and `--update` only touches package.json. New codes: PKU350 (package not a literal), PKU351 (SDK built for another @pikku/core), PKU352 (integrity mismatch), PKU353 (invalid package spec).
- fda33d9: For an addon, `pikku all` now packs its remote contract into a types-only `.pikku/sdk/` and `<scope>-<name>-<version>.sdk.tgz` at the package.json version (manifest, remote RPC map, exposed workflow map, agent map, and remote/exposed function meta with contract hashes and schemas). The archive is deterministic, and the SDK refuses any import outside itself and `@pikku/core`. Inside an addon, a `remote: true` function typed with generics or a named source type is now critical PKU922: its input and output must be zod schemas.
- c2314ca: Separate the mesh from remote addons, make addon `expose` opt-in, and stop passing remote addon errors through.

  **Breaking — the mesh is renamed.** `PIKKU_REMOTE_SECRET` → `PIKKU_MESH_SECRET`, `POST /remote/rpc/:rpcName` → `POST /mesh/rpc/:rpcName`, `rpc.remote()` → `rpc.mesh()`, `pikkuRemoteAuthMiddleware` → `pikkuMeshAuthMiddleware`, `@pikku/core/remote` (`buildRemoteHeaders`) → `@pikku/core/mesh` (`buildMeshHeaders`), `pikku enable remote-rpc` / `scaffold.remoteRpc` → `pikku enable mesh-rpc` / `scaffold.meshRpc`, and the queue `pikku-remote-internal-rpc` → `pikku-mesh-rpc`. Mesh tokens now use audience `pikku-mesh` and HKDF info `pikku:mesh-session`, so every unit of a split deploy must be released together. `remote: true` on a function is unchanged.

  **Breaking — `wireAddon({ expose })` is opt-in.** Installing an addon no longer puts its `expose: true` functions on `POST /rpc`. `expose: true` on the wiring opens them, a list opens the named ones, and a list can no longer open a function the addon did not declare `expose: true` (PKU343). The "exposed function has no gate" warning moves from the addon's own build to the app that opts in. OpenAPI-generated addons now declare every operation `expose: true`, so their install-time lists keep working.

  **Breaking — `wireRemoteAddon` uses the host's public RPC route.** Calls go to `{serverUrl}/rpc/<fn>` with `{ rpcName, data }` and `x-pikku-remote-contract: 1`; a host answers such a call only for functions that are `expose: true` and `remote: true`. `wireRemoteAddon` gains `expose` (forwarded from `rpc.exposed`, after the caller's `addonMayReach` check), `timeoutMs` (default 30s) and a `headers` hook. `RemoteAddonRequestError` is removed: a registered `PikkuError` named by a 4xx is rebuilt with its status and message, any other 4xx becomes the standard error for its status without the body, and a 5xx, network failure or unreadable body becomes `RemoteAddonFailedError` (502) and is logged on the consumer. A timeout is `RemoteAddonTimeoutError` (504).

- 6fe33e9: Remote addon calls now carry a function version. `pikku versions check` covers `remote: true` functions. The addon SDK records each contract function's `versions` and `latestVersion` and types `fn` and every `fn@vN` in the remote map. A consumer sends an explicit `ns:fn@vN` as it is and a bare `ns:fn` to the newest version in its SDK. On the host, `rpc.exposed` answers a version it no longer serves with a 404 `RPCNotFoundError` instead of falling back to the latest. `RPCNotFoundError` takes an optional message.
- Updated dependencies [c416188]
- Updated dependencies [fda33d9]
- Updated dependencies [c2314ca]
- Updated dependencies [bf1b54c]
- Updated dependencies [6fe33e9]
  - @pikku/core@0.12.146
  - @pikku/inspector@0.12.110

## 0.12.4

### Patch Changes

- a9318bd: Platform service contributors declare `needs` and `provides` and run in the order those require; an unmet need, a key provided twice or a cycle fails codegen by name. Generated `createPlatformServices(env, runtime)` receives the services the entry already built (`runtime.kysely` on standalone, after the database opens). Addons ship contributors in their package.json under `pikku.contributors`, picked up by `pikku dev` codegen and by `pikku deploy plan` / `apply`, which now also pass `deploy.contributors` from `pikku.config.json` to the adapter.
- Updated dependencies [679068f]
- Updated dependencies [a9318bd]
- Updated dependencies [0b0a75d]
  - @pikku/core@0.12.145
  - @pikku/inspector@0.12.109

## 0.12.3

### Patch Changes

- bca0f10: `pikku validate` no longer fails a fresh starter template. The core-import rule now points `@pikku/core/flag` at `#pikku/scopes` and `@pikku/core/analytics` at `#pikku/analytics` (the scopes leaf also re-exports the `DeclaredFlag` type), and the component literal-string rule ignores strings inside class builders such as `cva`, `cn` and `clsx`, so a variant like `heading: 'font-heading text-xl'` is no longer read as text to translate.
- Updated dependencies [bca0f10]
  - @pikku/inspector@0.12.108

## 0.12.2

### Patch Changes

- c7ce9f9: Stop building and shipping the darwin-x64 pikku-inspect binary. Intel Macs are no longer a supported host, and that target was the slowest cross-compile in the release.

## 0.12.1

### Patch Changes

- 8bd70db: Printed unions now list their members alphabetically, with `null` and `undefined` last, in both inspectors. A union's order used to follow which file the type checker reached first, so it could differ between Node and Bun, and between the TypeScript and native inspectors, and with it the generated schema's `enum` and the function's contract hash. CLI `choices` taken from a union of string literals are sorted the same way; an `enum` keeps its declaration order.

  The first codegen after upgrading reorders those unions once. A function whose input or output is an inline union that was not already in this order gets a new contract hash, so a `versions.pikku.json` that recorded the old one reports it as modified.

- ffb53f2: The CLI can inspect with a native engine: the `pikku-inspect` binary from `@pikku/inspector-go`, built on typescript-go (TypeScript 7). It is the default, and generates output identical to the TypeScript inspector (`@pikku/inspector`, TypeScript 6 compiler API). Choose the TypeScript one with `"inspector": "typescript"` in `pikku.config.json`, `--inspector typescript`, or `PIKKU_INSPECTOR=typescript`. The flag beats the environment variable, which beats the config key. Any other value is rejected, including the old `PIKKU_INSPECTOR=go`; use `native`.

  When no engine is chosen and no `pikku-inspect` binary exists for the platform, the CLI warns and uses the TypeScript engine. An explicit `native` with no binary stops with an error that names the TypeScript engine. The codegen child that `pikku dev` and watch mode start inherits the parent's engine.

- 8325c75: The native inspector identifies pikku helpers by what their callee resolves to, as the TypeScript inspector does, so `import { addTagMiddleware as guard }` and `mw.addTagMiddleware(...)` register their middleware (and aliased `pikkuFunc`, `pikkuPermission`, `pikkuBetterAuth` calls are seen). A channel's unexported `onConnect`/`onDisconnect` handler gets its function metadata, so its contract is recorded.

  A middleware or permission helper passed around as a value is reported as PKU577, as in the TypeScript inspector, rather than generating an app whose gate never runs.

  A CLI option's choices derived from a string-literal union come out in the TypeScript inspector's order (type-id order) instead of typescript-go's value order.

- 10f98d3: The package description no longer calls the native engine opt-in; it is the CLI's default.
- ffc0fa4: Port the shared finalize pass (post-processing, HTTP route auth, and the exposed-gate, tag-middleware and single-step-workflow validators) to Go behind `pikku-inspect inspect --stdin --finalize`; the protocol carries the validation-pass bracket, which the wrapper replays.
- 832eda5: Ship `pikku-inspect` prebuilt inside `@pikku/inspector-go`: the static binaries for darwin-arm64, darwin-x64, linux-x64, linux-arm64 and win32-x64 sit under `prebuilt/<platform>-<arch>/`, and the host's is picked at runtime. There are no per-platform packages or optional dependencies, so a lockfile from any platform installs it everywhere. A missing binary fails with the platform and `PIKKU_INSPECTOR_GO_BIN` named.
- bdb67e5: `pikku-inspect` frees the analysis program before generating schemas, so its peak memory no longer includes the analysis checker, the schema program and the Zod conversion process at once. On a mid-sized app the binary's peak fell from about 460 MB to about 270 MB, and to about 60 MB while Zod schemas convert. Output is unchanged.
- 6bdfd67: The Go inspector prints unions and mapped-type properties in the same order as the TypeScript inspector, so schema `enum` and `required` arrays, and the contract hashes built from them, match.
- ef17c47: Split `inspect()` into `analyzeProgram()` (engine-specific, needs the checker) and `finalizeInspectorState()` (shared, checker-free, served typescript-free from `@pikku/inspector/finalize`). The serialized inspector state now carries every field finalize reads, so a state produced by another engine can be finalized identically.

  Add `@pikku/inspector-go`, which runs analysis in the `pikku-inspect` binary over the `--stdin` JSON protocol and finalizes the result, plus a parity harness that diffs it against the TypeScript inspector. The CLI chooses between the two engines as described in the inspector-engine changeset.

- b9df997: The native inspector converts Zod schemas to JSON Schema without Node: `pikku-inspect` bundles the modules that declare them with the project's own zod and runs the conversion in an embedded QuickJS. A schema built from a value imported from a package, or declared in a module that only loads under Node, is converted by Node when it is on the PATH and is otherwise an error naming the package. `pikku-inspect` is also found beside a compiled `pikku`, and the Homebrew cask installs it there. `PIKKU_INSPECTOR_ZOD=node` sends every schema to Node.
- 94676e4: The native inspector records `addGlobalPermission` registrations in `permissions.global` the way `@pikku/inspector` does (#2148): inline permissions are named after where they sit, a const or imported argument is followed to its literal, an exported zero-argument factory is recorded by name, and a call nothing runs is warned about rather than recorded. What global permissions and global middleware use counts toward `requiredServices`.
- 6a16989: The native inspector mounts the routes of `refHTTP('ns:contract')` (optionally with `{ basePath }`) from the addon's published HTTP contracts, as `@pikku/inspector` does; before, an app wiring an addon's routes this way got no routes from native codegen. Addon MCP tools are written with the TypeScript inspector's key order, so `pikku-mcp-wirings-meta.gen.json` is byte-identical between the engines.
- Updated dependencies [3a9c9d8]
- Updated dependencies [dc952a8]
- Updated dependencies [7e44a0c]
- Updated dependencies [8bd70db]
- Updated dependencies [6a9488c]
- Updated dependencies [46e2c7e]
- Updated dependencies [a0ae9bb]
- Updated dependencies [8ec91f0]
- Updated dependencies [ffbe1a2]
- Updated dependencies [9999ec1]
- Updated dependencies [228faad]
- Updated dependencies [84de1eb]
- Updated dependencies [e659614]
- Updated dependencies [6c79f8d]
- Updated dependencies [fa308d4]
- Updated dependencies [802076e]
- Updated dependencies [1112955]
- Updated dependencies [0a4676a]
- Updated dependencies [674af8a]
- Updated dependencies [135811c]
- Updated dependencies [2e05e48]
- Updated dependencies [a8eb397]
- Updated dependencies [ef17c47]
- Updated dependencies [6d8a949]
- Updated dependencies [927210d]
- Updated dependencies [19895c4]
- Updated dependencies [a88391a]
- Updated dependencies [3df9013]
  - @pikku/core@0.12.144
  - @pikku/inspector@0.12.107
