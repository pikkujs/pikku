## 0.12.25

### Patch Changes

- 7aa3d48: Lint is `bun lint`, configured in the `[lint]` section of `bunfig.toml`; oxlint and its Node fallback are gone. Run `pikku enable lint` and delete `.oxlintrc.json`, ESLint configs and the `oxlint` dependencies, which would otherwise override `bunfig.toml`. Renamed with no alias: `enable oxlint` → `enable lint`, `@pikku/cli/oxlint` → `@pikku/cli/lint`, `oxlint-*` finding ids → `lint-*`.
- 7e77179: Enable two Bun lint rules for exported const arrows and blank lines between adjacent functions and callback steps. Run `pikku enable lint` on existing projects and `bun lint --fix` to insert missing blank lines.

## 0.12.24

### Patch Changes

- 3e1435b: Leave `*.flow.ts` wirings out of templates without workflows, so the scaffold type-checks.
- 38b78d3: Lint rules that keep screens made of the component library. `lint.enforceBlocks` rejects a hand-made `<button>`, `<input>`, `<select>` and other controls, and `lint.enforceBlockLook` warns about elements and library components given a look of their own. An `own-part: <reason>` comment allows one, `pikku validate --explain` lists every reason by file, and the `ownParts()` plugin from `@pikku/cli/vite` keeps that list up to date while developing.

## 0.12.23

### Patch Changes

- 677e88e: `pikku validate` requires three more rules from the `@pikku/cli/oxlint` plugin: no bare `Error` thrown from a function (`lint.enforceTypedErrors`), no `ForbiddenError` in a function body instead of `permissions` (`lint.enforcePermissionGate`), and no `if (!session) throw` in a `pikkuFunc`, which always has a session (`lint.enforceNoSessionGuard`). Run `pikku enable oxlint` to add them to an existing app, or set a key to `"off"`.
- d7c7784: `pikku validate` requires a new oxlint rule, `pikku/prefer-execute-take-first-or-throw`, from the `@pikku/cli/oxlint` JS plugin: `executeTakeFirst()` followed by `if (!row) throw ...` becomes `executeTakeFirstOrThrow(() => ...)`. Run `pikku enable oxlint` to add it to an existing app, or set `lint.enforceThrowingQueries` to `"off"`.
- f4dcde6: Register outbound providers and conversations with `wireMessaging` from `#pikku/messaging` or `@pikku/core/messaging`. Use `wire.messaging.reply` or return a message to reply in the originating Slack thread. Run `pikku update --update` to migrate legacy imports and recognized handler references, then run `pikku all`. The listener service is now `LocalMessagingService` from `@pikku/core/services/local-messaging`. Studio setup uses `definePlugin({ messaging })` and the admin status query uses `admin:messagingStatus` with `admin:messaging:read`. Review the runtime status table rename in the migration guide before applying schema changes.

  Messaging adapters can specialize the shared input and reply contracts. Use `InboundMessage` and `OutboundMessage` for portable handlers, or the provider’s types for metadata and rich content. `wireMessaging` checks the handler against its adapter.

## 0.12.22

### Patch Changes

- f3e1500: Refresh third-party dependencies across the workspace. The Vite plugins now accept Vite 8, the browser service accepts Puppeteer Core 26.2.0, and React Email accepts Paraglide 3, Magic String 1 and Oxc Parser 0.163 alongside the existing peer versions.

## 0.12.21

### Patch Changes

- 4189182: `create-pikku` offers templates (full apps: `starter`, `online-shop`, `nextjs-full`) and recipes (the parts needed to run Pikku in one place) as separate choices, with a new `--recipe` flag; `--template` still accepts a recipe name, and `starter-template` and `cloud` still mean the starter. `--template online-shop` downloads `pikkujs/template-online-shop` and removes what exists only for the website — `@snippet` marker lines, `*.example.*` files, `client-examples.ts`, `pikku.example.config.json` and website-only `package.json` scripts — refusing to create the project if kept code imports a removed file. A template can declare these rules in a `template.json`.
- 8e13d2f: `pikku enable oxlint` and `create-pikku` now exempt `**/artifacts/**` from the code-policy rules, like `**/scripts/**`. The reference importers a website clone keeps under `artifacts/references/<site>/import.ts` are standalone programs that read the app's address from the environment and their content from disk, so they need `process.env` and file access. Projects already created add the entry to the exemption in their `.oxlintrc.json`.

## 0.12.20

### Patch Changes

- 4443455: Update dependencies to their latest versions. The packages that use better-auth now require 1.7.29 or newer. `pikku validate` reports an error for a project on an older better-auth. `pikku db` no longer wraps the database it hands the auth factory to silence Better Auth's schema check, which 1.7.29 runs on first use.
- a1d8689: `pikku validate` now requires three more oxlint rules at `error` in every project, not only with `lint.strict`: `typescript/ban-ts-comment` (no `@ts-ignore` / `@ts-nocheck`, and `@ts-expect-error` only with a reason), `typescript/no-explicit-any`, and `unicorn/no-abusive-eslint-disable` (no `eslint-disable` / `oxlint-disable` comment that names no rule). A config without them reports `oxlint-rule-missing`, as does one that keeps a rule on with an option that lets the case through (`ts-ignore`/`ts-nocheck` other than `true`, `ts-expect-error: false`, `ignoreRestArgs: true`), an `overrides` entry that lowers one for any files (tests included), or a `plugins` list without `unicorn` (setting `plugins` replaces oxlint's defaults, and the rule silently drops out). Each use in the source is reported as `oxlint-typescript-ban-ts-comment`, `oxlint-typescript-no-explicit-any` or `oxlint-unicorn-no-abusive-eslint-disable`; generated output stays excluded. `pikku enable oxlint` and `create-pikku` write the rules and the plugin and remove the defeating options. The strict preset's `typescript/no-explicit-any` moves from `warn` to `error`. Existing apps: run `pikku enable oxlint`, then fix what `pikku validate` lists.

## 0.12.19

### Patch Changes

- 51b5bff: The default scaffold always downloads the latest `main` of `pikkujs/starter-template`, not a pinned commit. The pin had fallen four commits behind and still wrote `clientFiles.fetchFile`, `websocketFile` and the other keys the CLI now refuses, with `@pikku/cli` 0.12.206, so a new project failed every `pikku` command from the current CLI.

## 0.12.18

### Patch Changes

- d26e21e: The default template is downloaded from `pikkujs/starter-template` at a pinned commit, so the project directory is populated. For the starter, `--version` names a ref of that repository. A downloaded template that is empty or has no `package.json` makes `create-pikku` exit with a non-zero status without creating a project. Each run downloads into a new directory inside the project and removes it afterwards.

  The starter template is installed, set up and started with Bun. It refuses `--yarn-link` and any `--package-manager` other than `bun`, and stops with a message when it is going to install and `bun` cannot be run. The next steps it prints use Bun and include creating the database, which `create-pikku` does not do itself. For every template, a failed install or setup step makes `create-pikku` exit with a non-zero status instead of reporting the setup as complete.

## 0.12.17

### Patch Changes

- 95f52d4: `cleanPikkuConfig` strips a `../functions` `rootDir` and rewrites the `../functions/tsconfig.json` reference, so templates copied out of `recipes/` no longer point outside the new project.
- bc54ce1: Remove `--stackblitz`. It scaffolded `pikku-gen` as the generated directory, but the CLI now always writes `.pikku` and has no `outDir` setting, so the option produced a project that could not resolve `#pikku`. Generated files go to `.pikku`; use a different sandbox.
- a028d3e: `pikku validate` requires two more code-policy rules in the app's oxlint, and `lint.enforceVariablesService` moves to a stricter rule. `lint.enforceSupervisor` (default `error`) forbids `child_process`, `execa`, `cross-spawn`, `shelljs` and `Bun.spawn` / `Bun.spawnSync` / `Bun.$`. `lint.enforceCliCommands` (default `error`) forbids `process.argv`, `Bun.argv`, `Deno.args`, `commander`, `yargs`, `minimist` and `parseArgs` from `node:util`. `lint.enforceContentService` also covers `fs-extra` and `graceful-fs`. `lint.enforceVariablesService` now requires `no-restricted-properties` on `process.env` instead of `node/no-process-env`, so `{ ...process.env }`, `const { env } = process` and `globalThis.process.env` (also through `global` and `self`, and for `Bun` and `Deno`) are reported; a config that only has the node rule fails with `oxlint-enforce-variables-service`. Run `pikku enable oxlint` to add the entries; it also writes an `overrides` entry that turns the rules off for `start.ts`, `server.ts`, `bin/`, `scripts/` and tests, and `create-pikku` writes the same config. One line is exempted with `// oxlint-disable-next-line <rule> -- reason`. The keys apply to apps and addons, not library packages. See `docs/MIGRATION.md`.

## 0.12.16

### Patch Changes

- 3739928: `pikku dev` without `--port` now listens on the port in the local environment's `apiUrl` (the non-production loopback environment, `local` preferred), falling back to 3000; an explicit `--port` still wins and a non-numeric one is refused. The `pikku` bin re-runs itself on bun when Node is older than 24 (which has no `node:sqlite`), and exits with a message naming both fixes when bun is not installed, so `bunx --bun` is no longer needed. The starter's `scripts/dev.mjs` is gone: its `dev` script is plain `pikku dev`, which already loads `.env`, generates the local secrets and starts every frontend. Behaviour change for a project whose local `apiUrl` names a port other than 3000 and that ran `pikku dev` without `--port`: it now binds the apiUrl's port.

## 0.12.15

### Patch Changes

- c9850cc: `pikku dev` without `--port` now listens on the port in the local environment's `apiUrl` (the non-production loopback environment, `local` preferred), falling back to 3000; an explicit `--port` still wins and a non-numeric one is refused. The `pikku` bin re-runs itself on bun when Node is older than 24 (which has no `node:sqlite`), and exits with a message naming both fixes when bun is not installed, so `bunx --bun` is no longer needed. The starter's `scripts/dev.mjs` is gone: its `dev` script is plain `pikku dev`, which already loads `.env`, generates the local secrets and starts every frontend. Behaviour change for a project whose local `apiUrl` names a port other than 3000 and that ran `pikku dev` without `--port`: it now binds the apiUrl's port.

## 0.12.14

### Patch Changes

- a1aae90: Fetch runtime templates from the repository's `recipes/` directory (renamed from `templates/`).
- c2314ca: Separate the mesh from remote addons, make addon `expose` opt-in, and stop passing remote addon errors through.

  **Breaking — the mesh is renamed.** `PIKKU_REMOTE_SECRET` → `PIKKU_MESH_SECRET`, `POST /remote/rpc/:rpcName` → `POST /mesh/rpc/:rpcName`, `rpc.remote()` → `rpc.mesh()`, `pikkuRemoteAuthMiddleware` → `pikkuMeshAuthMiddleware`, `@pikku/core/remote` (`buildRemoteHeaders`) → `@pikku/core/mesh` (`buildMeshHeaders`), `pikku enable remote-rpc` / `scaffold.remoteRpc` → `pikku enable mesh-rpc` / `scaffold.meshRpc`, and the queue `pikku-remote-internal-rpc` → `pikku-mesh-rpc`. Mesh tokens now use audience `pikku-mesh` and HKDF info `pikku:mesh-session`, so every unit of a split deploy must be released together. `remote: true` on a function is unchanged.

  **Breaking — `wireAddon({ expose })` is opt-in.** Installing an addon no longer puts its `expose: true` functions on `POST /rpc`. `expose: true` on the wiring opens them, a list opens the named ones, and a list can no longer open a function the addon did not declare `expose: true` (PKU343). The "exposed function has no gate" warning moves from the addon's own build to the app that opts in. OpenAPI-generated addons now declare every operation `expose: true`, so their install-time lists keep working.

  **Breaking — `wireRemoteAddon` uses the host's public RPC route.** Calls go to `{serverUrl}/rpc/<fn>` with `{ rpcName, data }` and `x-pikku-remote-contract: 1`; a host answers such a call only for functions that are `expose: true` and `remote: true`. `wireRemoteAddon` gains `expose` (forwarded from `rpc.exposed`, after the caller's `addonMayReach` check), `timeoutMs` (default 30s) and a `headers` hook. `RemoteAddonRequestError` is removed: a registered `PikkuError` named by a 4xx is rebuilt with its status and message, any other 4xx becomes the standard error for its status without the body, and a 5xx, network failure or unreadable body becomes `RemoteAddonFailedError` (502) and is logged on the consumer. A timeout is `RemoteAddonTimeoutError` (504).

## 0.12.13

### Patch Changes

- 01036e4: Pin bun 1.4.3: new projects declare `"packageManager": "bun@1.4.3"`, and `pikku validate` and the Studio Cloud smoke check recommend it.
- 674af8a: Bump every external dependency to its latest minor or patch release.
- 135811c: Move @types/node to 26.
- 19895c4: Every publishable package now ships only what it needs,, as `@pikku/core` does:

  - A `files` allow-list: `dist` (and `@pikku/aws-services`' `scripts`), plus the `README.md`, `LICENSE` and `package.json` npm always includes. Tarballs no longer carry `knowledge/`, `run-tests.sh`, test fixtures, stray `src/` files, the CHANGELOG or `tsconfig.tsbuildinfo`.
  - `build` deletes `dist/` and `tsconfig.tsbuildinfo` first (`bun run clean`), so a local publish can no longer ship modules whose sources were deleted.
  - `./package.json` is exported, so `import pkg from '@pikku/<name>/package.json'` resolves under an `exports` map.

## 0.12.12

### Patch Changes

- fdcc821: Fabric is gone from the open toolchain. The previous names are removed with no aliases.

  The CLI group is `pikku cloud …` and the export is `@pikku/cli/cloud`. The project link is the `cloud` key of `pikku.config.json` (`cloud.projectId`), the CLI keeps its local state in `~/.pikkustudio` (run `pikku cloud login` again), and the project config file is `pikkustudio.config.json`.

  Every environment variable drops the `FABRIC_` prefix for `PIKKUSTUDIO_` with the same suffix: `PIKKUSTUDIO_API_URL`, `PIKKUSTUDIO_PROJECT_ID`, `PIKKUSTUDIO_TOKEN`, `PIKKUSTUDIO_OPERATOR_TOKEN`, `PIKKUSTUDIO_AUTH_PUBLIC_KEY`, `PIKKUSTUDIO_STAGE_ID` and the rest. Rename them wherever you set them.

  Wire ids: the operator sign-in route is `/sign-in/cloud`, the plugin and mode literal is `'cloud'`, the Better Auth plugin is `pikkuCloud`, its session field is `pikkustudioadmin`, and the signature header is `x-cloud-sig`. The cloud API calls are `getCloudLogs`, `getCloudLogsByStageKind`, `cloudCliProjects`, `cloudCliDeployments`, `providedByCloud` and `recordCloudAnalyticsEvents`. Addon packages are `@pikkustudio/*`, scaffolded files live under `scaffold/cloud` and `__cloud_*__`, and the API hosts are the `pikkustudio.app` and `pikkustudio.dev` domains.

  `pikku skills install --fabric` is `--cloud`, the install group is `cloud`, and the skills are `pikku-cloud`, `pikku-cloud-debug`, `pikku-admin-to-cloud` and `pikku-blueprint-to-cloud`.

  The stale analytics forwarder copies are removed from the online-shop example and the starter template.

  The sealed-box salt stays `pikkufabric/sealed-box/v1`: it is a cryptographic constant that already-sealed secrets depend on.

- 6a0d4d3: `@pikku/cucumber` is removed from the repo; deprecating it on npm is a manual follow-up after this release. Its final release (0.12.18) was already an empty stub; nothing in Pikku depends on it. Pikku end-to-end tests are written with `pikkuFeature` / `pikkuScenario` and `pikkuScenarioStep`, which are typed Pikku functions run by `pikku scenario run`; there is no Gherkin, step-definition registry or World. The scenario skill, knowledge decisions and `create-pikku` starter description no longer mention Cucumber.

## 0.12.11

### Patch Changes

- e71857d: `@pikku/mantine` and the `pikku-mantine` skill are removed. Theming guidance, the accessibility, i18n and RTL rules, and the blueprint rebuild values now describe Tailwind and shadcn, `pikku validate` checks the `packages/theme` contract instead of the Mantine theme package, and `create-pikku` defaults to the starter template's `app` frontend. `@pikku/react-layout-panel` is removed; its shell and dock live in the pikkujs/shadcn-registry repo as a shadcn item.

## 0.12.10

### Patch Changes

- ea77ce8: New apps scaffolded from the in-repo templates now include `oxlint` and `oxlint-tsgolint`, a `.oxlintrc.json` with the type-aware promise rules at `error`, and a `lint` script, so they pass `pikku validate`'s oxlint checks.

## 0.12.9

### Patch Changes

- 6f6c35e: The `fabric` template is downloaded from `pikkujs/pikku/templates/starter-template` at the requested version, like every other template, instead of the separate `pikkujs/starter-template` repo.

## 0.12.8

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

## 0.12.7

### Patch Changes

- 80eb5c0: Add a `tanstack` fullstack template: a TanStack Start SPA served by `pikku serve` from the same origin as the API.

## 0.12.6

### Patch Changes

- 6ff72d3: Raise the supported Bun version to 1.4.

  `@pikku/bun-server` and `@pikku/kysely-bun-sqlite` now declare `engines.bun: >=1.4.0`
  and build against `@types/bun@^1.4.0`. `create-pikku` scaffolds
  `"packageManager": "bun@1.4.0"`, and the fabric `smoke`/`validate` commands default to
  and recommend the same version. CI pins `oven-sh/setup-bun` to 1.4.0 instead of
  tracking `latest`.

## 0.12.5

### Patch Changes

- 786dae5: Bump every dependency whose latest release is a major across the monorepo, and
  port the code the majors broke: `cookie` 2's `parseCookie`/`stringifySetCookie`
  API in `@pikku/core` and the three runtime HTTP adapters, and assistant-ui 0.15's
  store client in `@pikku/assistant-ui`.
- 6eef0a0: Bump every dependency to its latest compatible minor/patch across the monorepo.
- 0c93a37: fix(create): retry a template download that failed on a blip

  `create-pikku` asked api.github.com for a template tarball exactly once. A 504
  from it — which that endpoint returns often enough to matter — ended the
  scaffold with "Failed to download templates", and in CI that reads as a broken
  pull request rather than as the weather.

  Transient failures (5xx, 429, connection resets, `fetch failed`) are now
  retried three times with backoff. A 404 is not transient: a template or branch
  that is genuinely gone still fails on the first attempt, so a deleted branch
  reports immediately instead of after a round of retries.

- 26b29e1: Scaffold every template onto the `#pikku` alias

  Templates are the one tree copied verbatim into a user's project, so whatever
  they import is what every new Pikku app starts life importing. They reached
  generated output through relative paths — `../../functions/.pikku/…` in a
  runtime template, `../../.pikku/…` inside the functions template — which taught
  the wrong habit and broke as soon as `create-pikku` relocated the directory,
  as it does for StackBlitz.

  Those specifiers now go through `#pikku/…`, resolved by tsconfig `paths`. A
  runtime template points at the functions template next door, and `paths` is the
  only mechanism that reaches it: Node rejects an internal-imports target that is
  not `./`-relative or a bare package specifier, so a `../` target throws
  `ERR_INVALID_PACKAGE_TARGET` rather than resolving. Only `functions` and
  `function-addon`, which own the `.pikku` they point at, carry an `imports` map.

  `templates/bun` keeps its relative path. Bun treats a `#`-prefixed specifier as
  a Node subpath import and does not apply `paths` to it, so neither half of the
  alias reaches next door; it needs a workspace dependency on the functions
  template to make a bare specifier a legal target, which is a separate change.

  Two guards in `template-alias-surface.test.ts` hold the shape: no template
  reaches generated output through a relative path, and no template declares an
  `imports` target Node will reject.

## 0.12.4

### Patch Changes

- 637e668: State every package's license in the package itself.

  Eight publishable packages had no `license` field, `@pikku/aws-services` said `UNLICENSED` by accident, and no package carried a LICENSE file at all — the grant lived only in the repo root, which npm tarballs never include. Every publishable package now declares its license and ships the matching LICENSE file, and `yarn check:licenses` fails the release if the two ever disagree.

  `@pikku/console` is now explicitly BUSL-1.1 and named in the root LICENSE's Licensed Work alongside `@pikku/cli` and `@pikku/inspector`; the Additional Use Grant still permits production use for any purpose, including in free and open source software. Everything else — runtimes, services, clients, deploy adapters and the agent skills — is MIT, as the root LICENSE already said.

- def0f17: Stop stamping today's date into a scaffolded project's `wrangler.toml`.

  `wranglerChanges` rewrote `compatibility_date` to the current date, which a released `workerd` can never honour — it lags the calendar, and answers `This Worker requires compatibility date "<today>", but the newest date supported by this server binary is "<earlier>"`, then fails to start. So `wrangler dev` was broken in every freshly created cloudflare project, and pikku's own cloudflare template CI jobs failed for the same reason.

  The template's pinned `compatibility_date` is now left alone, matching how `@pikku/deploy-cloudflare` pins its own `COMPAT_DATE`. Bumping it stays a deliberate act, which is what a compatibility date is for.

## 0.12.3

### Patch Changes

- 41ce2cb: Upgrade to TypeScript 6 and raise the minimum Node.js version to 22.

  All packages now build against `typescript@^6.0.3` and declare `engines.node >= 22`. Internal tooling (`ts-json-schema-generator`, `zod-to-ts`) was bumped to TypeScript 6-compatible releases.

## 0.12.2

### Patch Changes

- f3f3031: Add `fabric` template — clones `pikkujs/starter-template` verbatim, then prompts for the frontend scaffold to keep (react-vite-mantine static or nextjs-tailwind SSR) and removes the others. Backend (functions + sdk + sql) is always retained.

## 0.12.0

## 0.12.1

### Patch Changes

- 4e52200: Add \_\_raw CLI channel handler for server-side arg parsing. Enables WebSocket CLI clients to send raw args without needing client-side command metadata.

### New Features

- New templates for AI agents, workflows, and remote RPCs

## 0.11.0

## 0.11.2

### Patch Changes

- db9c7bf: Fix srcDirectories paths and config cleanup for workflow templates

### Fixes

- ddd87eaf: Fix srcDirectories paths and config cleanup for workflow templates

## 0.11.1

### Patch Changes

- 1d064c5: feat: using pikku cli to drive the pikku cli

### Minor Changes

- Add workflows-bullmq and workflows-pg-boss templates

# create-pikku

## 0.10.1

### Patch Changes

- c6f9bb9: Update WebSocket client and create-pikku for channel middleware

  **Updates:**
  - Update WebSocket client to handle channel middleware properly
  - Update create-pikku template generation for channel configurations
  - Improve template utilities and tests

## 0.10.0

This release includes significant improvements across the framework including tree-shaking support, middleware/permission factories, enhanced CLI functionality, improved TypeScript type safety, and comprehensive test strategies.

For complete details, see https://pikku.dev/changelogs/0_10_0.md

## 0.9.5

### Patch Changes

- 7e1f9a2: create: run pikku silently on start to reduce noise

## 0.9.4

### Patch Changes

- a5c2eff: feat: run sse and other tests on initial start to ensure setup correctly

## 0.9.3

### Patch Changes

- 6ff2f99: fix: stackblitz doesnt like hidden folders, so generate pikku in another

## 0.9.2

### Patch Changes

- fdb1593: feat: adding silent option to cli
- fdb1593: core: bumping everything with a patch to sync up the major release inconsistencies in dependencies
- 22a1d7a: feat: adding remaining templates

## 0.9.1

### Patch Changes

- bb5803b: feat: adding stackblitz compatability

## 0.9.0

### Breaking Changes

- Normalized all transports to use "wirings" instead of events/routes/transports for consistency across the framework

## 0.8.0

- Updated for 0.8.0 compatibility with new project templates

## 0.0.12

### Patch Changes

- 378e46c: fix: invalid yarnlink check

## 0.0.11

### Patch Changes

- 2a000ea: fix: include the .pikku folder in the root directory in tsconfig to pickup schemas

## 0.0.10

### Patch Changes

- 412f136: updating local content service

## 0.0.9

### Patch Changes

- 60b2265: refactor: supporting request and response objects

## 0.0.8

### Patch Changes

- ee5c874: feat: moving towards using middleware for http and channels

## 0.0.7

### Patch Changes

- d037fa1: fix: create dir for non templates
- de4a36b: refactor: renaming serverless templates to aws-lambda

## 0.0.6

### Patch Changes

- 49182d6: refactor: allowing nextjs-app to be created via create cli

## 0.0.5

### Patch Changes

- f8881ee: fix: run @pikku/cli correctly after create

## 0.0.4

### Patch Changes

- 615740e: fix: only ask for the version via the cli line

## 0.0.3

### Patch Changes

- dbbd304: feat: better support of yarn monorepo

## 0.0.2

### Patch Changes

- bdcc89a: feat: adding intro logo to cli based commands
- cb7bfdc: chore: remove ncu and tsc from packages

## 0.0.1

### Patch Changes

- 4a4a55d: fix: adding missing commander package
