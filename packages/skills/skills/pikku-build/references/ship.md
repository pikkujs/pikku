# Shipping, and staying deploy-ready

## Contents

- Ship it — open source, no platform
- Staying deploy-ready

Read this when the changes queue is empty and the scenarios are green — it is
the last phase, and nothing in it is needed before then.

## Ship it — open source, no platform

`pikku deploy` builds and ships without any hosted service:

```sh
bunx --bun pikku deploy plan  --provider standalone
bunx --bun pikku deploy apply --provider standalone
```

`standalone` comes from the installed `@pikku/deploy-standalone` adapter: it
bundles the project into a single unit and emits either a `bundle.js` you run
with Node, or a self-contained executable compiled with `bun build --compile`.
`cloudflare` (the default) and `aws` are the other providers — read the
`pikku-deploy` skill before using it, as it ships the handler
factories the deploy codegen expects, and hand-rolling an `ExportedHandler` is
how a worker deploy fails at runtime instead of at build.

A host can supply platform services for the bundle: the deploy provider names a
module with `platformServicesModule` (for `standalone`, the host passes
`--platformServices <module>` to `deploy plan` or `ci`), and each unit's entry
runs its `createPlatformServices` before your `createSingletonServices`, and its
`serverLifecycle` around yours. When the app has
a column coercion map and that module returns a `kysely`, the build attaches the
coercion plugin to it. See `docs/services.md`.

**What serverless targets run:** HTTP and RPC, channels, MCP (known deploy bug, pikkujs/pikku#2806), agents, queues,
scheduled tasks, workflows and `wireTriggerWebhookSource`. **`wireTriggerSource`
is not supported**: no trigger worker exists there, so a source never
starts and its consumers never fire. `plan` warns when it finds one. Switch the
source to `wireTriggerWebhookSource`, or poll from a scheduled task, or deploy
the project with `standalone`. Timers (`setTimeout`, `setInterval`) never fire
in a serverless function and fail `pikku validate` as PKU731.

Always run `plan` before `apply`, and read it. It names what will be created,
updated and deleted — the deletions are the reason to look.

### `pikku ci` — the whole gate as one command

```sh
bunx --bun pikku ci                          # in place: codegen, validate, audit, test, app build
bunx --bun pikku ci -p standalone            # the same in a clean worktree, plus deploy plan
bunx --bun pikku ci -p standalone --deploy   # and apply that plan, without rebuilding
bunx --bun pikku ci -p cloudflare --providerModules cloudflare=/opt/host/deploy-cloudflare/index.js
                                             # a host's own provider, from outside the project
```

It runs bootstrap, `db migrate` (local databases only, regenerating the db types),
`all --failOnError`, `validate`, `audit --failOn high`, the
root `test` script, then the app builds, and stops at the first failed step
with a non-zero exit. It never prompts.

- With `-p` it builds the commit, not your tree: it refuses uncommitted work,
  checks the commit out into a throwaway git worktree, runs
  `bun install --frozen-lockfile`, removes the console scaffold, plans, and
  copies `.deploy/` (including `audit.json`) back. The worktree is removed even
  on failure; `--keepWorktree` keeps it to inspect.
- `--deploy` needs `-p`: there is no default target. On Cloudflare it refuses
  until you confirm the required secrets are set there (`--secretsSet`; the
  refusal names them) and that any shipped migration is applied
  (`--migrationsApplied`).
- No `test` script fails the run; `--skipTests` is the explicit opt-out.
- The audit fails on any high or critical advisory, except those already in the
  previous `.deploy/audit.json` (or `--auditBaseline <file>`).
- `--json` streams `workflow.step.*` events, so a driver can show which step
  failed.

### How many workers you get

By default a unit holds every function that builds the same set of singleton
services. One unit per function is available too, but on a large app it means a
hundred workers whose bundles are mostly the same framework code repeated, and a
build and an upload for each. `deploy.grouping` in `pikku.config.json` sets the
shape:

```json
"deploy": {
  "grouping": {
    "strategy": "single",
    "rules": [
      { "unit": "pdf", "tags": ["pdf"] }
    ]
  }
}
```

`strategy` is the fallback for a function no rule matches:

| strategy   | fallback                                                      |
| ---------- | ------------------------------------------------------------- |
| `services` | one unit per distinct set of singleton services (the default) |
| `function` | one unit each                                                 |
| `single`   | one shared unit                                               |

Rules are ordered, first match wins, and match on `tags`, an `addon` namespace
or `routes` globs. A rule always beats the strategy, so under `function` a rule
merges and under `single` or `services` it carves out.

`services` is the default because it is the middle ground: `single` is too
coarse to reason about and `function` pays a cold start and a deploy step per
function. Functions are keyed
on the singleton services their bodies destructure, minus the ones every unit
builds anyway (`config`, `logger`, `variables`, `schema`, `secrets`, and the
per-request `rpc`/`mcp`/`channel`/`userSession`). Units are named for that set —
`svc-todo-store`, `svc-event-hub-todo-store`, `svc-base` for functions needing
nothing else — and each records it as `servicesKey` in the manifest. On the
`recipes/functions` app it turns 44 units into 10.

The deploy target is part of the key, so a `server` unit is named `-server` and
can never merge with its serverless twin. That is what keeps `services` from
tripping the mixed-target refusal below: two functions can carry identical
services and still run in different places, because a function may name
`deploy: 'server'` itself without any service crossing it.

Read the shape before trusting it. The partition depends entirely on how varied
the app's service use is: an app where nearly every function reaches the same
database collapses to roughly `single` with a few carve-outs. Run `pikku deploy
plan` and look at the unit list; set `"strategy": "function"` if you want a unit
per function back.

Changing the strategy renames units, and a unit name is what a queue consumer, a
scheduled task and a `dependsOn` point at. The manifest rewrites all three, but
anything holding a unit name outside the manifest does not follow. Units dropped
from the manifest are not deleted by OSS `deploy()` either (pikkujs/pikku#543) —
a hosting platform may sweep them after each deploy, plain pikku leaves the
old workers in place.

`tags` matches the tags a function inherits from its wirings — `wireHTTP({ ...,
tags: ['pdf'] })` — as well as any on the function itself, which is where almost
every project writes them.

Two things that bite:

- **Grouping cannot change a deploy target.** Put a `serverlessIncompatible`
  function in a group with serverless ones and the build fails naming both
  sides. Give it its own rule — that refusal is the design, not a bug. To find
  the culprit, read `deployment-manifest.json`: a unit carries `targetForcedBy`
  naming the services that crossed it to `server`, and `groupedBy` naming the
  rule that made it, so you can see which rule to carve the function out of.
- **Grouping widens secret scope.** Every function in a unit reads every secret
  that unit is granted, so treat a merge as a security decision too.

Group by something that means something — a domain, a secret scope, a deploy
cadence. There is deliberately no automatic packing by bundle size.

The frontends build independently (`bun run build` at the root builds every
workspace). Serve each behind its own hostname, and put the API behind `/api` on
**all of them**, mirroring the Vite proxy from the multi-app reference: `/api/auth/*` keeps its
prefix, everything else under `/api/*` reaches the pikku server unprefixed. Get
this wrong and sign-in fails on one app only, which is a miserable thing to debug.

To serve one frontend from the pikku server's own origin instead — one binary,
one hostname, first-party cookies — give its `frontends` entry `"serve": true`
(`urlPrefix` defaults to `/`, `spaFallback` to true). `pikku serve`, `pikku dev`
and a standalone deploy then mount its built `dist`. `pikku app build` makes it, so
build the frontend first. Only one entry may set `serve`.

A `kind: "ssr"` frontend with `"serve": true` deploys through `standalone` only
(`pikku serve` refuses it). The binary renders it in process: `dist/client/` is
embedded, and every request no asset or wired route claims goes to the
`fetch(request)` of the default export of `dist/server/server.js`, which is what
TanStack Start builds. `/api` stays the backend's: `/api/*` reaches a route wired
under `/api` as written, and any other one without the prefix. A proxy in front
of the binary must forward `/api` untouched. Because every backend route also
answers under `/api`, a proxy rule matching raw paths has to cover both forms. A
method no route is wired for on a backend path is rendered by the frontend. The
`serve.urlPrefix` of an ssr frontend must be `/`. Set `frontendIdleTimeout` in
`createConfig` to control how many seconds a render can stay quiet. It defaults
to `idleTimeout` when configured, otherwise to 120 seconds.

Do not build the SSR origin from the `Host` header, which the client chooses. The
generated `rpc.gen.ts` derives it from the request, so pin `Host` in a proxy
before exposing the binary to untrusted clients.

To ship an app as a desktop or Android app, read the native-app reference (see SKILL.md).

Before shipping, run the full gate:

```sh
bunx --bun pikku all --tsc-summary --fail-on-warn
bunx --bun pikku validate
bunx --bun pikku knowledge validate
bunx --bun pikku scenario run local --spawn --coverage
bunx --bun pikku scenario run local --spawn --run browser
bun run build                     # every frontend workspace, type-checked
```

`validate` also holds binary files to Git LFS (images, video, audio, 3D and
print files, documents, fonts, archives, compiled code, databases and model
weights; text such as SVG stays in git). It judges the files git holds. An
unfetched LFS pointer warns, and is an error with `--strict` (`git lfs pull`,
and in CI check out with `lfs: true`). A binary outside LFS, one committed as
plain content, or a repository without `git lfs install` is a warning; missing
`.gitattributes` rules for types the project does not hold yet are `info`.
Nothing rewrites history. `validate.rules` in `pikku.config.json` changes any
`git-lfs-*` severity, and `-filter` on a path in `.gitattributes` keeps that
file in git on purpose.

Keep `--coverage` on the release run even though you have been reading it per
changeset (§7a). Each of those readings only covered the functions that
changeset added; this is the first time the whole surface is measured at once,
and it is where a function orphaned by a later refactor shows up.

**The last two lines are not optional, and one of them is easy to talk yourself
out of.** The server-side pass proves the functions; it renders nothing. The
pages are client-rendered, so a component that throws still returns HTTP 200
with an empty shell — the same trap §6 warns about, and the release gate is
exactly where it gets shipped past. Run the browser pass, and run it **for every
environment in `pikku.config.json`**, not just the first:

```sh
bunx --bun pikku scenario run local --spawn --run browser
```

`bun run build` is what type-checks each frontend (each app's `tsc` script runs
`--noEmit`). `pikku all --tsc-summary` covers the functions package; it does not
reach into the apps, so a broken screen passes every pikku command and fails on
the deploy.

`pikku all --security --fail-on-error` additionally runs the data-classification
lint over function return types, catching a `Pii`/`Secret` field that leaks
through an exposed function. Expensive, so run it before a release rather than on
every save — but run it.

## Staying deploy-ready

Everything above is open source. This is the contract that keeps
the project a one-command import for a hosting platform later, instead of a migration.

- **`frontends` in `pikku.config.json` describes reality.** Every app has an
  entry with the right `cwd`, `kind` and `dev` (`command`, `port`); exactly one
  is `primary`; `serves` and `virtualUsers` name real virtual users declared in
  `defineVirtualUsers`.
- **`cloud.projectId` in `pikku.config.json` is optional.** Leave it out unless you
  have the real id; the CLI writes it once the project is linked. Do not invent a value.
- **One `defineVirtualUsers` call**, every virtual user reachable through exactly one
  frontend. A hosting platform may materialise these as its users; a virtual user nobody
  serves imports as a person with no way in.
- **`knowledge/` passes `validate`, and `pikku knowledge gaps` lists nothing.** This is
  the part a hosting platform reads and continues from.
- **Every plan under `knowledge/plans/` passes `pikku knowledge plan progress`.**
  A merged changeset is a claim; the plan reconciled against the generated meta
  is the check. Anything the first pass still owes is either built now or deferred with
  its reason on the record; anything the check calls a problem — something that
  exists and does not do what was planned — is fixed, whatever pass it came from,
  because deferring it defers a hole rather than the work.
- **Every changeset has a passing scenario**, including its refusals.
- **Permissions live in the `permissions` field**, not in function bodies and not
  in the frontends. A check hidden in a component does not survive a new client.
- **Nothing hardcodes a host, a port, or a `process.env` read inside a
  function.** Secrets go through `defineSecret` and the injected `secrets`
  service. This is the single most common reason a working local project fails
  its first deploy — on any platform.
- **Generated files stay generated.** No hand edits to `.pikku/`, `*.gen.*`, or
  the SDK.
- **`pikku validate` is clean**, and `pikku all` has no critical diagnostics.

What you deliberately do NOT do: link a project to a hosting platform. None of it is needed to build, test, critique, or deploy — it
is needed the day the user wants one to host and build it, and on that day, if
this section holds, that day is one command long.
