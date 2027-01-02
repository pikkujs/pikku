---
name: pikku-addon
description: >-
  Reusable Pikku function packages (addons): wireAddon, ref(), pikkuAddonServices, shipping DB tables, sharing functions across projects, generating an addon from an OpenAPI/Swagger spec.
installGroups: [core]
---

# Pikku Addons

What to reach for and why. For how to call it, run this once, from the addon with `yarn pikku` (there is usually no global `pikku`): `yarn pikku doc addon wireAddon wireRemoteAddon ref refHTTP refChannel refCLI pikkuAddonServices pikkuAddonWireServices pikkuAddonConfig defineHTTPRoutes wireHTTPRoutes`. Depth: `references/openapi.md`, `references/addon-package-manifest.md`.

An addon is a reusable function package shared across projects: functions, services, secrets and variables in one self-contained NPM package. See `pikku-concepts` for the core mental model.

## Is it an addon?

- **Functions another project should reuse → addon.** `npx @pikku/cli new addon <name>`.
- **An OpenAPI spec, a spec URL or a catalogue name is an addon: generate it, never hand-write the client functions.** Follow `references/openapi.md`, section 'Build with an OpenAPI addon': `pikku addons search <words> --openapi` (skip it when you were given the spec or the name), `pikku addons add <name|url|path> --auth none`, then `pikku meta grep <addon> <words>` and `pikku meta functions get <addon>:<function>`, one write, `pikku all`, `pikku check`. Use `--auth none` only for an API that takes no key; if the spec has operations without an id, their names are `get`, `get2`, ... and `functions get` shows the fields to tell them apart.
- **A screen shows the addon's data as the addon returns it → call the addon function itself.** Name it in `wireAddon({ expose: [...], auth: true })` and the frontend calls `rpc.invoke('todos:listTodos', …)` (over HTTP, `POST /rpc/todos:listTodos` with `{ "data": … }`), still behind the session. Use `ref('todos:listTodos')` on an HTTP or MCP wiring only when the addon needs a route of its own.
- **The app needs the data narrowed, typed or combined, or adds a permission of its own → write an app function that calls it.** A flag the upstream sends as `"0"`, a total summed from several calls, one field out of fifty. Name it for what the screen means (`getMyProfile`), not the upstream operation (`usersRetrieveInfo`), and give it an `output:` schema of only what the app uses. OpenAPI-generated outputs mirror the upstream's loose, oversized payloads, and the wrapper is where they become the app's own shape.
- **Never write an app function that calls `rpc.invoke` and only copies the addon's schema.** It is a second name and a second schema for the same thing, and it drifts. A wrapper that enforces ownership or another permission may return the result unchanged; that is how a protected addon function is exposed to a screen without exposing it directly.
- **An agent tool → just another `ref()` in `tools`.** See `pikku-agent`.

## Working on one

Discover first (`pikku meta … --json`, `pikku info functions --verbose`, `pikku info tags --verbose`). Find the source that owns the behaviour; do not start from generated output, `.pikku`, `node_modules`, vendored packages or build artifacts. Make the smallest source change, never hand-edit SDKs, schema output or typegen, validate narrowly first, then `pikku all` when functions, wirings, schemas or clients may have changed. If validation fails, fix the source cause and rerun.

## Embedding in a host

Trace a sibling addon from `wireAddon` through the host's service factory and auth middleware. Use the same extension point. Check which variables the host middleware reads in the addon's scope and grant just those it needs. The host supplies infrastructure and credentials. Build addon services in `services.ts`. Keep management operations behind explicitly exposed Pikku RPCs.

Test embedding through the host's own registration, service factory, session handling and test database. Exercise an allowed caller and a denied caller. A small fixture can prove an isolated contract. It cannot prove the integration when it replaces the host, invents sessions or stubs the ownership query.

## Security rules

- **`auth`, `tags` and `scopes` on `wireAddon` only ever tighten.** `auth: false` is not honoured, because it would weaken the wiring's own gate: the addon-level setting can require a session but never waive one. The same package wired twice under two namespaces is governed by the union of both instances' scopes and tags.
- **Nothing in an addon is reachable over `/rpc` until the wiring opts in,** and it can only open what the addon itself declared `expose: true`. An OpenAPI-generated addon declares every operation, so list the ones the frontend needs.
- **`scopes` on `wireAddon` gate every function at once, and a wiring carries middleware, not permissions.** A rule on one addon function lives in the `permissions` of an app function that calls it.
- An addon called with the user's own credential is already limited upstream, so a data-aware `pikkuPermission` repeating that check (may they read _this_ invoice?) adds nothing. A session-only `pikkuAuth` (a role, a tier) is still worth it: it can be checked before any input exists, so the functions a user can't call drop out of the tools an MCP client, an agent or a workflow is offered, instead of failing upstream when called.
- **Cluster communication belongs to the host.** Addons can publish application events with `eventHub`. The host excludes `clusterRelay` from addon services.
- **An addon reads only the secrets it declared.** Its `SecretService` and `CredentialService` are scoped: literal `getSecret('X')` calls and `wireSecret` definitions, which the CLI collects into `declaredSecrets`. Anything else throws `Access denied to secret key: X` at runtime. The same holds for credentials, and a scoped addon can never call `getAllUsers()`.
- A _generic_ addon whose secret names arrive as data (`@pikku/addon-flow` reads `getSecret(auth.credential)`, the name coming off the workflow node) declares nothing and is scoped to nothing. Only the consuming app can widen it:
  - `secretOverrides`: grant **and** rename. `secretGrants`: grant as-is. `globalSecrets`: grant everything, with a written reason.
  - `functionGrants`: functions the addon may run with `workflow.do` or `workflow.waitFor` in a workflow that calls it, besides its own and those of the addons in `uses`. Named as the app names them: `'chargeCustomer'`, `'mail:send'`.
  - **Grants name the secret as the addon reads it,** not as your project stores it. Scoping is checked _before_ the override map renames anything, so an overridden secret is granted by its addon-side key: an override's key grants and its value does not.
  - `globalSecrets` and `globalCredentials` take the _reason_, not a boolean, because every grant is enumerated in the deploy manifest (`unscopedSecretAddons`, `grantedSecretAddons`). Prefer `secretGrants`. Use `globalSecrets` only when no static list can exist, and never for an addon that performs outbound requests, where an unrestricted secret read is an exfiltration primitive.
  - A grant naming a secret your project does not declare is a build error from `pikku all`, resolved through the override map first: `Secret grant 'STIRPE_KEY' in addon 'flow' (@pikku/addon-flow) targets a secret that does not exist. Available secrets: …`.

## What an addon must not do

`pikku validate` fails an addon that reaches past the services it is given. An addon is installed into other people's apps, so the host, not the addon, decides where files live, which processes run and what the environment holds. Each of these is a validate error with a fix that stays inside Pikku:

- **No `fs`** (`node:fs`, `fs/promises`, `fs-extra`, `require('fs')`). Use the `content` service: keyed, project-scoped, with signed reads and writes.
- **No `child_process`** (`execa`, `cross-spawn`, `shelljs`, `Bun.spawn`, `Bun.$`). Use the Supervisor, which owns the process, its lifecycle and its output. Type-only imports from `node:child_process` are fine.
- **No `process.env`**, including `{ ...process.env }`, `const { env } = process` and `globalThis.process.env` (also through `global` and `self`). Use the `variables` service for values and `secrets` for secrets, declared as above.
- **No `process.argv`** (`Bun.argv`, `Deno.args`, `globalThis.process.argv`, `commander`, `yargs`, `minimist`, `parseArgs`). Expose a `pikku` CLI command, which receives typed input.

`**/start.ts`, `**/server.ts`, `**/bin/**`, `**/scripts/**`, `**/artifacts/**` and tests are exempt. Anywhere else, a one-line `// eslint-disable-next-line <rule> -- reason` is the only way out. Do not set `lint.enforce*` to `"off"` to make an addon pass. These keys apply to apps and addons, not to library packages: a library or developer-tool package that `pikku validate` checks sets the key it cannot meet to `"off"` in its own `pikku.config.json`.

## Writing an addon

- **Inside an addon, import from `#pikku/addon/function` and `#pikku/addon/setup`, never `#pikku/function`.** The generated tree roots at `.pikku/addon/`, and inside the addon `#pikku/function` names a leaf that does not exist.
- **Declare zod schemas in a file that never imports `#pikku`.** `pikku all` loads the file that declares each schema to convert it, and at runtime `#pikku` resolves through the package's `imports`, into a `dist` the first build has not written yet. Inline, every schema fails with `Could not convert Zod schema … Cannot find module …/dist/.pikku/…` and the addon never builds from clean. Use a sibling `<fn>.schemas.ts`, which is what `--openapi` generates.
- **Export `pikkuAddonServices(...)` as it is.** A cast around it (`as unknown as CreateSingletonServices<...>`, `<T>`, `!`) hides the factory from the inspector, which would leave it unregistered and the addon's workflows failing at runtime; the build fails with `PKU564` instead. Fix the type the cast was hiding. `satisfies` and parentheses are fine.
- An addon never falls back to its own logger, variables or secrets; the consuming app supplies them. `secrets` and `variables` arrive typed against the addon's own declarations, and a secret is a `SecretValue`: `.reveal()` is the only way to the plaintext (see `pikku-services`).
- `pikkuAddonWireServices` is only for functions that need per-request services.
- **Translate an addon's text in `i18n/<locale>.json`, never in code.** Titles, descriptions and display names stay in the base language in code; `i18n/de.json` overrides them per key (`{ "function": { "sendMessage": { "title": "Nachricht senden" } } }`), `pikku all` refuses an override of nothing (PKU379) or with different `{placeholders}` (PKU380), and `pikku dist` ships the compiled file. List `i18n` in `files` (PKU383 warns otherwise). An app retitles an installed addon under `addon.<namespace>` in its own catalog. See the `pikku-i18n` skill (its meta reference).
- There is no `addon()` helper; `ref()` covers local and addon functions (`ref('todos:addTodo')`, `ref('myLocalFunc')`) and proxies the call via RPC at runtime. `refHTTP`, `refChannel` and `refCLI` are for an addon that publishes wiring contracts rather than bare functions: they carry its route and config metadata.

## Building

- Use `yarn pikku`, not `npx pikku`: a scaffolded addon carries `@pikku/cli` as a devDependency, and building against a different CLI than it declares is how generated output ends up disagreeing with the packaged one. `npx @pikku/cli new addon` is the exception: it runs before the addon and its CLI exist.
- `yarn build` is prebuild (`pikku all`) then `tsc && pikku dist`. `yarn pikku validate` checks that the published file set holds together. Leave `pikku dist` out and the addon installs fine and fails to typecheck in every app that depends on it, because it copies what `tsc` cannot emit: the generated `*.gen.json` meta and the hand-written `types/*.d.ts`.
- **A `remote: true` function's input and output must be exported zod schemas.** Apps using `wireRemoteAddon` build against the SDK, not the source. Generics (`pikkuSessionlessFunc<In, Out>`) or a return type declared in `src/` fail codegen with PKU922. Non-remote functions can keep generics.
- In an addon, `pikku all` packs the SDK on every run, at the package.json version, into `.pikku/sdk/` and `<scope>-<name>-<version>.sdk.tgz`. It carries only the remote RPCs, the `expose: true` workflows and the types they reach. Changing a published `remote: true` contract needs a new `version` on the function; `yarn pikku versions check` enforces that.

## Calling another addon

- Declare it in the addon's **package.json** (not pikku.config.json), by alias and range: `"pikku": { "uses": { "stripe": "@pikkustudio/addon-stripe@^0.12.0" } }`.
- Call it typed: `rpc.invoke('stripe:charge', …)`, `rpc.startWorkflow('stripe:refund', …)`. Never cast `rpc` or call by the package name; the alias is the only name that works.
- `pikku all` in the addon types `stripe:*` from the dependency's SDK. A package in the same workspace is read from its own `<outDir>/sdk`, so run `pikku all` there first; anything else is fetched from the registry and pinned in `pikku-addons.lock`.
- The app wiring your addon maps the alias with `uses` on `wireAddon`, local or remote alike: `uses: { stripe: 'payments' }`, where `payments` is the name it wired the dependency under.
- At runtime an unmapped alias, or the wired name called directly, throws `AddonNotUsedError` (403) for invoke, workflows and agents.

| Code   | `pikku all` fails when                                              |
| ------ | ------------------------------------------------------------------- |
| PKU338 | the workspace SDK is missing                                        |
| PKU354 | the version or mapped instance is outside the range                 |
| PKU348 | an alias the addon declared is not mapped                           |
| PKU347 | it is mapped to a name not wired, or wired from another package     |
| PKU355 | `uses` maps a name the addon did not declare                        |
| PKU356 | the addon's `pikku.uses` entry is malformed (alias, type, no range) |

## Database tables

An addon may **ship** tables. It must never **create** them: it runs inside the consumer, against the consumer's database, so a boot-time `CREATE TABLE` puts a second authority on a schema the consumer's migrations own. It declares instead, and the consumer's `pikku db generate` creates them with its own.

- Declare them in the addon's `db/tables.ts`, with `defineTables` from `#pikku/addon/db` (the addon's generated tree is `.pikku/addon`): the same columns, constraints and annotations an app uses. No SQL per dialect, and no database is needed to publish.
- **Every table name starts with the name the consumer wires the addon under**, snake-cased (`wireAddon({ name: 'labels' })` owns `labelsLabel`, which is `labels_label`). `pikku db generate` refuses an addon table without its prefix, and a table name declared twice (by the app and an addon, or by two addons).
- `declareOnly` is refused in an addon: an addon creates what it declares. A reference to a table the consumer owns (`user.id`) is allowed.
- `pikku all` publishes the declaration as plain JSON in `<outDir>/db/pikku-db-meta.gen.json` on every build, and writes `{}` when the addon has no tables, because a consumer reads an absent file as a package that cannot say. (`pikku db export` writes the same file on demand.) An addon that still ships `db/postgres|sqlite|mysql` SQL and no `db/tables.ts` fails the export, in one line.
- The consumer resolves it **through the package name**, so it must be exported and packed: `"exports": { "./.pikku/db/pikku-db-meta.gen.json": "./dist/.pikku/addon/db/pikku-db-meta.gen.json" }, "files": ["dist"]`.
- **An unresolvable artifact stops `db generate`** for an installed addon. Absence means the package was built with an older CLI, or `exports`/`files` do not carry it; the error names both causes. An artifact in the old SQL-per-dialect shape is refused too: rebuild or upgrade the addon.
- An **in-repo addon** (a workspace package inside the project) that has not been built yet, as on a fresh checkout, is not refused: the db commands write its artifact from its `db/tables.ts`, as its own `pikku all` would, then check it the same way. Its `exports` must still map `./.pikku/*` to where that file lands (`./.pikku/addon/*`).
- `verifiers/db-schema` runs this end to end on sqlite and postgres. Copy its addon `package.json` and `db/tables.ts` when wiring a new one.

## Consuming an addon

- **When the CLI cannot tell you, do not dig for it.** `pikku doc`, `pikku meta` and `pikku addons search` are the source of truth for how Pikku is called and what this project has. If one fails, or lacks a fact you need, carry on from what you do know. Do not read `node_modules`, `dist` or `.pikku` to work around it.
- **Which addon? Search the registry first: `pikku addons search <terms>`.** Run it from the app's package, with the vendor name (`slack`) or what the user wants to do (`send a text message`, `spreadsheet`). It lists matching addons, marks each `wired` or `installed` when this project already has it, and ends in a verdict:
  - `wired` or `installed`: use that one; do not add a second addon for the same job. Say which you used.
  - `exact`: one clear match; `pikku addons add <name>` installs and wires it. To pin a published version on first install, use `pikku addons add <name>@<version>`. Keep the bare package name in `wireAddon`. To wire the same addon twice, give the second one a name: `pikku addons add <name> --name <other>`. If it refuses because a package needs a `@pikku/*` package that is missing or newer than the project's, nothing was added: do what the message says, then add it again. Do not install the package by hand to get past it.
  - `several`: no clear winner and none in the project. The user chose the service, so ask which one, naming at most four (first-party first). When the request says to decide and build without asking, take the first result, build with it, and say in your final message which addon you picked and why.
  - `none`: try one shorter word; `--openapi` also searches the OpenAPI catalogue (every API with a spec; each row shows its auth and price), and `--authless` keeps only the ones that need no key and are free (add one with `--auth none`); otherwise ask for the service name or an OpenAPI spec. Never hand-write a vendor client to get past a miss.
- **Learn an addon's functions from the CLI, never from files.** Once the addon is wired and `pikku all` has run, from the package that wires it: `pikku meta grep <name> <words for what you want>` ranks that addon's functions (`pikku meta grep slack post message` puts `slack:chatPostMessage` first), and `pikku meta functions get <name>:<function>` prints its input and output fields, required ones without a `?`. That is the whole lookup; a step is then `await workflow.do('Post to Slack', 'slack:chatPostMessage', { ... })`. `pikku meta functions` lists which addons are wired. The addon's `node_modules` folder, its `dist/.pikku` and this project's `.pikku` hold the same facts in a form that costs many reads to piece together, and they are generated: nothing there is yours to read or edit.
- After `wireAddon`, run `yarn pikku all` to generate types for its functions.
- **Use the addon's functions as workflow steps; do not rebuild them.** Once `wireAddon` is in and `pikku all` has run, each of the addon's functions is addressed `<name>:<function>`, where `<name>` is the `name` given to `wireAddon`. In a workflow, call one as a step: `await workflow.do('Post to Slack', 'slack:chatPostMessage', input)`; The step is the call: do not write a function of your own that does `rpc.invoke("<name>:<function>")` to reach the addon, because then no workflow step names it and the workflow records nothing for it. When the input needs data from earlier steps, build it in the workflow body from those results (the body may use plain object literals) and pass it straight to the addon step. `pikku meta grep <name>` lists what the addon offers (before `pikku all` it matches nothing) and `pikku meta functions get <name>:<function>` gives the input and output shapes. The addon reads its own secrets (`pikku addons add` prints which to fill in), so a function of your own that wraps the vendor's API is the wrong layer, and a wired addon that no step calls does nothing.
- In a workspace, add the addon to the dependencies of the package whose file calls `wireAddon`, not the repo root. Codegen resolves from the package that wires it first and the project root second, and a remote addon's `devDependencies` check reads that same manifest. If codegen reports PKU340, the dependency is missing from the package its message names: do not add it at the root to paper over it. `verifiers/addon-workspace` is that layout.
- If the addon ships tables, `pikku db generate` adds them to the app's own declaration and writes them into the `app-tables` migrations, after Better Auth's and the runtime's, so an addon table may reference `user` or a runtime table. `pikku db migrate` applies them. Re-running `generate` writes nothing once covered, and only the delta after an upgrade; a column or table the addon drops waits for `--allowDestructive`, like the app's own. A `wireRemoteAddon` addon contributes no schema: its tables belong to the deployment that runs its functions.
- A `wireRemoteAddon` whose `package` carries a range (`'@scope/name@^1.4.0'`) is not installed at all: `pikku all` downloads its SDK into `.pikku/remote` and pins it in `pikku-addons.lock` (commit the lock). If codegen reports PKU338 for one, run `pikku all`, not an install. To move to a newer SDK, edit the range by hand (`pikku update` prints the file:line and the new literal; it never rewrites source), then run `pikku all`.

## Studio screens

An addon declares the screens it adds to Pikku Studio with `definePlugin`, in `src/screens.ts` (`npx @pikku/cli new addon <name> --ui` scaffolds one). It replaces `defineScreens`, which no longer exists.

- A screen is a lazy `component` or an `app`, never both. `nav` is optional: without it the screen is routed but not listed.
- `scopes` only hide the screen; they are NOT access control. The addon's functions must enforce the same scopes.
- `replaces: true` takes over the core screen at the same path (first-party addons only; Studio enforces that).
- Titles are message keys in the addon's `messages/{locale}.json`, found by convention next to its `package.json`; there is no field for them.
- The inspector reads every field statically, so each must be a literal.
- A key missing from another locale's catalog is a warning.
- `defaultChat: false` hides Studio's general Chat tab on the screen, so the screen's `agent` is its only chat.
- `agents/` and `skills/` ship in the package: a `files` list must name both folders; a root glob such as `**/*.md` does not count.
- `package.json` carries a `studio` block, `{ "addon": "<name>", "ui": "./src", "messages": "./messages/{locale}.json" }`. Studio only links a package with `studio.addon`, the `<addon>` in an agent's scope `agent:<addon>:<name>`. `--ui` scaffolds it.
- Optional `widgets` (own components, by id), `panels` (one item opened with its details and actions, by kind) and `arrangedScreens` (screens Studio lays out from widgets, by id; no `component`/`app`/`nav`). Import `definePlugin` from `#pikku/addon/screens` so tsc checks them against the addon's functions and `messages/en.json` keys.
- A slot `{ widget, from, span?, compact?, copy? }`: `widget` is the addon's own or a core widget (typed by `WidgetRegistry`, filled by Studio); `from` is a key of the `source` function's output.
- `source` (and an action's `run`) names a function of the addon or a project RPC `'<namespace>:<function>'` (e.g. `'console:listAgents'`), whose output is untyped. An action's `run` may also be `'go:/<path>'` to send the viewer there. A project RPC needs no `pikku.uses` entry.
- Sources return data only: `{ variant, values }`. Words are message keys in `copy`, per variant (slot: the widget's texts; panel: `name`, `compact`, `lead?`, `primary?: { label, draft? }`). Never return or declare plain text: text is always a declared key or an explicitly marked dynamic value. `{placeholders}` are not typed against `values`.
- Copy entries nest (`status: { text: key }`, `tags: { 0: key }`); a value naming a variant is worded by that variant's `$` (`why_timeout: { $: key }`); `figures: [{ variant, value?: { n, unit } }]` are worded by `{ label, note?, value? }`. Share copy through a top-level `const ... as const` in the same file and spread it; the inspector does not follow function calls or imports (PKU345).
- `actions: { id: { run, label, confirm?, destructive? } }`; `destructive: true` requires `confirm`. Arranged screens also take `redirect` (`{ variant: screenId | '/path' }`) and `poll` (ms or `{ fast, slow }`).

| Code   | `pikku all` fails when                                                                                                                                                            |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PKU345 | a field is not a literal (call, import, a variable other than a same-file top-level `const`, bad value), a malformed RPC or `go:` name, or a destructive action without `confirm` |
| PKU357 | two screens of the addon use the same path                                                                                                                                        |
| PKU358 | a title, agent frontmatter, widget, panel, arranged screen, slot `copy` (nested, `$`, figure) or action key is missing from `messages/en.json`                                    |
| PKU359 | `nav.badge` names no function of the addon                                                                                                                                        |
| PKU365 | `agent` is neither a name nor `studio:<name>`, or a name has no non-empty `agents/<name>.md`, or no frontmatter `title` and `description`                                         |
| PKU366 | `package.json` `files` leaves out `agents/` while a screen names a valid (no PKU365) non-`studio:` agent, or `skills/` while the addon has a `skills/<name>/SKILL.md`             |

## Not in `pikku doc` yet

- Scaffold: `npx @pikku/cli new addon <name> [--display-name Stripe --category Payments --dir addons]` writes `package.json` (exports `.pikku/*` + `dist/`), `pikku.config.json` (`addon: true`), `tsconfig.json` (`#pikku` path mapping), `src/services.ts`, `src/functions/`, `types/application-types.d.ts`.
- `wireAddon` `expose` as a list: PKU343 on unknown or undeclared names.
- `definePlugin` from `@pikku/core/addon`, default-exported: `{ title, screens: [...] }`. Each screen: `path`, `title` (message key, also the nav label), `scope` (`'studio'` → `/<path>`, `'team'` → `/<team>/<path>`, `'project'` → `/<team>/<project>[/<target>]/<path>`), `component: () => import('./screens/X.js')` or `app`, `nav: { area, icon, order, badge }`, `needsApp` (project screens only, default false), `scopes`, `layout: 'bare'` (renders without the shell), `replaces`, `agent`.
- `nav.area` is `'rail'`, `'team'`, `'project'` or `'account'`. `badge` names one of the addon's functions that returns a count.
- `agent: 'name'` makes that agent answer in Studio's chat panel (a second tab beside the general chat) while the screen is open. It resolves to `agents/<name>.md` at the addon's package root: the agent's instructions, naming the skills it follows (plain folders `skills/<name>/SKILL.md`). The file starts with frontmatter whose `title` and `description` are message keys in `messages/en.json`. The name matches `/^[a-z][a-z0-9-]*$/`. `agent: 'studio:<name>'` picks an agent Studio ships; `pikku all` only checks the format and looks up no file.

## Declaring a domain primitive

Import `definePrimitive` and `defineSystem` from `@pikku/core/primitive`. Export a top-level constant with a domain `kind`, a named validation `schema`, `extends: defineSystem` and a literal `map`. Bind `requires`, `produces` and exactly one of `func` or `workflow`. For example, `requires: { wrap: 'input' }` puts one config field in an array and `func: { from: 'func' }` copies the binding. Use `defaults` for fixed references. Set `subpath: './review'` if the factory is exported from that package entry instead of the root.

Build the addon with `pikku all`, `tsc` and `pikku dist`. Publish `./.pikku/*` from `./dist/.pikku/addon/*`. Consumers use a direct named import, optionally aliased, and export a top-level constant calling the factory with a literal object. Use named references for components and handlers. Keep secrets out of configuration because it is written to JSON.

Inspect `.pikku/primitive/pikku-primitives-meta.gen.json` in the consumer after `pikku all`. Each declaration retains its domain config and the mapped system. Discovery does not require wiring the addon or give permission to run a system. Version 1 covers named imports and static objects. Avoid namespace imports, re-export chains, spreads and inline schema calls.

For a fixed set of systems, import `defineWorld` from `@pikku/core/primitive` and declare `export const incidents = defineWorld({ systems: [monitor, investigate] })`. Export each member earlier in the same file using `defineSystem` or an addon primitive. The inspector records membership in `worlds.incidents.systems`. Hosts still decide when and whether to run each function or workflow.

## SQL assets

Use `defineTables` in `db/tables.ts` for tables, constraints and column indexes, including partial indexes. The CLI skips numbered migrations with the `pikku db generate` header under `db/postgres/` and `db/sqlite/`. It rejects handwritten addon SQL files by default. For extensions, views, expression indexes and non-B-tree indexes, set `"allowSql": true` inside the `addon` object. Each statement must qualify. Exclude test fixtures from source discovery and the published package. The opt-in permits shipping an asset and does not execute it or change how the host migrates.

## Composing systems across addons

Export a named group with `defineWorldSystems({ score, report })` from `@pikku/core/primitive`. A group can contain named systems, other groups and nested literal maps. Expose a group's module directly through a public package subpath pointing at the compiled module under `dist`. Give it exactly one subpath, not a wildcard: the inspector identifies the group and its components by that path. Export the systems in the group too. Use direct named imports for systems and components. Declare one application root.

In the application, import the group and its components by name, then declare `export const world = wireWorld({ inputs: [text], systems: { writing } })`. Before turning a system or a whole group off, call `validateWorld(world.graph, ['writing.report'])` with the disabled paths. It throws if something still enabled needs their output.

Include only components the host actually supplies in `inputs`. The shared inspector emits `world` in the primitives metadata, including dependency levels and qualified component references. A missing producer, an unseeded cycle, duplicate membership or a second root fails inspection. The host can validate disabled paths against the emitted graph or the live graph before storing a change. The return value groups available systems by dependency depth. The host still owns permissions, dispatch and persistence.

## Registering values with another addon's service

For many implementations consumed by one service, the owning addon exports a factory such as `defineDetector = definePrimitive({ kind: 'detector', schema: DetectorConfig, subpath: './detectors', register: { service: 'detectors' } })`. Publish the named factory at that subpath and return a fresh `detectors` singleton with a `register(value)` method from `pikkuAddonServices`. The schema validates the full declaration, including a literal string `name`. This form is independent of systems, so omit `extends`, `defaults` and `map`.

In a provider addon, import that factory by name and export a top-level declaration such as `export const bank = defineDetector({ name: 'iban', detect: scan })`. Build both addons. The compiler emits a lazy import of the declaration in the provider's package bootstrap.

The host wires the local provider as usual, then opts in on the receiving instance with `wireAddon({ name: 'personal', package: '@example/knowledge', registrations: { defineDetector: ['finance'] } })`. The key is the owner's factory export. List only trusted local addon namespaces. The handler runs in the same process and can see its inputs. An instance without this grant receives no contributions. Duplicate names, missing providers and incompatible exports fail setup. Changes to package declarations require a rebuild and restart.
