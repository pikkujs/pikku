# @pikku/playwright

## 0.12.92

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
  - @pikku/test@0.12.5

## 0.12.91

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
  - @pikku/test@0.12.1

## 0.12.90

### Patch Changes

- 0ba69e8: `pikku ui pages compare --reference <dir> --baseUrl <url>` compares a frontend's pages with reference screenshots named `<id>-<width>.jpg|png` (a pikku-site-clone capture): each page is photographed at each width found in the reference (or `--widths`), both images are scaled to one width and aligned at the top, and `<id>-<width>.diff.png` (reference | changed pixels in red | ours) and `report.json` are written to `--out` (default `<outDir>/pages/compare/<app>`). It reports the changed-pixel share, the page heights and their difference, and, where the reference has a `<id>-<width>.layout.json`, the capture script's section differences, worst first. A reference page with no route (index is `/`, `<id>` is `/<id>`, or `map.json`/`--map`) or a 404 is MISSING. `--threshold <percent>` exits non-zero when a page is over it or missing. Images are decoded with `pngjs` and `jpeg-js`. `screenshotPages` takes a `width` and an `inspect(page)` hook. The pikku-site-clone skill keeps its capture in `artifacts/references/<site>/` (site = the host name) and compares after every page with `pikku ui pages compare`.
- Updated dependencies [6da4140]
- Updated dependencies [cbfc133]
- Updated dependencies [5bee160]
- Updated dependencies [fa51478]
- Updated dependencies [21eb299]
- Updated dependencies [57ddb6d]
- Updated dependencies [2d788a3]
  - @pikku/core@0.12.161

## 0.12.89

### Patch Changes

- 674af8a: Bump every external dependency to its latest minor or patch release.
- 135811c: Move @types/node to 26.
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

## 0.12.88

### Patch Changes

- fdcc821: Fabric is gone from the open toolchain. The previous names are removed with no aliases.

  The CLI group is `pikku cloud …` and the export is `@pikku/cli/cloud`. The project link is the `cloud` key of `pikku.config.json` (`cloud.projectId`), the CLI keeps its local state in `~/.pikkustudio` (run `pikku cloud login` again), and the project config file is `pikkustudio.config.json`.

  Every environment variable drops the `FABRIC_` prefix for `PIKKUSTUDIO_` with the same suffix: `PIKKUSTUDIO_API_URL`, `PIKKUSTUDIO_PROJECT_ID`, `PIKKUSTUDIO_TOKEN`, `PIKKUSTUDIO_OPERATOR_TOKEN`, `PIKKUSTUDIO_AUTH_PUBLIC_KEY`, `PIKKUSTUDIO_STAGE_ID` and the rest. Rename them wherever you set them.

  Wire ids: the operator sign-in route is `/sign-in/cloud`, the plugin and mode literal is `'cloud'`, the Better Auth plugin is `pikkuCloud`, its session field is `pikkustudioadmin`, and the signature header is `x-cloud-sig`. The cloud API calls are `getCloudLogs`, `getCloudLogsByStageKind`, `cloudCliProjects`, `cloudCliDeployments`, `providedByCloud` and `recordCloudAnalyticsEvents`. Addon packages are `@pikkustudio/*`, scaffolded files live under `scaffold/cloud` and `__cloud_*__`, and the API hosts are the `pikkustudio.app` and `pikkustudio.dev` domains.

  `pikku skills install --fabric` is `--cloud`, the install group is `cloud`, and the skills are `pikku-cloud`, `pikku-cloud-debug`, `pikku-admin-to-cloud` and `pikku-blueprint-to-cloud`.

  The stale analytics forwarder copies are removed from the online-shop example and the starter template.

  The sealed-box salt stays `pikkufabric/sealed-box/v1`: it is a cryptographic constant that already-sealed secrets depend on.

- 6a0d4d3: `@pikku/cucumber` is removed from the repo; deprecating it on npm is a manual follow-up after this release. Its final release (0.12.18) was already an empty stub; nothing in Pikku depends on it. Pikku end-to-end tests are written with `pikkuFeature` / `pikkuScenario` and `pikkuScenarioStep`, which are typed Pikku functions run by `pikku scenario run`; there is no Gherkin, step-definition registry or World. The scenario skill, knowledge decisions and `create-pikku` starter description no longer mention Cucumber.
- 33b102d: Virtual users now have one name everywhere. The id column of `virtual_user_run` and `virtual_user_schedule` is `virtual_user_id` (a migration renames it in place), the CLI group is `pikku virtual-user …`, and the declarations and imports live under `@pikku/core/virtual-user`. The previous names are removed with no aliases.

  The default virtual user email domain is now `virtualuser.invalid`: apps that rely on the default domain get new accounts at the next provisioning (`pikku virtual-user sync`, deploy, or `pikku dev` start), and the old rows stay unused.

  The sign-in surface carries the same name. The route is `/sign-in/virtual-user`, the environment variables are `PIKKU_ALLOW_VIRTUAL_USER_SIGN_IN` and the `PIKKU_DEV_VIRTUAL_USER_SIGN_IN` / `VITE_*` equivalents, the Better Auth plugin is `pikkuVirtualUser`, the scenario step option and wire member are `virtualUser` and `virtualUsers`, and the Better Auth user flag column is `virtual_user`. Rename the environment variables wherever you set them, and add a migration that renames the flag column on the `user` table. Nothing is aliased.

  The conversation runner is now `@pikku/core/virtual-user/conversation`, replacing the old `-flow` subpath. Update the import; the old subpath is gone.

- a084c3b: Virtual users sign themselves in. A scheduled run signs in from inside the app through a server-only Better Auth endpoint, then drives the app over HTTP with the cookie. Outside callers (`pikku dev`, `pikku scenario run`, `pikku virtual-user run` and `rpc`, `pikku pages screenshot --as`, the Playwright provider) present one signed, short-lived, single-use EdDSA statement, which the app checks against `VIRTUAL_USER_VERIFY_KEY`; `pikku dev` generates the key pair, and a deployed stage's deployer holds `VIRTUAL_USER_SIGNING_KEY`. `@pikku/jose` gains `JoseVirtualUserStatementVerifier` and `@pikku/better-auth` takes `verifyKey`. Removed with no aliases: the operator token and `OperatorSignIn`, derived per-virtual-user secrets, `SCENARIO_VIRTUAL_USER_SECRET`, `PIKKU_VIRTUAL_USER_SECRETS`, `pikku virtual-user secret`, and `wireVirtualUserSignIn`. In production neither sign-in endpoint is registered.

  The scenario cookie jar moved to `services` and `createCookieJar` is exported from `@pikku/core/virtual-user`, which removes the wire-to-wire import cycles; `VirtualUserSignIn.headers` is now optional.

  Migration for apps: pass `verifyKey: await variables.get('VIRTUAL_USER_VERIFY_KEY')` to `pikkuVirtualUser` instead of `secret`, declare that variable as optional, delete any `SCENARIO_VIRTUAL_USER_SECRET` secret and any `wireVirtualUserSignIn` call, and stop passing `secret` or `operator` to `createHttpVirtualUsers`. A stage that must run scenarios still opts in with `PIKKU_ALLOW_VIRTUAL_USER_SIGN_IN`.

- Updated dependencies [fdcc821]
- Updated dependencies [33b102d]
- Updated dependencies [6a25c70]
- Updated dependencies [a084c3b]
  - @pikku/core@0.12.142

## 0.12.87

### Patch Changes

- ddfd4e8: `pikku ui pages list|screenshot` lists a frontend's pages and photographs them. `@pikku/playwright` exports `openPageSession`, `screenshotPages` and `screenshotName`.
- 5b04314: The element drivers resolve shadcn and Radix components (Select, Checkbox, Switch, Tabs, Dialog, sonner toasts, Calendar) instead of Mantine ones. The locator namespace is exported as `ui` rather than `mantine`.
- Updated dependencies [b04e444]
- Updated dependencies [d3d8a98]
- Updated dependencies [658da50]
  - @pikku/core@0.12.141

## 0.12.86

### Patch Changes

- ff38f13: The recording cursor no longer appears in screenshots — it is drawn for the video only.
- Updated dependencies [f02585e]
- Updated dependencies [5586749]
  - @pikku/core@0.12.127

## 0.12.85

### Patch Changes

- 5ab24ad: Scenario recordings can be followed by eye, at no cost to the run. The encode holds each browser step's starting screen, and the last frame, for two seconds (`E2E_VIDEO_STEP_HOLD_MS`, `0` to turn off). The step offsets in the run record account for the holds. Recordings are made at the viewport's own size instead of Playwright's 800px downscale, and they show a pointer that follows the mouse and jumps to each filled field. Drivers get an optional `ScenarioBrowserProvider.markVideoStep(actor)`, which returns a step's offset in the finished video. It is preferred over `videoStartedAt`.
- Updated dependencies [4a9dcd2]
- Updated dependencies [5ab24ad]
- Updated dependencies [42b7ac3]
  - @pikku/core@0.12.120

## 0.12.84

### Patch Changes

- b4a895e: A scenario step row now carries where it fell inside each actor's recording, and a scenario result now says which feature it came from by id as well as by title.

  The video offset is recorded rather than estimated. Documentation built out of a run has to turn a step sentence into an exact moment — a chapter marker, or a still pulled with `ffmpeg -ss` — and the only number available until now was the scenario clock summed out of the ladder. That clock is not the video's: recording starts when the actor's browser context opens, which is somewhere after step one, and every RPC step before or between the browser ones burns scenario time while the file sits still. The two drift apart by however much of the scenario happened off camera, and a still forty seconds out is a picture of the wrong screen with nothing to say it is wrong.

  So `ScenarioStepRow.video` is stamped at the moment the step runs, from the driver's own clock: `ScenarioBrowserProvider.videoStartedAt(actor)` reports when that actor's context was opened with `recordVideo`, and the runner subtracts. It is a list of `{ actor, offsetMs }` rather than one number, because a video belongs to an actor and not to the scenario — one step touching two windows falls at a different moment in each, and an offset that does not name its file cannot be seeked to. A run without video, a step with no actor, and a step that never ran all carry nothing, which is what keeps the console's existing estimate as the fallback for runs recorded before this.

  `ScenarioResult.featureId` is the other half of the same problem. `feature` is a title written for people to read and rewritten whenever the wording improves, so nothing downstream could key off it; the id `addFeature` registered the feature under does not move. The runner threads it from the plan, which read it off the registry, instead of deriving it from the label. `scenarioName` already carried the registration id and keeps it.

- Updated dependencies [b4a895e]
- Updated dependencies [b4a895e]
  - @pikku/core@0.12.118

## 0.12.83

### Patch Changes

- 87971bd: `browser.screenshot('the order, confirmed', { showcase: true })` marks one shot as fit to publish outside the run, and the artifact ledger carries the flag. A gallery, a docs page or a marketing card can then be built from the scenario run itself instead of a second browser pass configured somewhere else, and the author of the step — the only one who knows the page is at a moment worth showing a stranger — is who decides.

  Each filed screenshot also carries an `id`: the same shot under one key across runs. `path` leads with the order the run happened in, so inserting a step ahead of a shot renumbers it and anything meant to outlive one run (a caption override, a diff against last week's build) loses track of it.

  Two supporting fixes in `@pikku/playwright`: contexts open at a pinned `viewport` (1440x900, overridable per config or via `E2E_VIEWPORT_WIDTH`/`E2E_VIEWPORT_HEIGHT`) and screenshots are taken with animations disabled, so two runs of the same scenario photograph the same thing. `{ fullPage: true }` is available for shots of a whole scrollable page.

- Updated dependencies [87971bd]
- Updated dependencies [b312867]
- Updated dependencies [51bd35a]
  - @pikku/core@0.12.116

## 0.12.82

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

## 0.12.81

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

- Updated dependencies [a0ed1e8]
  - @pikku/core@0.12.100

## 0.12.80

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

- Updated dependencies [ee9da9e]
- Updated dependencies [7a15c9c]
- Updated dependencies [ee9da9e]
  - @pikku/core@0.12.99

## 0.12.79

### Patch Changes

- 09aff02: Point `pikku scenario run`, `pikku persona`, and `pikku persona sync` at a
  deployed environment.

  Each of the three read `SCENARIO_ACTOR_SECRET` directly and failed without it,
  which meant a deployed target was unreachable no matter what credentials you
  held. They now share one resolver: `FABRIC_OPERATOR_TOKEN` for a deployed stage,
  `SCENARIO_ACTOR_SECRET` for a local `pikku dev` one, and an error naming both
  when neither is set. The operator token wins when both are present, being the
  stronger of the two.

  Browser runs follow the same split. `@pikku/playwright` takes `operator` as an
  alternative to `secret`, plants the operator session on the actor's context and
  sets the impersonation header on it — so a browser step and an RPC step in one
  scenario still act as one user.

  Set `PIKKU_PERSONA_CREATE_MISSING=true` to let a run provision persona accounts
  the target does not have. It is off by default.

- Updated dependencies [09aff02]
  - @pikku/core@0.12.91

## 0.12.78

### Patch Changes

- 6eef0a0: Bump every dependency to its latest compatible minor/patch across the monorepo.
- 2b57ca8: A persona can name the `app` they sign into, and a browser run takes a url per app (`--app-url <app>=<url>`, or `appUrls` on the environment). Each actor's browser context navigates against its own app's base, so a product that is more than one frontend can be proved in one run — including a scenario that crosses from one app to the other. A run whose personas name an app nobody gave a url for is refused rather than browsing the wrong app's pages.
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

## 0.12.77

### Patch Changes

- 6794681: Publish the ecosystem surface as per-area sub-barrels under `@pikku/core/ecosystem/*`, and point generated code, the CLI, the inspector and the runtime adapters at them.

  348 names that only generated code, the toolchain or a runtime adapter ever imports now have a second home on `@pikku/core/ecosystem/<area>` — one sub-barrel per area, matching how core already publishes its entrypoints, so no single barrel grows without bound and a consumer only pulls in the area it uses.

  This step is additive: every name is still exported from the entrypoint it was published from before, so nothing downstream breaks. Removing them from the app-facing barrels is a later change, and needs a release carrying `./ecosystem/*` first.

- Updated dependencies [7406bfe]
- Updated dependencies [6794681]
  - @pikku/core@0.12.84

## 0.12.76

### Patch Changes

- eba75ea: export browserConfigFromEnv from the package root so a scenario bootstrap can re-export it

## 0.12.75

### Patch Changes

- 438b776: Move the scenario and feature surface off `@pikku/core/workflow` and onto
  `@pikku/core/scenario`. Scenarios extend workflows, so the production workflow
  wiring no longer names a scenario module in its import graph. Feature and
  scenario types are declared in their own `scenario.types.ts` rather than in
  `workflow.types.ts`. Import `requireActor`, `requireScenarioEnv`, `pollUntil`,
  `createCookieJar`, `addFeature`, `ScenarioHttpResponse` and the rest from
  `@pikku/core/scenario`; `HttpPersonasConfig` now comes from
  `@pikku/core/persona` rather than `@pikku/core/services`.
- Updated dependencies [02c4fe5]
- Updated dependencies [438b776]
- Updated dependencies [438b776]
  - @pikku/core@0.12.83

## 0.12.74

### Patch Changes

- fd9d834: Stop publishing internals that only their own package or file used. The declarations stay; only the entrypoint re-export is removed, so nothing that imported a name from where it is declared is affected.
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

## 0.12.73

### Patch Changes

- c524adf: fix(playwright): count a scenario's captures once, not once per actor

  The index leading a capture's filename exists to give a directory listing the
  order the run happened in. It was held on `ActorSession`, and the provider opens
  one session per actor — so a scenario driving two people wrote `01` twice, and
  the listing described an order that never occurred.

  The scenario name and the count now live on one capture context the provider
  hands to every session by reference, reset as each scenario begins. Sessions
  opened by the previous scenario follow the new name rather than going on writing
  under the old one.

- c524adf: Capture screenshots and video from a scenario run.

  `pikku scenario run` gains `--screenshots` and `--video`, so a run can produce
  something a person looks at rather than only a pass or a fail.

  Screenshots are taken explicitly — `browser.screenshot('description')` — rather
  than automatically after every step. Only the scenario author knows which
  moments are worth a picture, and "after each step" captures the moment a step
  finished instead of the moment that mattered. The description becomes the
  filename, and every capture is stamped with the run and scenario that produced
  it under `.pikku/scenario-runs/<runId>/<scenario>/`. With the flag off, the same
  call returns the bytes and writes nothing, so a scenario that takes pictures
  still runs.

  Video records per browser context, which yields one video per scenario because
  contexts are already closed between them. ffmpeg re-encodes the result when it
  is on PATH — this footage is a near-static page, so it compresses hard — and the
  run warns and keeps the raw recordings when it is not.

  `ActorSession.screenshot()` previously passed its argument to Playwright as a
  file path, so a name without an extension failed with
  `unsupported mime type "null"`. It now takes a description and the SDK owns the
  filename; callers that own the path use `writeScreenshot(file)`.

- Updated dependencies [e110c55]
- Updated dependencies [e110c55]
- Updated dependencies [e110c55]
- Updated dependencies [acc8077]
- Updated dependencies [905f737]
- Updated dependencies [3cc6428]
- Updated dependencies [c524adf]
- Updated dependencies [e110c55]
  - @pikku/core@0.12.81

## 0.12.72

### Patch Changes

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

## 0.12.71

### Patch Changes

- fc84daf: `pikku scenario run` can now target a URL that only exists at run time.

  The environment named on the command line was the whole answer: its `apiUrl` and `appUrl` are literal strings in `pikku.config.json`, frozen when the config was written. A suite that wants to run against something provisioned moments earlier — a freshly deployed sandbox with a unique origin — had nowhere to put that address short of synthesising a config file per run.

  `--api-url` and `--app-url` now override the named environment's URLs for one invocation. The environment is still looked up by name and must still exist, so the flags override a target rather than inventing one, and the override is applied once where the environment is resolved: actors, raw-HTTP steps, the browser driver and a `--spawn`ed server all see the same address. A value that is not an absolute http(s) URL is rejected where it was typed, and `--spawn` with a non-local `--api-url` is refused instead of trying to bind a server to a host this machine does not own.

  Browser steps get the same reach. A driver that knows the target from its own environment — `@pikku/playwright` reading `SANDBOX_HOSTNAME`, `E2E_APP_URL` or `APP_URL` — is now allowed to supply the `appUrl` when the config names none; previously the runner refused before the driver was ever consulted. The check still fires when nothing resolved a real target: a driver reporting `appUrlSource: 'default'`, as `@pikku/playwright` now does for its `http://localhost:5001` placeholder, fails the run exactly as a missing `appUrl` always did.

- Updated dependencies [8a2c993]
- Updated dependencies [a261006]
- Updated dependencies [09973b9]
  - @pikku/core@0.12.71

## 0.12.70

### Patch Changes

- 539ee0b: Give browser scenario steps a shared way to name an element: `browser.locate(selector)`. `TestIdSelector` (test id, `prefix`, `where` data attributes, `containing` text, `within` scope) is declared in core so a step's input stays structural, and `@pikku/playwright` resolves it against the page — applying `:visible` by default, since Mantine layouts routinely mount a hidden copy of a control.
- 2f88989: Re-export `expect` from `@playwright/test`, so a scenario step asserts through a retrying web-first matcher instead of sampling a locator once and hand-rolling the wait. `@playwright/test` is already this package's peer dependency, so a consumer reaches it here rather than depending on the test runner directly.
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
