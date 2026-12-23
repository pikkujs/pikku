# uWebSockets.js

The `uws` recipe serves HTTP and WebSocket on one port.

The config extends `CoreConfig` with `port`, `hostname` and an optional
`healthCheckPath`. `app: uWS.App` is exposed for direct access.

## What the server does and does not give you

`init()` registers three things in order: the health check (`healthCheckPath`,
default `/health-check`), a catch-all `app.any('/*')` HTTP handler, and a
catch-all `app.ws('/*')` websocket handler. Nothing is registered by the
constructor, so nothing answers before `init` runs.

The adapter has no built-in CORS, static assets or content service support.

`httpOptions` reaches the HTTP handler only. The websocket handler is
constructed with a fixed `{ logger, logRoutes: true }`, so per-request options
do not apply to the upgrade path. `loadSchemas` is also never passed by the
server, so schemas compile lazily on first use rather than at startup — pass
`loadSchemas: true` in `httpOptions` if you want the startup cost paid up front.

`stop()` closes the listen socket and then waits a fixed 2 seconds for
connections to drain. Called before `start()`, it throws a bare **string**, not
an `Error`, so `catch (e) { e.message }` reads `undefined`.

## Body limits

uWS hands over raw chunks with no limit of its own, so the handler counts the
bytes itself. A request over `maxBodySize` (default `DEFAULT_MAX_BODY_SIZE`) is
answered `413` with a `PayloadTooLargeError` body, and the chunks are dropped
rather than concatenated — an oversized request never accumulates in memory. A
`content-length` header that already exceeds the limit short-circuits before any
data arrives.
