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

`pikku dev`, `pikku serve` and the standalone provider install the event hub distributor for channel subscriptions. If the user explicitly needs an existing Node server, use the `ws` recipe. Check that the host calls `installEventHubDistributor()` before `createSingletonServices` and supplies the returned `services` to the factory. Before serving requests, apply `Object.assign(singletonServices, eventHubServices)` to the factory result itself. Channel functions read that registered object and need the same `eventHub` and registry as WebSocket subscriptions. When the host supplies `clusterRelay`, await `connectClusterRelay(singletonServices.clusterRelay)` from the installation result before accepting connections. The host shares it across room and application traffic. The legacy `eventHubRegistry` configures application-only relays and must be left empty when using `clusterRelay`.

The options type also extends `RunHTTPWiringOptions`, so per-request settings
such as `respondWith404`, `coerceDataFromSchema` and `bubbleErrors` are accepted
here too.
