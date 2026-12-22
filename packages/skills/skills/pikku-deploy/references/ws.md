# ws (WebSocket only)

The `ws` recipe shows WebSocket upgrades for an existing Node HTTP server.

## `noServer: true` is required, not stylistic

The handler listens for the HTTP server's own `upgrade` event, opens the channel
— running Pikku's middleware chain, auth and CORS against the upgrade request
first — and only then calls `wss.handleUpgrade`. A `WebSocketServer` bound to the
server directly would take the socket before any of that ran.

An upgrade the channel rejects gets the socket destroyed, and an auth failure is
written as a real HTTP response on the raw socket rather than a silent drop.

## Services and the event hub

The host attaches sockets to the event hub. Multi-instance deployments share a relay through `services.eventHubRegistry`.

The options type also extends `RunHTTPWiringOptions`, so per-request settings
such as `respondWith404`, `coerceDataFromSchema` and `bubbleErrors` are accepted
here too.
