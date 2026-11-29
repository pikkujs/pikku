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
`--platformServices <module>` on `deploy plan`, `deploy apply` and `ci` (which
hands it to its plan stage). It is a flag, not an environment variable: it shows
in `--help`, matches the dev/serve option, and does not leak into every child
process. `deploy plan` resolves each module to a file from the project first,
then from the CLI's own install, so a package the CLI depends on
(`@pikku/queue-nats/platform-services`) works without the project listing it,
while a hoisted install still bundles the project's one `@pikku/core`.

The build refuses the flag when the provider does not return every module the
host named (`writeUnitPlatformServices`, the one place that knows both). Building
without it would look like success and run on the wrong services.

## Several modules, in order

The flag repeats. `composePlatformServices` in `@pikku/core/lifecycle` is the
one merge: modules run in the order given, each over what the ones before it
returned, and a later module's key replaces an earlier one's with a warning
naming both, the same rule as an app's own service over a host's. The CLI's
`--platform-services` and the generated `platform-services.gen.ts` both call it.

## A host module's server lifecycle

A module may export `serverLifecycle` (`pikkuServerLifecycle`). The generated
file exports the modules' lifecycles composed in order
(`composeServerLifecycles`), and the standalone entry composes that with the
app's: host hooks start first and stop last. This is where a host starts work
that needs the singletons, such as queue workers: `createPlatformServices` runs
before `pikkuState(... 'singletonServices')` is set, and a durable queue would
deliver a waiting job into a runtime that has none.

Stop order is a trap here: host services come first in `singletonServices`, so
`stopSingletonServices` stops them last, after the app's own services. A host
service that must finish work while the app's are still up (draining queue
jobs) does it in `beforeStop`, which runs before any singleton stops.
`verifiers/deploy-standalone-nats/test-host.ts` fails without that drain.

`pikku dev` and `pikku serve` do not run a host module's lifecycle yet: they
take one module and run only its `createPlatformServices`.

## What it rules out

Service construction emitted as strings by an adapter,
an addon-level version of this module (addon code never receives the host's
`env`), and a `pikku.config.json` key naming the module, since the host that
starts or deploys the app chooses it, not the project. An app may
replace a supplied service in `createSingletonServices`, with the existing
warning; there is no way to lock one.
