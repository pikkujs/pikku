## 0.12.14

### Patch Changes

- 1ecc75b: Enable native heartbeat on local WebSockets by default. Set heartbeat to false to opt out. Set resume to true for authenticated logins with a stable sessionId and sessionStore. Apply the migration for the existing channels table before upgrading SQL channel stores. The SDK reconnects after transport loss, retains channel state and restores subscriptions that pass authorization again.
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

## 0.12.13

### Patch Changes

- 4443455: Update dependencies to their latest versions. The packages that use better-auth now require 1.7.29 or newer. `pikku validate` reports an error for a project on an older better-auth. `pikku db` no longer wraps the database it hands the auth factory to silence Better Auth's schema check, which 1.7.29 runs on first use.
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

## 0.12.12

### Patch Changes

- 9a54796: The event hub is publish-only and owned by the runtime. `services.eventHub` publishes; `pikkuSubscribeFunc` returns the topic a client may follow; the runtime attaches sockets and streams to the hub it created. See docs/MIGRATION.md. Open SSE streams get a heartbeat, open subscriptions are re-checked by a sweeper, and `PgEventHubRelay` replaces `PgEventHubService`.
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

## 0.12.11

### Patch Changes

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

## 0.12.10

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

## 0.12.9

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

## 0.12.8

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

## 0.12.7

### Patch Changes

- 6794681: Publish the ecosystem surface as per-area sub-barrels under `@pikku/core/ecosystem/*`, and point generated code, the CLI, the inspector and the runtime adapters at them.

  348 names that only generated code, the toolchain or a runtime adapter ever imports now have a second home on `@pikku/core/ecosystem/<area>` — one sub-barrel per area, matching how core already publishes its entrypoints, so no single barrel grows without bound and a consumer only pulls in the area it uses.

  This step is additive: every name is still exported from the entrypoint it was published from before, so nothing downstream breaks. Removing them from the app-facing barrels is a later change, and needs a release carrying `./ecosystem/*` first.

- 5e4105e: fix(ws): cap the frame size every Pikku-owned WebSocketServer accepts

  `ws` defaults `maxPayload` to 100MB, and every `WebSocketServer` Pikku
  constructed omitted the option — so each one inherited that ceiling. A single
  unauthenticated upgrade could make the process buffer a 100MB frame, which no
  Pikku message needs: the channel protocol carries JSON control frames, not bulk
  payloads.

  `@pikku/ws` now exports `DEFAULT_WS_MAX_PAYLOAD` (1MB), and the servers Pikku
  owns are constructed with it — the `pikku dev` / `pikku serve` runner, the entry
  `@pikku/deploy-standalone` emits, and the `ws` template. Refusal is already
  defined by the protocol, so an oversized frame is closed with 1009 (message too
  big) rather than buffered.

  A server that genuinely needs to accept a larger frame now has to set
  `maxPayload` explicitly at its construction site. `yarn check:ws-max-payload`
  enforces that, so a new server cannot silently fall back to the 100MB default.

- Updated dependencies [7406bfe]
- Updated dependencies [6794681]
  - @pikku/core@0.12.84

## 0.12.6

### Patch Changes

- 74c3cd3: Release the `/ecosystem` import fix so the server loads against core 0.12.80

  `pikku-ws-server.ts` was moved onto `@pikku/core/ecosystem` alongside every other adapter in #1191, but that changeset listed only `@pikku/core`. `@pikku/ws` declares core as a peer dependency rather than a dependency, so changesets had no edge to follow and never bumped it — the source fix landed on `main` while npm kept serving the pre-move build.

  The result is a version pair that resolves cleanly and then dies at import: `@pikku/ws@0.12.5` reaches for `getSingletonServices` on the package root, `@pikku/core@0.12.80` has moved it, and the CLI aborts before it does any work.

  ```
  Failed to run Pikku CLI: The requested module '@pikku/core' does not
  provide an export named 'getSingletonServices'
  ```

  Nothing else needs republishing. Of the twenty packages touched by #1191, the rest either got bumped in that release or changed in ways the old root still satisfies; `@pikku/ws` was the only one holding a moved symbol.

  No source change here — this exists to give the fix already on `main` a version number.

## 0.12.5

### Patch Changes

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

## 0.12.4

### Patch Changes

- daec082: Drop Node 22 support — the minimum supported runtime is now Node 24 (LTS).

  Node 22 deadlocks `pikku dev` at `loadUserBootstrap` (tsx `register()` + `require(esm)` cycle handling on node 22.12+), and Node 20 is already below our floor. The `engines.node` requirement is raised to `>=24` across all packages, matching `.nvmrc` and the CI test matrix. Closes #751.

- Updated dependencies [7b17b14]
- Updated dependencies [daec082]
- Updated dependencies [e0fd352]
  - @pikku/core@0.12.58

## 0.12.3

### Patch Changes

- 41ce2cb: Upgrade to TypeScript 6 and raise the minimum Node.js version to 22.

  All packages now build against `typescript@^6.0.3` and declare `engines.node >= 22`. Internal tooling (`ts-json-schema-generator`, `zod-to-ts`) was bumped to TypeScript 6-compatible releases.

- Updated dependencies [41ce2cb]
  - @pikku/core@0.12.44

## 0.12.0

## 0.12.2

### Patch Changes

- e3142ad: Sanitize HTTP header names and values in duplex response to prevent CRLF injection attacks.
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

- Updated dependencies

## 0.11.0

## 0.11.1

### Patch Changes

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

# @pikku/ws

## 0.10.0

This release includes significant improvements across the framework including tree-shaking support, middleware/permission factories, enhanced CLI functionality, improved TypeScript type safety, and comprehensive test strategies.

For complete details, see https://pikku.dev/changelogs/0_10_0.md

## 0.9.3-next.0

### Patch Changes

- Updated dependencies
  - @pikku/core@0.9.12-next.0

## 0.9.2

### Patch Changes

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

## 0.6.6

### Patch Changes

- 60b2265: refactor: supporting request and response objects
- Updated dependencies [60b2265]
  - @pikku/core@0.6.22

## 0.6.5

### Patch Changes

- 1c7dfb6: fix: fixing some import issues
- Updated dependencies [1c7dfb6]
  - @pikku/core@0.6.15

## 0.6.4

### Patch Changes

- ee5c874: feat: moving towards using middleware for http and channels
- Updated dependencies [c1d8381]
- Updated dependencies [ee5c874]
  - @pikku/core@0.6.14

## 0.6.3

### Patch Changes

- 0a92fa7: refactor: pulling schema into seperate package since ajv doesnt work on cloudflare (also keeps bundle size small!)
- Updated dependencies [0a92fa7]
  - @pikku/core@0.6.7

## 0.6.2

### Patch Changes

- 09fc52c: feat: adding cloudflare and lambda websockets
  breaking change: moved subscription from channel to services and renamed to event hub
- adecb52: feat: changes required to get cloudflare functions to work
- Updated dependencies [09fc52c]
- Updated dependencies [adecb52]
  - @pikku/core@0.6.3

## 0.6.1

### Patch Changes

- adeb392: feat: more channel improvements, and adding bubble option to runners to avoid all the empty try catches
- Updated dependencies [ed45ca9]
- Updated dependencies [adeb392]
  - @pikku/core@0.6.2

## 0.6

Marking a major release to include channels and scheduled tasks

## 0.5.6

### Patch Changes

- d2f8edf: feat: adding channelId to channels for serverless compatability
- Updated dependencies [662a6cf]
- Updated dependencies [c8578ea]
- Updated dependencies [d2f8edf]
  - @pikku/core@0.5.29

## 0.5.5

### Patch Changes

- 886a2fb: refactor: moving singletons (like routes and channels) to global to avoid nodemodule overrides
- 886a2fb: fix: making core routes global to avoid state overrides
- Updated dependencies [a768bad]
- Updated dependencies [886a2fb]
- Updated dependencies [886a2fb]
  - @pikku/core@0.5.28

## 0.5.4

### Patch Changes

- ab42f18: chore: upgrading to next15 and dropping pages support
- Updated dependencies [ab42f18]
  - @pikku/core@0.5.26

## 0.5.3

### Patch Changes

- 0f96787: refactor: dropping cjs support
- 64e4a1e: refactor: seperating core into cleaner sub-packages
- c23524a: refactor: bump to versions to ensure correct package usage
- Updated dependencies [0f96787]
- Updated dependencies [64e4a1e]
- Updated dependencies [c23524a]
  - @pikku/core@0.5.25

## 0.5.2

### Patch Changes

- 8e8e816: fix: including missing packages

## 0.5.1

### Patch Changes

- bba25cc: chore: updating all packages to reflect major changes
- ee0c6ea: feat: adding ws server
- Updated dependencies [bba25cc]
- Updated dependencies [9deb482]
- Updated dependencies [ee0c6ea]
  - @pikku/core@0.5.24
