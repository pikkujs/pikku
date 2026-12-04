---
type: decision
title: A standalone binary renders an ssr frontend in process
description: One process serves the backend and passes everything unclaimed to the frontend's fetch(request); no second server is run
tags: [frontend, tanstack, ssr, standalone, bun]
---

# A standalone binary renders an ssr frontend in process

A `kind: "ssr"` frontend that sets `serve` is compiled into the binary. The
contract is deliberately only the web one: `dist/client/` holds the static
assets, and the default export of `dist/server/server.js` has
`fetch(request): Response | Promise<Response>`. TanStack Start builds exactly
this, so pikku owns no adapter, middleware order or streaming model of a
framework. Running the framework's server beside the pikku one would instead mean
two processes, two ports and a proxy for a desktop sidecar to supervise.

The server half is not copied into the deploy unit as the client half is. Its
build leaves `react` and the rest as bare imports, which resolve from the
frontend's own `node_modules`, so the asset manifest re-exports it where it was
built and `bun build --compile` follows it from there.

`/api` belongs to the backend and is never rendered. Generated clients call
`<origin>/api`, and a rendered page calls back into the same origin the same way,
so an `/api/*` path that is not wired as written (Better Auth's `/api/auth` is)
is dispatched without the prefix, once. A host in front of two processes does
that rewrite; a single binary has no host in front of it, and a proxy added in
front of the binary forwards `/api` untouched.

Two consequences are accepted. Every backend route also answers under `/api`, so
a proxy or firewall rule that matches raw paths is bypassed through the alias
unless it covers both. And a route claims a request by method and path, so a
method nothing is wired for on a backend path is rendered by the frontend rather
than refused by the backend.

A rendered page must not take the origin it calls back into from the request's
`Host` header, which the client chooses: a forged one sends the server's request,
cookies included, wherever it names. The generated `rpc.gen.ts` does derive it
from the request, so a binary reachable by untrusted clients needs a proxy in
front that pins `Host`.

Because that bare `react` is resolved by bun, and bun fixes
`process.env.NODE_ENV` as `development` unless told otherwise, the server is
first built on its own with it defined as `production`, and the compile takes
that. The define covers only the ssr frontend's server and what it imports,
React included. The backend is as it was: a `bundle.js` built by `Bun.build` (the
CLI running under bun) already has `development` in place of
`process.env.NODE_ENV`; one built by esbuild still holds the read, and the
compile fixes it as `development`. Whether the backend should read `production`
is a separate decision.

A rendered response may stay quiet while a deferred boundary or a server function
works, so from the moment its body has been read until its response is sent, a
request handed to the frontend gets `frontendIdleTimeout` (the app's
`idleTimeout`, or 120 seconds). Bun otherwise leaves that on the connection, so
the usual timeout is put back afterwards.

`verifiers/deploy-standalone-ssr` holds both against a real TanStack Start build,
running the binary with the build tree moved away. The binary still spells build
paths in TanStack's route manifest (`filePath`) and pikku's wiring metadata
(`sourceFile`).

**What this rules out:** SSR under `pikku serve`, `pikku dev` or the node
server, a framework whose server is not a `fetch(request)` default export, and an
ssr frontend's own routes under `/api`.
