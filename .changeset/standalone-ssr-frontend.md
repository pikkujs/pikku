---
'@pikku/bun-server': patch
'@pikku/cli': patch
'@pikku/deploy': patch
'@pikku/deploy-standalone': patch
'@pikku/skills': patch
---

Standalone deploys a server-rendered frontend. A `kind: "ssr"` frontend that sets `serve` is compiled into the binary: `dist/client/` is embedded, and every request no asset or wired route claims goes to the `fetch(request)` of the default export of `dist/server/server.js`, as TanStack Start builds it. `/api/*` stays the backend's, and a path not wired under `/api` is dispatched without the prefix. `PikkuBunServer` takes the handler as `frontendFetch`. Such a frontend can ship in a native app with `bundleServer`. Its `serve.urlPrefix` must be `/`, and `bundleServer` without `serve` is refused. A standalone redeploy no longer builds from the previous run's `-dist` output. The frontend's server is built with `process.env.NODE_ENV` defined as `production`, so it renders with React's production build. The define covers only that server and what it imports: the backend still reads `development`, as `Bun.build` already writes into `bundle.js` when the CLI runs under bun and as the compile fixes an esbuild bundle. A rendered response is no longer closed after 10 quiet seconds: `frontendIdleTimeout` (default `idleTimeout`, or 120) applies from the moment the request body has been read until the response is sent.

`frontends.<name>.serve` also takes `true`, the same as `{}`.
