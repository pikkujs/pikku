# @pikku/react

## 0.12.24

### Patch Changes

- f3e1500: Refresh third-party dependencies across the workspace. The Vite plugins now accept Vite 8, the browser service accepts Puppeteer Core 26.2.0, and React Email accepts Paraglide 3, Magic String 1 and Oxc Parser 0.163 alongside the existing peer versions.

## 0.12.23

### Patch Changes

- ff9c2cf: Drop the CommonJS build. These packages now ship ESM only: `exports` has no `require` condition and `main` points at `dist/esm/index.js`. Breaking change: see docs/MIGRATION.md.
- Updated dependencies [ff9c2cf]
  - @pikku/fetch@0.12.16

## 0.12.22

### Patch Changes

- 6e9e86f: Server-sent events with `\r\n` or `\r` line endings now parse, including a `\r\n` split across two chunks. `postStream` sends its headers through `Headers`, so any form of header init works, and it stops yielding once the abort signal fires.
- Updated dependencies [6e9e86f]
- Updated dependencies [be90d6c]
  - @pikku/fetch@0.12.15

## 0.12.21

### Patch Changes

- 0e75982: Document how analytics and feature flags are wired, for `pikku doc`, and stop pointing at a `pikku flags prune` command that does not exist.

## 0.12.20

### Patch Changes

- a679e5d: `pikku verify` is merged into `pikku validate`, which now runs the type-check and correctness checks, skips codegen unless `--codegen` is passed, and exits non-zero on any error. The `pikku verify` command is gone; `runVerify`, `VerifyService` and the recorded results stay. See MIGRATION.md.

## 0.12.19

### Patch Changes

- d7b030d: Fix the generated client's `agent.stream`, which parsed the event stream as JSON and resolved `undefined` once the run ended. It is now an async iterable of the run's AG-UI events, read by `CorePikkuFetch.agentStream`, and a `RUN_ERROR` throws a `PikkuAgentStreamError` instead of vanishing. `subscribeToSSE` shares the same frame reader (`readServerEvents`). `agent.run` and `agent.approve` are typed per agent and resolve to `status: 'suspended'` with `pendingApprovals` when a tool needs approval. `usePikkuAgent` passes all three through, typed; the generated React Query file registers the app's agents, so an unknown agent name is a type error. Breaking: `usePikkuAgent` no longer takes an `RPC` type argument — see docs/MIGRATION.md.
- 2bdcc77: Document what a screen needs from `usePikkuAgent`: how to read `stream` as it arrives, what `run` and `approve` answer, how `threadId` keeps a conversation going, and how to load earlier messages with `getAgentThreadMessages`.
- Updated dependencies [d7b030d]
  - @pikku/fetch@0.12.14

## 0.12.18

### Patch Changes

- b86450a: Adds `createAppI18n`, which turns Paraglide's compiled messages and runtime plus the app's `active.json` into the locale store, `useLocale`, `setActiveLocale`, `localeDir` and branded `m` an app used to assemble by hand. The app opens in the default locale `active.json` names, falling back to the base locale; `I18N_DEBUG` still masks every message. `brandMessages` is exported for apps that build their own.

## 0.12.17

### Patch Changes

- 19895c4: Every publishable package now ships only what it needs,, as `@pikku/core` does:

  - A `files` allow-list: `dist` (and `@pikku/aws-services`' `scripts`), plus the `README.md`, `LICENSE` and `package.json` npm always includes. Tarballs no longer carry `knowledge/`, `run-tests.sh`, test fixtures, stray `src/` files, the CHANGELOG or `tsconfig.tsbuildinfo`.
  - `build` deletes `dist/` and `tsconfig.tsbuildinfo` first (`bun run clean`), so a local publish can no longer ship modules whose sources were deleted.
  - `./package.json` is exported, so `import pkg from '@pikku/<name>/package.json'` resolves under an `exports` map.

- 6a254e4: `createLocaleStore` now reads `I18N_DEBUG` through `globalThis.process`, so the source compiles without Node type definitions. Packages that type-check `@pikku/react` from source, such as `@pikku/workflow-graph`, used to fail with TS2591. Runtime behaviour is unchanged.
- Updated dependencies [19895c4]
  - @pikku/fetch@0.12.13

## 0.12.16

### Patch Changes

- 8606fd7: Removes the dev "Sign in as …" switcher. `@pikku/react` no longer exports `useDevVirtualUsers`, `signInAsVirtualUser` or their option and result types, and `pikku cloud validate` no longer reports `app-missing-virtual-user-quick-login-<app>` for a login screen without one-click virtual user sign-in. A client app that wants one-click sign-in posts a virtual user id to `/auth/sign-in/switch-virtual-user` itself. The starter template drops the `devSwitcher` flag and the field-service example drops its switcher.
- 33b102d: Virtual users now have one name everywhere. The id column of `virtual_user_run` and `virtual_user_schedule` is `virtual_user_id` (a migration renames it in place), the CLI group is `pikku virtual-user …`, and the declarations and imports live under `@pikku/core/virtual-user`. The previous names are removed with no aliases.

  The default virtual user email domain is now `virtualuser.invalid`: apps that rely on the default domain get new accounts at the next provisioning (`pikku virtual-user sync`, deploy, or `pikku dev` start), and the old rows stay unused.

  The sign-in surface carries the same name. The route is `/sign-in/virtual-user`, the environment variables are `PIKKU_ALLOW_VIRTUAL_USER_SIGN_IN` and the `PIKKU_DEV_VIRTUAL_USER_SIGN_IN` / `VITE_*` equivalents, the Better Auth plugin is `pikkuVirtualUser`, the scenario step option and wire member are `virtualUser` and `virtualUsers`, and the Better Auth user flag column is `virtual_user`. Rename the environment variables wherever you set them, and add a migration that renames the flag column on the `user` table. Nothing is aliased.

  The conversation runner is now `@pikku/core/virtual-user/conversation`, replacing the old `-flow` subpath. Update the import; the old subpath is gone.

## 0.12.15

### Patch Changes

- e71857d: `@pikku/mantine` and the `pikku-mantine` skill are removed. Theming guidance, the accessibility, i18n and RTL rules, and the blueprint rebuild values now describe Tailwind and shadcn, `pikku validate` checks the `packages/theme` contract instead of the Mantine theme package, and `create-pikku` defaults to the starter template's `app` frontend. `@pikku/react-layout-panel` is removed; its shell and dock live in the pikkujs/shadcn-registry repo as a shadcn item.

## 0.12.14

### Patch Changes

- d036518: Add `@pikku/react/i18n-jsx`, a JSX import source whose DOM and SVG elements only accept `I18nString` text (children and title, placeholder, alt, label, aria-label and the other aria text attributes). `pikku verify` runs `tsc -p tsconfig.i18n.json` for every directory under `apps/` and `packages/` (to three levels, library packages and `packages/addons/*` included) that has one, three at a time, and reports each error once as an `i18n-gate` finding. With the gate on, `jsx-literal-text` and `jsx-literal-prop` skip lowercase DOM elements and keep reporting fragments, components and helper calls; both lints now cover `packages/addons/*` and any directory with a `package.json` or `tsconfig*.json` to three levels. Removes the `as-i18n-misuse` check.

  Add `sep` to `@pikku/react`: `sep(' · ')` brands a literal made only of whitespace, punctuation and symbols as `I18nString`, so neutral separators between translated pieces pass the gate without a message key. Letters, digits, the empty string, `string` variables and templates with substitutions are type errors. `pikku verify` reports the same misuse as `sep-argument` (error), counting only `sep` imported from `@pikku/react`.

  Add the `string-literal-copy` check to `pikku verify`: English (two or more words) written as a string or template literal in `.ts`/`.tsx` outside JSX, where copy lives (property values, array elements, returns, defaults, branches, call arguments, initialisers). A warning, an error under strict; honours `i18n.ignore`.

  Add `pikku verify --strict` (also `runVerify({ strict: true })`): `i18n-stub` and `string-literal-copy` become errors.

## 0.12.13

### Patch Changes

- 698c7af: The "Sign in as …" switcher no longer puts a credential in the frontend bundle. It lists personas from `GET /auth/sign-in/personas` and signs in by persona id through `POST /auth/sign-in/persona`; `pikkuActor({ personaSignIn })` serves both, so the app writes no listing function.

  **Breaking (`@pikku/react`, `@pikku/mantine`):** `useDevActors` and `<DevActorSwitcher>` now take `{ apiUrl, app?, onSignedIn }`. The `actors` and `secrets` props are gone, and so are `parseDevActors`, `parseDevActorSecrets`, `signInAsActor` and `DevActorSecrets`. Actors are keyed by `id`, so `signInAs` takes an id and `pendingEmail` is now `pendingId`. `signInAsPersona({ apiUrl, id })` replaces `signInAsActor`, and `listDevActors({ apiUrl, app })` fetches the list, for callers outside React.

  `@pikku/better-auth`: `personaSignIn` now also serves `GET /sign-in/personas?app=`, listing exactly the personas `/sign-in/persona` accepts (narrowed to `app` when it declares its own), or none when the gate is shut. `allowed` is now optional: pass `personaSignIn: { personas, featureFlags }` and both endpoints are open under `pikku dev`, and on a deployed stage only with `allowSignIn` opted in and the `devSwitcher` flag on. `devSwitcherOn(featureFlags, optIn)` exports that same check.

  `pikku dev` no longer mints `VITE_DEV_ACTOR_SECRETS`. The `app-missing-actor-quick-login-*` hint from `pikku fabric validate` now describes the persona-endpoint setup, and the check also accepts `signInAsPersona(` and `/auth/sign-in/persona`.

## 0.12.12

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

## 0.12.11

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
  - @pikku/fetch@0.12.11

## 0.12.10

### Patch Changes

- 1ecf8a1: `usePhotoCapture` — take or choose a photo with no markup to write. `open({ camera: true })` creates the file input, opens the rear camera on a phone (and an ordinary file dialog on the laptop you develop on), and throws the input away again; what comes back is already downscaled and base64-encoded, because a phone frame is several megabytes and every byte of it is paid for on the upload, in the row it is stored in, and again in a vision model's context. Two traps that cost accuracy are handled on the way: EXIF orientation is applied during decode, so a portrait photo does not reach the model on its side, and an iPhone HEIC that `createImageBitmap` refuses falls back to decoding through an `<img>`. `prepareImage(file, options)` does the same work for a file you already have, from a drop target or a paste.

## 0.12.9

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

## 0.12.8

### Patch Changes

- 239332b: Move first-party product analytics out of application code and into the framework.

  `createAnalytics<Event>({ endpoint })` in `@pikku/react` is the buffered beacon client: it is typed against the app's own event union, flushes on an interval, on size and on `pagehide`/`visibilitychange` (via `sendBeacon`, so the abandon-point events survive unload), never surfaces a failure to the user and never retries. It also carries the delegated `data-analytics-click` listener, registered in the capture phase so a component calling `stopPropagation()` cannot silence instrumentation, and merging `data-analytics-meta` from ancestors with nearest-wins. Put the client on the Pikku instance and `usePikkuAnalytics<Event>()` reaches it from the provider, alongside `usePikkuFetch` and `usePikkuRPC`.

  `requireOrigin()` in `@pikku/core/middleware` is a server-side origin lock for any unauthed route, and is re-exported from the generated `#pikku/middleware` leaf alongside `cors`. Unlike `cors()` — which only sets response headers a non-browser client ignores — it rejects with a 403 before the function body. Comparison is exact on the parsed origin, so `https://evil-myapp.com` cannot suffix-match `myapp.com`, and a missing `Origin` is rejected because a real browser always sets one on a cross-origin-capable POST. Allowed origins default to the request's own host and can be extended with a list or a resolver over services. `isAllowedOrigin` and `toOrigin` are exported for direct unit testing.

  Together these let an app keep only its event registry and its wiring, instead of a few hundred lines of copied transport.

## 0.12.7

### Patch Changes

- 8acb43f: feat(react): `createLocaleStore` — the locale store every frontend was hand-writing

  Measured across five apps, 35 of ~52 non-comment lines of `src/i18n/config.ts`
  were identical, and two of the five were byte-identical. What was duplicated is
  not app config but a store: the active locale, a listener set, the
  `useSyncExternalStore` hook, the RTL check, a persisting setter and a
  non-persisting one, and the `overwriteGetLocale` bridge that points Paraglide's
  `getLocale()` at all of it.

  The bridge is why this mattered. It is one line and the least obvious one, and
  an app that copied the store but dropped it renders one locale while believing
  in another — which is exactly what happened. Copy-paste loses the interesting
  line first.

  What stays in each app is what actually differs: its locale list, its storage
  key, and its `detectInitialLocale` policy. `overwriteGetLocale` is injected
  rather than imported, so the package takes no dependency on one app's compiled
  Paraglide output.

## 0.12.6

### Patch Changes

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

## 0.12.5

### Patch Changes

- 41ce2cb: Upgrade to TypeScript 6 and raise the minimum Node.js version to 22.

  All packages now build against `typescript@^6.0.3` and declare `engines.node >= 22`. Internal tooling (`ts-json-schema-generator`, `zod-to-ts`) was bumped to TypeScript 6-compatible releases.

- Updated dependencies [41ce2cb]
  - @pikku/fetch@0.12.6

## 0.12.4

### Patch Changes

- 68c69b5: **Breaking:** removed the react-i18next shim. The `@pikku/react/i18n` subpath export (`useI18n()`, `I18nProvider`) and the `i18next`/`react-i18next` peer dependencies are gone. `@pikku/react` now contributes only the i18n _brand_ (`I18nString`, `I18nNode`, `asI18n`) from the package root; apps own their reactive locale store via a Paraglide JS scaffold (`m()` / `useLocale()`). Migrate `const { t } = useI18n()` call sites to Paraglide's `m`. The brand is structurally Paraglide's `LocalizedString`, so `m()` satisfies the `@pikku/mantine` gate natively.
- 15bf10a: `I18nString` is now branded with the string literal `'LocalizedString'` (`string & { readonly __brand: 'LocalizedString' }`) instead of an internal `unique symbol`. This makes it **structurally identical to Paraglide JS's `LocalizedString`**, so a Paraglide `m()` message satisfies the brand — and the `@pikku/mantine` i18n gate — natively, with no wrapper and with full per-message tree-shaking. Backward compatible: `asI18n()` / `t()` still produce `I18nString`, and bare `string` is still rejected by the gate (it has no `__brand`). A new type-level test in `@pikku/mantine` pins the brand literal so a future Paraglide rename fails loudly.

## 0.12.3

### Patch Changes

- 485f876: feat(react,mantine): i18n brand types + zero-runtime Mantine overrides

  `@pikku/react` now exports the i18n brand types `I18nString` / `I18nNode` and the
  `asI18n()` escape hatch from its main entry (pure, no react-i18next dependency).
  The `useI18n` hook and `I18nProvider` move to the new `@pikku/react/i18n` subpath,
  which declares `i18next` / `react-i18next` as optional peers — consumers that only
  need the brand never pull them in.

  New package `@pikku/mantine` (`@pikku/mantine/core`) is a drop-in for
  `@mantine/core` (peer `^8 || ^9` — type contract verified against both 8.3.x and
  9.3.x) that adds zero runtime: it re-exports the real Mantine
  component values and only re-casts their types so every string-bearing prop
  (`children`, `label`, `placeholder`, `title`, `aria-label`, …) requires the branded
  `I18nString` / `I18nNode` instead of a bare `string`. Polymorphism (`component=`)
  and compound statics (`Menu.Item`, `Tabs.List`, `Menu.Divider`, …) are preserved.

- Updated dependencies [409ec80]
  - @pikku/fetch@0.12.3

## 0.12.2

### Patch Changes

- 9060165: New realtime events system: `pikku realtime` generates a typed `PikkuRealtime` client that pairs with `PikkuRPC`. A `/events` channel can be scaffolded to fan out server events to subscribers over SSE. `pikku dev` wires `LocalEventHubService` automatically so realtime works out of the box locally. The React provider exposes `PikkuRealtime` alongside `PikkuRPC`.
- Updated dependencies [9060165]
- Updated dependencies [9060165]
  - @pikku/fetch@0.12.2

## 0.12.1

### Patch Changes

- Fix `@pikku/fetch` dependency to use npm version range instead of workspace protocol.

## 0.12.0

### Minor Changes

- React bindings for Pikku: `PikkuProvider`, `usePikkuFetch`, `usePikkuRPC`, and `createPikku` helper.
