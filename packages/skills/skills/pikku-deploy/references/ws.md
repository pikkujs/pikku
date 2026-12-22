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

`pikku dev`, `pikku serve` and the standalone provider install the event hub distributor for channel subscriptions. If the user explicitly needs an existing Node server, use the `ws` recipe. Check that the host calls `installEventHubDistributor()` before `createSingletonServices` and supplies the returned `services` to the factory. Before serving requests, spread the distributor services over the factory result so the final `eventHub` and registry are the same instances used for WebSocket subscriptions. Multi-instance deployments share a relay through `services.eventHubRegistry`.

The options type also extends `RunHTTPWiringOptions`, so per-request settings
such as `respondWith404`, `coerceDataFromSchema` and `bubbleErrors` are accepted
here too.
