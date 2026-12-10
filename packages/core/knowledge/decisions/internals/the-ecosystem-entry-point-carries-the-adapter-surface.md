---
type: decision
title: One door per name — the ecosystem tier and the package root are both gone
description: the adapter surface was split onto @pikku/core/ecosystem to keep a stability promise at the root; publishing every module twice cost more than the promise was worth, so both the facades and the root barrel were deleted
tags: core, api
---

# One door per name

**Reversed.** The section below records why `@pikku/core/ecosystem` existed; it
is kept because the stability argument that produced it is still true and still
constrains what the subpaths may promise. What changed is the mechanism.

## What holds now

Every name lives on the subpath that owns the module it comes from, and every
import carries that subpath: `@pikku/core/http`, `@pikku/core/services`,
`@pikku/core/errors`, `@pikku/core/types`. There is no second specifier for the
same module and no package root — `.` resolves to a bootstrap shim, not an entry
point.

The facades did not survive contact with their own premise. `ecosystem/http`
re-exported `./http`, so a name was reachable through either door; every
addition had to be made twice, they drifted (25 names had accumulated in the
facade tier with no raw home, and about 26 more sat under a different area than
the module they came from), and a consumer's import told you nothing about what
it used. The package root was the same failure at a larger scale: 206 names in
one barrel that no bundler could take apart.

The stability distinction the split was built to express is now carried by
`public-surface.json` and `api-report.md`, which pin what each entry point
exports. Moving a symbol across an area boundary is still a visible diff; it
just no longer requires a parallel tree of re-export files to be visible.

No module survives at an old specifier: the package publishes no root entry. The
bootstrap shim that stood there went once the published CLI that builds
`packages/cli` stopped emitting a bare `@pikku/core`.

**What this rules out:** re-introducing any specifier that re-exports another
subpath's names. A curated facade over a module that is already published is the
thing that was tried; adding a name to two places is how it decays.

## Why the split existed (superseded)

`@pikku/core` has two kinds of consumer. An **application** writes functions and
wires them: `pikkuFunc`, `wireHTTP`, `PikkuWire`, the error catalogue. A
**runtime adapter** — the express, fastify, uWS, Next, Cloudflare and Lambda
packages, plus tests — reaches past that to drive the runner itself.

Those two surfaces have measurably different stability. Over the nine months
since `PikkuWire` was introduced, its app-facing shape took 22 additions and
**zero removals** — every original field is still there. Over the same period
`runPikkuFunc` was reshaped: `allServices`/`getAllServices` became
`singletonServices`/`createWireServices`, the positional arguments became a
`wireType`/`wireId` pair plus an options object, and `session` became `auth`.

Both were exported from the package root. A compatibility promise made there
would therefore have been a promise about the weaker of the two.

So the adapter surface moved to `@pikku/core/ecosystem`: `runPikkuFunc`, the
singleton-service accessors, and the registration calls the code generator emits
— `addFunction`, `addGlobalMiddleware`, `addMiddleware` — alongside `pikkuState`
and `httpRouter`, which were already separated for the same reason. The wire
runners (`runQueueJob`, `runScheduledTask`, `runCLICommand`, `runMCP*`) left the
root too, but for a different reason: they already lived on their wire subpaths,
which is where every runtime package imports them from, so the root copies were
redundant. 108 runtime exports became 95.

**The name took two attempts.** Not `/internal`: the generated bootstrap
imports from here, so the specifier appears in the user's own `.pikku`
directory, and telling someone they are touching internals when the code
generator put it there is both wrong and self-defeating — it could never be
broken anyway. Not `/runtime` either: that reads as runtime-versus-compile-time,
i.e. _the real API_, which is the opposite of the intended signal, and
`packages/runtimes/*` already claims the word while `packages/cli` is the
largest consumer here at 22 files.

`/ecosystem` said the true thing: you are building a package in the Pikku
ecosystem — a runtime, a service, an addon, the CLI.
