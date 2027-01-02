# @pikku/inspector-rs

## 0.12.13

### Patch Changes

- bb2c5d0: A host can inject a `messageDeliveryService`. What the app sends with `messaging`, directly or through a route, then goes to it in place of the provider, so a Studio can show the messages of an app that is being built. Sending with what `wireMessaging` returned instead of with the `messaging` service is reported as `PKU959`.

  `messaging.<name>` is now typed and wired in an app that has no graph or time series too: the pass that writes the types did not look for `wireMessaging`.

- Updated dependencies [bb2c5d0]
  - @pikku/inspector@0.12.142

## 0.12.12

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

## 0.12.11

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

## 0.12.10

### Patch Changes

- 382dc58: Rename declarative workflows to `pikkuFlow` and expose node state and branching on `wire.flow`. Change `scaffold.graph` to `scaffold.flow`, then run `pikku update --update` and `pikku all`. The built-in functions now use `@pikku/addon-flow` and the `flow:` namespace. Drain runs that still reference `graph:*` before switching.
- 368a2ee: The CLI now installs both inspectors and uses Go if the default Rust binary is unavailable. Explicit engine choices stay strict. A release can omit macOS ARM64 Rust after a confirmed runner shortage and human approval.
- 1106fa4: Expose exported graphs and messaging providers as typed named services. Generate provider imports per deployment and report dynamic registry access with PKU958. Use `dynamicServices: ['messaging']` or `dynamicServices: ['graph']` on functions that intentionally select providers at runtime.

  Remove `MessagingRegistry.add`. Register providers through exported `wireMessaging` declarations. Tests can supply providers for one test with `setTestMessagingProviders(t, providers)` from `@pikku/test`.

- 81b4e3a: Node.js 26 is now the minimum. Node 24 and older are no longer supported. Projects and addons that `pikku` creates depend on `@types/node` 26.
- Updated dependencies [9f33cfd]
- Updated dependencies [382dc58]
- Updated dependencies [1106fa4]
- Updated dependencies [81b4e3a]
  - @pikku/inspector@0.12.136

## 0.12.9

### Patch Changes

- ee04401: Declare short, typed storage operations with `pikkuAtomicFunc`. Run `pikku all` to compile their checks and writes to Lua. A host can install the generated functions with `createValkeyAtomicStore` and inject `atomicStore` for one server-side call per operation.
- 252e9ba: Declare agent model aliases with `defineModel` and run `pikku all` for autocomplete and capability checks. A host can supply `agentModelResolver` to select the binding on each run and resume. Packages without declarations keep their current model configuration.
- 281554b: Let validation check each import and re-export before suggesting generated imports, including when a project renames a binding.
- Updated dependencies [ee04401]
- Updated dependencies [252e9ba]
- Updated dependencies [281554b]
  - @pikku/inspector@0.12.135

## 0.12.8

### Patch Changes

- c4b11aa: `pikku addons remove <name>` takes an add-on out of an app. It removes the dependency with the project's own package manager, deletes the file that wires it, and runs `pikku all`. A package the app wires a second time stays installed. It never drops tables or deletes saved keys, and says so. It refuses an add-on that is not wired, one that another wired add-on uses, one whose package other files import, and a wiring file that holds other code, without changing anything; if the package manager fails, the add-on stays wired. On Windows, `pikku addons add` and `pikku addons remove` now run the package manager's `.cmd` shim through the shell.

  Secrets and variables can now say `hostProvided: true`, which reaches `pikku-secrets-meta.gen.json` and `pikku-variables-meta.gen.json` so a console can stop asking for what a managed host supplies. The generated auth declarations mark the OAuth-proxy secret, its three settings, and the provider secrets an app does not configure itself.

- a451499: Expose literal incident policies keyed by defining export in the function metadata of both inspectors.
- e8b208d: A `pikkuListFunc` needs a session, as its types already said. It was registered as sessionless, so an exposed list with no `auth`, `scopes` or `permissions` answered callers who were not signed in. Set `auth: false` on the function to make a list public.
- 77ba76c: `pikku doc` lists the methods of a service again, such as `getUploadURL` on `ContentService`, and `do` on `TypedWorkflow`. The Rust inspector had been leaving both out.

  The core services, table declarations, agent input and key pairs now say what each key is for, and `defineTables`, `defineServiceAccount`, `getAttention` and `refreshAttention` come with an example.

- f4dcde6: Register outbound providers and conversations with `wireMessaging` from `#pikku/messaging` or `@pikku/core/messaging`. Use `wire.messaging.reply` or return a message to reply in the originating Slack thread. Run `pikku update --update` to migrate legacy imports and recognized handler references, then run `pikku all`. The listener service is now `LocalMessagingService` from `@pikku/core/services/local-messaging`. Studio setup uses `definePlugin({ messaging })` and the admin status query uses `admin:messagingStatus` with `admin:messaging:read`. Review the runtime status table rename in the migration guide before applying schema changes.

  Messaging adapters can specialize the shared input and reply contracts. Use `InboundMessage` and `OutboundMessage` for portable handlers, or the provider’s types for metadata and rich content. `wireMessaging` checks the handler against its adapter.

- Updated dependencies [e8b208d]
- Updated dependencies [21909d7]
- Updated dependencies [f4dcde6]
  - @pikku/inspector@0.12.134

## 0.12.7

### Patch Changes

- e07d1ba: Discover harnesses by asset media type with `pikku graph asset image/png`. Let a trusted host run a harness against isolated outputs without requiring Git commits. Bind read-only research tools to a harness run and revoke access when it stops.
- c24062c: Allow schedules to run under a declared service account. Enable service accounts on the Better Auth machine user plugin, migrate the stage, sync its system roles and provision the reviewed accounts before enabling a bound schedule. Regenerate with a matching CLI and inspector. Existing unbound schedules keep their caller semantics.
- Updated dependencies [c24062c]
  - @pikku/inspector@0.12.133

## 0.12.6

### Patch Changes

- 48d32f9: PKU492 no longer reports the places a function written inline in a wiring says `unknown` in its own input or output. Pikku's generated webhook source routes and worker are inline and take `unknown` input by design, so every app with a `wireTriggerWebhookSource` failed `pikku all --failOnError`, and with it publishing.
- a87007f: `pikku validate` fails on `setTimeout`, `setInterval` and `node:timers` / `timers/promises` imports in app source (PKU731, error by default; `lint.timers` can be `warn` or `off`), because a serverless function stops after the event that woke it; a timer inside a function declared `deploy: 'server'` is not reported. `pikku deploy plan` and `apply` warn when a project deploying to a serverless target without a long-running trigger worker wires a `wireTriggerSource` that has consumers, since the source never starts. The deploy docs and the trigger, deploy and build skills now say which wiring serverless targets can run.
- Updated dependencies [a87007f]
  - @pikku/inspector@0.12.132

## 0.12.5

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

## 0.12.4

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

## 0.12.3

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

## 0.12.2

### Patch Changes

- ea76001: Audited functions now get their wire services:

  - On a channel, an audited route or lifecycle function builds its own wire services for the call, instead of reusing the ones built once for the connection, so its database writes are recorded. Other routes keep the connection's.
  - A service the factory was handed, such as a singleton, is no longer closed after the call.
  - `audit` set through a spread is now detected.

  Run `pikku all` again to update the generated metadata.

- e1951a8: A DSL workflow ending in `return await workflow.do(...)` returns that step's result again. Since workflows run from their compiled graph, the returned step compiled to a plain step and the workflow's output was `undefined`.
- 1d4cfc5: The Rust inspector now extracts pikkuWorkflowFunc bodies exactly as the Go one does: the closed whitelist (PKU641), expression trees, set, fail, waitFor and try steps, approval schemas and parallel loop arms, with the same graph.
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

- 5a9331c: A `pikkuWorkflowFunc` body that uses anything outside the workflow DSL (a call to a helper function, an unknown name, `while`, `break`, `JSON`, a service, ...) now fails the build with PKU641 and says how to fix it, instead of compiling to a graph that silently drops or guesses that part.
- 87d34ce: A function's Zod `output` is now typed from the schema's output side. A field with `.default()` or `.prefault()` is required there, as it is in `z.output`, where before it was printed optional (the input side). A workflow step that returns the result of `workflow.do(...)` now matches the function's own output type. Inputs are unchanged.
- Updated dependencies [07f6c52]
- Updated dependencies [ea76001]
- Updated dependencies [1bd1a93]
- Updated dependencies [8100875]
- Updated dependencies [87d34ce]
  - @pikku/inspector@0.12.128

## 0.12.1

### Patch Changes

- c85dd4f: Functions with `audit: true` now always run `createWireServices`. A function that read only singleton services was marked `singletonServicesOnly`, so a factory that wraps `kysely` for auditing was skipped and its database writes were not recorded. Run `pikku all` again to update the generated metadata.
- 8dc3d59: New package: the Rust inspector engine (`pikku-inspect-rs`, built on tsrs) with prebuilt binaries for darwin-arm64, linux-x64 and linux-arm64 and a loader, `binaryPath()`. It used to ship inside `@pikku/inspector-go`'s `prebuilt/`.
- 29ebd71: `wireMCPResource` and `wireMCPPrompt` no longer fail the build with PKU463 for a function that is not exported. Its output defaulted to `MCPResourceResponse` or `MCPPromptResponse` without a schema being generated for it.
- Updated dependencies [c85dd4f]
- Updated dependencies [8dc3d59]
- Updated dependencies [55134eb]
- Updated dependencies [29ebd71]
  - @pikku/inspector@0.12.127
