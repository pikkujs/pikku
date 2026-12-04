---
'@pikku/bun-server': patch
'@pikku/cli': patch
'@pikku/deploy': patch
'@pikku/deploy-standalone': patch
'@pikku/skills': patch
---

Standalone deploys a server-rendered frontend. A `kind: "ssr"` frontend that sets `serve` is compiled into the binary: `dist/client/` is embedded, and every request no asset or wired route claims goes to the `fetch(request)` of the default export of `dist/server/server.js`, as TanStack Start builds it. `/api/*` stays the backend's, and a path not wired under `/api` is dispatched without the prefix. `PikkuBunServer` takes the handler as `frontendFetch`. Such a frontend can ship in a native app with `bundleServer`. Its `serve.urlPrefix` must be `/`, and `bundleServer` without `serve` is refused. A standalone redeploy no longer builds from the previous run's `-dist` output. A rendered response is no longer closed after 10 quiet seconds: `frontendIdleTimeout` (default `idleTimeout`, or 120) applies from the moment the request body has been read until the response is sent.

`frontends.<name>.serve` also takes `true`, the same as `{}`.

Standalone binaries now run in production: `process.env.NODE_ENV` is defined as `production` when they are built. `bun build` fixed it as `development` whatever the binary ran with, so unexpected errors reached clients with their messages and stacks. Code that relied on the development branches of a standalone binary no longer takes them.
