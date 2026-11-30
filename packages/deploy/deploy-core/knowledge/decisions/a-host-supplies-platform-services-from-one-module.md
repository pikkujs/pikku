---
type: decision
title: A host supplies platform services from real modules
description: A deploy provider, the host's --platformServices on a standalone build, or --platform-services locally names real modules whose createPlatformServices runs last and may replace any service, and whose serverLifecycle runs around the app's
tags: [deploy, dev, services]
---

# A host supplies platform services from real modules

A host swaps a vendor by returning its own service from
`createPlatformServices(env, services, { requiredServices })`. The module is
named by `ProviderAdapter.platformServicesModule(ctx)` on deploy and by
`--platform-services` under `pikku dev` and `pikku serve`. On deploy the
generated platform-services file imports it, so every entry gets it the same
way; the two local commands load it themselves.

It is ordinary code: order and dependencies are written in the module, and
`requiredServices` says what to construct. A deploy unit whose provider names no
module gets no platform-services file, and a stale one is removed.

When the app has a column coercion map and the module returns a `kysely`, the
generated file attaches the coercion plugin to it, so every deploy target
returns the same Date, boolean and parsed JSON values `pikku dev` does. That is
the build's job, not each host's.

## A standalone build takes the host's modules

`standalone` names no module of its own, so the host passes them:
`--platformServices <module>` on `deploy plan`, `deploy apply` and `ci -p` (which
hands it to its plan stage). It is a flag, not an environment variable: it shows
in `--help`, matches the dev/serve option, and does not leak into every child
process.

Resolution (`resolveBuildPlatformServices` in the CLI):

- A package is resolved from the project first, so the bundle uses the project's
  one `@pikku/core`, then from the CLI's own install, so
  `@pikku/queue-nats/platform-services` works without the project listing it. A
  compiled `pikku` binary resolves its own packages inside its embedded
  filesystem, which a bundler cannot read, so it has no fallback and says so.
- A module named twice, by the same path or by its package and its file, is
  refused: it would run, and connect, twice.
- A module whose imports reach a different `@pikku/core` than the project's is
  refused (state survives on `globalThis`, `instanceof` does not), and so is a
  project core without `./internal/platform-services`, which the generated
  entry imports.
- Each module is loaded once at build, so one with neither export fails the
  build rather than the deployed process.
- `ci` moves a path inside the project into the worktree (`moved()`): the build
  must take the file from the commit under test, and the lifecycle exclusion
  below compares the path the inspector saw in the worktree.

Which backends get them: each backend whose provider takes them
(`platformServicesPerBackend`). A provider takes them when
`platformServicesModule()` without a unit context returns every one; a provider
that does not, or that throws without a context, builds without them, with a
warning. When no backend of the run takes them the run is refused before
anything builds or deploys, and `runBuildPipeline` and each unit check again.
Refusing a whole mixed-provider project would leave it no way to use the flag;
building a refusing backend silently without them would look like success.

## Several modules, in order

The flag repeats. `composePlatformServices` in
`@pikku/core/internal/platform-services` is the one merge: modules run in the
order given, each over what the ones before it returned, and a later module's
key replaces an earlier one's with a warning naming both, the same rule as an
app's own service over a host's. `pikku dev`, `pikku serve` and the generated
`platform-services.gen.ts` all call it.

It and `composeServerLifecycles` are internal, not public API: a host module's
author writes `createPlatformServices` with `pikkuPlatformServices` and
`serverLifecycle` with `pikkuServerLifecycle`, and only the runtime composes
them. `PlatformServicesModule`, the shape of such a module's exports, is the one
public type.

## A host module's server lifecycle

A module may export `serverLifecycle` (`pikkuServerLifecycle`). The standalone
entry, the generic server entry, `pikku dev` and `pikku serve` compose it with
the app's: host hooks start first and stop last.

- Work that takes jobs or requests starts in the host's `afterStart`, not
  `beforeStart`: `createPlatformServices` runs before the singletons are set, and
  the app's `beforeStart` (a seed, a schema probe) must finish before the first
  job, which a durable queue may already be holding.
- A start hook that rejects stops what already started, in reverse, before the
  error is rethrown: a host's workers are drained rather than cut off when the
  app fails to start.
- A stop hook that rejects does not skip the rest. The first error is rethrown
  for the caller to log, later ones are logged where they happen, so each is
  logged once.
- Each unit has one list of host modules (`unitHostModules`): every module the
  provider names for it, whether by itself or because the host passed it.
  `prepareUnitPlatformServices` uses that one list both to write the generated
  file and to leave those files out of the app's lifecycle discovery
  (`appLifecycleFactory`), so a module the provider names by itself is never
  also taken for the app's lifecycle and run twice, and the app's own export is
  still found beside it. A provider may name a module by a path relative to the
  unit directory, as the generated import uses it; the exclusion resolves it
  against that same directory (`hostModuleFile`), never the process's working
  directory, so the import and the exclusion name one file. `pikku dev` and `pikku serve` leave out the modules
  they were given. An unrequested file in the source that exports a
  `pikkuServerLifecycle` still makes the app's ambiguous; the
  `deploy-standalone-nats` verifier keeps its `hosts/` under `ignoreFiles` for
  that reason.
- A composed lifecycle passed to `composeServerLifecycles` again is flattened
  into its parts. `pikku dev` and `pikku serve` compose the hosts, then compose
  that with the app; without flattening, a failed start rolled the hosts back
  twice and out of the flat reverse order.
- `pikku dev` and `pikku serve` run each shutdown step on its own
  (`runShutdownPhases`): a failed `beforeStop` is logged and the singleton
  services, the server and `afterStop` still stop. Before this the first failure
  skipped the rest, for the app's own `beforeStop` too. The built standalone
  entry already did this in `PikkuBunServer.enableExitOnSignals`.
- `pikku dev` and `pikku serve` stop on SIGINT and SIGTERM through
  `onShutdownSignals`, which ignores a second signal while stopping. `serve`
  used to listen for SIGINT only, so a supervisor's SIGTERM killed it without
  running the host's drain; one listener per signal would also let a SIGINT
  then a SIGTERM run the stop hooks twice.

Stop order is a trap here: host services come first in `singletonServices`, so
`stopSingletonServices` stops them last, after the app's own services. A host
service that must finish work while the app's are still up (queue jobs and
recurring fires in flight) drains in `beforeStop`, which runs before any
singleton stops. `verifiers/deploy-standalone-nats/test-host.ts` fails without
that drain.

## What it rules out

Service construction emitted as strings by an adapter,
an addon-level version of this module (addon code never receives the host's
`env`), and a `pikku.config.json` key naming the module, since the host that
starts or deploys the app chooses it, not the project. An app may
replace a supplied service in `createSingletonServices`, with the existing
warning; there is no way to lock one.
