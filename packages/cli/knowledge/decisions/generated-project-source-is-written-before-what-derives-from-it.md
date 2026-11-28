---
type: decision
title: Generated project source is written before what derives from it
description: pikku all writes the mesh RPC, webhook, webhook source, remote job, workflow route and CLI channel files before services, middleware, the typed maps and the bootstrap
tags: cli, codegen
---

# Generated project source is written before what derives from it

Some of `pikku all`'s output is project source that declares functions and
wirings: mesh RPC, webhook workers, webhook sources, remote jobs, workflow
routes and the CLI channel. `all.workflow.ts` writes these after the first full
inspection and re-inspects before generating services, middleware, the typed
maps and the bootstrap. The re-inspection costs nothing when no file changed.

Written any later, a clean checkout's first run leaves those functions out of
whatever was already generated, and only a second run adds them. With a main
package this also splits the types: the root pass finds the files the main
package's pass created, so the root maps carry functions the main package's
maps lack, and a project that mixes the two fails its type check.

`verifiers/package-markers/first-run.mjs` runs `pikku all` twice from a clean
tree and refuses any difference.

A new generator that writes declarations into project source belongs in this
block, or among the missing-scaffold generators above it.

The auth scaffold is still written after some of what derives from it; the
workflow regenerates secrets, credentials, variables and middleware afterwards.

**What this rules out:** writing a wiring late and regenerating the affected
outputs one by one, and running `pikku all` twice.
