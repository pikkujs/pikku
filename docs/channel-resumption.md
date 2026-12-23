# WebSocket heartbeat and resumption

## Heartbeat

Node ws, Bun and uWebSockets.js use native WebSocket ping and pong frames by default. Every local WebSocket gets a heartbeat, including anonymous channels and connections without a session store. Ordinary clients can use their transport's automatic pong support. Application messages and pongs reset the deadline. The server pings after 10 seconds of silence and closes the socket after 30 seconds without a response.

Set `heartbeat: { interval: '15s', timeout: '45s' }` to tune these durations. The interval must be positive and shorter than the timeout. Set `heartbeat: false` on an ordinary channel to disable the timer. A resumable channel needs the heartbeat deadline.

Heartbeat and resume handshake timeouts close the transport with code 1011 so a client with a reconnect factory or resume key can retry. A retry after expiry starts a fresh channel. Intentional closure (1000) and invalid handshake frames (1008) stop automatic retries.

For membership changes during a disconnect, see [local rooms](channel-rooms.md).

## Resumption

Use `resume: true` on an authenticated channel to keep its ID, JSON state and authorized subscriptions during a short network interruption. Node.js with `ws`, Bun and uWebSockets.js support this option. Existing channels keep their current behaviour.

```ts
wireChannel({
  name: 'editor',
  route: '/editor',
  auth: true,
  heartbeat: { interval: '10s', timeout: '30s' },
  resume: true,
  onMessage: editDocument,
})
```

Recovery expires at the last confirmed activity plus the heartbeat timeout. A transport drop does not start a second grace period.

## Client

Use the generated WebSocket client or `CorePikkuWebsocket` from `@pikku/websocket`. Wrap the raw socket immediately so the SDK can negotiate before the server delivers application messages.

```ts
const dial = () => realtime.connectToChannel('/editor')
const editor = new PikkuWebSocket<'editor'>(dial(), dial)
editor.subscribe(renderUpdate)

// When the user leaves the editor
editor.close()
```

The optional second argument opens a replacement socket. Supply it when credentials or custom transport options need to be reapplied. Browser sockets can use the default reconnect with the same URL and negotiated protocol. Keep using the wrapper for all communication. Closing it cancels retries and ends an active channel immediately. A client that has already lost connectivity cannot signal a leave until it connects again, so the server expires the abandoned channel.

Use encrypted WebSockets in production. The SDK holds a single-use resume key in memory and exchanges it in private frames. It never puts that key in the URL. Reserve the raw text prefix `\u001epikku:` for the resumption handshake.

## Recovery

Authenticate each connection in upgrade middleware or in `onConnect`. The server waits for that lifecycle to finish before accepting a key. The initial connect hook sees the newly opened transport's provisional ID. Use the channel ID in message handlers for the recovered connection.

The login must have a `userId` and a stable, nonempty `sessionId`. Supply the login identifier from your authentication provider and keep it stable across a network interruption. Generate a different identifier on a new login. Keep credentials and session tokens out of these fields.

Configure `sessionStore` so that `get(pikkuUserId)` returns the active login and clears it on logout or expiry. `setInitialSession` only establishes the current request's identity. It leaves storage to the authentication provider. If no session store or stable ID is available, the channel uses an ordinary connection. A supplied identity that conflicts with the configured store fails validation.

Each successful claim rotates the key. An expired key, a different login or a losing concurrent claim opens a fresh channel if authentication succeeds. The runtime checks the login and channel owner before handling messages and delivering events, and again at heartbeat time. An idle connection therefore observes a cleared session on its next check.

Each physical connection runs its own middleware and `onConnect`. Make setup safe to repeat. The server restores the previous state after setup and runs each saved subscribe function with current permissions. Only previously authorized topics that still match are reattached. Use `await channel.setState(value)` and `await channel.clearState()` to persist changes. Keep state small and JSON-serializable. Avoid sensitive data in subscription inputs.

An interrupted connection stops receiving events immediately. A live server defers `onDisconnect` until the channel closes or expires. A process that crashes cannot run cleanup hooks. Only channel state and subscriptions are recoverable. Refresh application data after reconnect if missed events matter. There is no message replay or offline send queue.

## Storage

`pikku dev` supplies an `InMemoryChannelStore` when a resumable channel needs one. Other hosts supply `channelStore` through singleton services. Without a store the connection stays ordinary. For restarts or multiple hosts, share both session and channel storage. The Kysely, MongoDB and Redis stores keep recovery metadata alongside the existing channel state. SQL deployments should generate and apply the migration for the existing `channels` table before upgrading. Run `pikku db generate` and `pikku db migrate`.

A custom `ChannelStore` can support resumption by implementing `updateChannel`. Compare the expected key hash atomically on every update and deletion. Check `resumeUntil` before rotating a key. Apply the same ownership check to `setState` and `clearState` whenever an expected hash is supplied. A store without this capability keeps ordinary connection behaviour.

Heartbeat writes are coalesced. After a sudden process failure, recovery uses the last persisted activity. AWS and Cloudflare serverless transports keep provider-assigned IDs. Use a reconnect factory for a fresh connection on those transports and recreate subscriptions in the application.

## Verification

With the workspace built and the E2E environment configured, run `bun run pretest` then `bun run test:channels` from `e2e`. This runs `pikku scenario run local --spawn --features channelResumeFeature --strict` against the generated application with a temporary file-backed SQLite database. The restart step kills only the server owned by that run and waits for its replacement on the same port. The generated WebSocket client reconnects and reads the original state. Plain sockets exercise heartbeat expiry independently.

For accounts with multiple logins, implement the optional second argument to `SessionStore.get(pikkuUserId, sessionId)`. Load that specific active login for the user. An expired or revoked login must return `undefined`. Ordinary lookups still supply only the user ID.
