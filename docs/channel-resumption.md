# Resuming a WebSocket channel

Use `resume: true` on an authenticated channel to keep its ID, JSON state and authorized subscriptions during a short network interruption. Node.js with `ws`, Bun and uWebSockets.js support this option. Existing channels keep their current behaviour.

```ts
wireChannel({
  name: 'editor',
  route: '/editor',
  auth: true,
  resume: { heartbeat: '10s', timeout: '30s' },
  onMessage: editDocument,
})
```

These durations are the defaults for `resume: true`. The heartbeat must be positive and shorter than the timeout. Each incoming message or pong counts as activity. The server pings only after an idle heartbeat interval. Expiry is the last confirmed activity plus the timeout. A transport drop does not start a second grace period.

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

Use encrypted WebSockets in production. The SDK holds a single-use resume key in memory and exchanges it in private frames. It never puts that key in the URL. Reserve the raw text prefix `\u001epikku:` for this handshake and heartbeats.

## Recovery

Authenticate each connection in upgrade middleware or in `onConnect`. The server waits for that lifecycle to finish before accepting a key. The initial connect hook sees the newly opened transport's provisional ID. Use the channel ID in message handlers for the recovered connection.

The login must have a `userId` and a stable, nonempty `sessionId`. Supply the login identifier from your authentication provider and keep it stable across a network interruption. Generate a different identifier on a new login. Keep credentials and session tokens out of these fields.

Configure `sessionStore` so that `get(pikkuUserId)` returns the active login and clears it on logout or expiry. `setInitialSession` only establishes the current request's identity. It leaves storage to the authentication provider. If no session store or stable ID is available, the channel uses an ordinary connection. A supplied identity that conflicts with the configured store fails validation.

Each successful claim rotates the key. An expired key, a different login or a losing concurrent claim opens a fresh channel if authentication succeeds. The runtime checks the login and channel owner before handling messages and delivering events, and again at heartbeat time. An idle connection therefore observes a cleared session on its next check.

Each physical connection runs its own middleware and `onConnect`. Make setup safe to repeat. The server restores the previous state after setup and runs each saved subscribe function with current permissions. Only previously authorized topics that still match are reattached. Use `await channel.setState(value)` and `await channel.clearState()` to persist changes. Keep state small and JSON-serializable. Avoid sensitive data in subscription inputs.

An interrupted connection stops receiving events immediately. A live server defers `onDisconnect` until the channel closes or expires. A process that crashes cannot run cleanup hooks. Only channel state and subscriptions are recoverable. Refresh application data after reconnect if missed events matter. There is no message replay or offline send queue.

## Storage

Without an explicit `channelStore`, local runtimes use an `InMemoryChannelStore` per host. For restarts or multiple hosts, share both session and channel storage. The Kysely, MongoDB and Redis stores keep recovery metadata alongside the existing channel state. SQL deployments should generate and apply the migration for the existing `channels` table before upgrading. Run `pikku db generate` and `pikku db migrate`.

A custom `ChannelStore` can support resumption by implementing `updateChannel`. Compare the expected key hash atomically on every update and deletion. Check `resumeUntil` before rotating a key. Apply the same ownership check to `setState` and `clearState` whenever an expected hash is supplied. A store without this capability keeps ordinary connection behaviour.

Heartbeat writes are coalesced. After a sudden process failure, recovery uses the last persisted activity. AWS and Cloudflare serverless transports keep provider-assigned IDs. Use a reconnect factory for a fresh connection on those transports and recreate subscriptions in the application.

## Verification

With the workspace built, run `pikku scenario run local --spawn --features channelResumeFeature --strict` from `verifiers/scenario-mutate`. The feature exercises real sockets, including recovery after a server process is killed and replaced using the same SQLite database.
