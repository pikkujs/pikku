# Local WebSocket rooms

Use a room to show who is looking at a particular sheet or document. A room
has a definition ID and an instance ID. For example, `sheet` is the definition
and `123` identifies one sheet.

## Declare access

```ts
import { defineRoom, wireChannel } from '#pikku/channel'
import { canViewSheet } from './permissions.js'
import { editSheet } from './sheet.functions.js'

const sheetRoom = defineRoom({
  id: 'sheet',
  name: 'Spreadsheet',
  description: 'Live spreadsheet collaboration',
  scopes: ['sheets:read'],
  permissions: { access: canViewSheet },
})

wireChannel({
  name: 'editor',
  route: '/editor',
  auth: true,
  resume: true,
  rooms: [sheetRoom],
  onMessage: editSheet,
})
```

Run `pikku all` to regenerate the channel helpers. Return the host's `cache`
from `createSingletonServices`, or supply an existing Pikku cache backend.
Each membership has its own cache entry. Both raw and typed caches work.

An application permission
receives `{ roomId, instanceId }` and the authenticated session. Check access
to the requested instance. The server also checks global permissions, the
room's required scopes and the session's user ID. Two organizations using the
same instance ID have separate rosters. Include any further project boundary
in your instance identifier and check it in the permission.

Share the same definition object to let two channel routes use one room.
Authorize application reads and writes independently of membership.

## Observe membership

After the generated WebSocket client has opened, join an instance.

```ts
const room = await client.rooms.join('sheet', '123')
const stop = room.members.subscribe(({ channelId, previous, current }) => {
  renderChange(channelId, previous, current)
})
renderMembers(room.members.get())

// When leaving the sheet
stop()
await room.leave()
```

The join resolves with a snapshot including this socket. An unknown room or
a denied join rejects. Instance and definition IDs are strings checked at
runtime. Each member has `channelId`, `userId` and a status of `connected` or
`disconnected`. Load names and avatars through your application. Two tabs
can have the same user ID and different channel IDs.

`get()` returns a snapshot keyed by channel ID. `get(channelId)` returns one
member or `undefined`. A new member has no previous value. A departing member
has no current value. Stopping a listener keeps the membership. Leaving one
room keeps the socket open and retains its other rooms.

## Connection lifetime

An ordinary disconnect removes the member. With [resumption](channel-resumption.md),
an interrupted member stays disconnected until the channel resumes or its
heartbeat expires. The SDK rejoins after reconnect and replaces its snapshot
after authorization. Calling `rooms.join` again during recovery waits for
that snapshot, even if everyone reconnects with the same channel id.
A rejected rejoin clears the local roster. Explicit
leave takes effect immediately. The EventHub subscription sweeper rechecks
active grants.

Keep all members of a room on one WebSocket server for a complete initial
roster. Each server builds the roster from local memberships and cached
member data. After a restart, clients rejoin to rebuild the roster.

## Optional cluster relay

By default, room changes stay on the local server. To share live updates,
return one `clusterRelay` from the host's singleton service factory.
Use the same channel or subject on every node in one deployment and a
different one for each deployment that shares the broker.

| Package                  | Singleton value                                                      |
| ------------------------ | -------------------------------------------------------------------- |
| `@pikku/kysely-postgres` | `new PgClusterRelay(url, { channel: 'editor_production' })`          |
| `@pikku/redis`           | `new RedisClusterRelay(redis, { channel: 'editor_production' })`     |
| `@pikku/queue-nats`      | `new NatsClusterRelay(connection, { subject: 'editor.production' })` |

The dev, serve and standalone hosts connect this service to both EventHubs.
The `rooms` and `subscriptions` namespaces share one broker subscription per
node. A publish through `eventHub` can only reach application subscribers.
The runtime withholds `clusterRelay` from addon services.

PostgreSQL accepts a URL or postgres.js client. Redis accepts an ioredis
client, URL or options and opens a dedicated subscriber connection. NATS
uses Core NATS on an existing connection, such as `factory.getConnection()`.
Pass a concrete subject. Each server receives a copy of every update.
The relay leaves host-supplied clients open when it stops.

The relay carries live changes only. It cannot replay missed updates or
enumerate earlier joins on other nodes. PostgreSQL requires the entire
encoded notification to fit in 7,999 bytes.

## Named locations

Set `locations: z.object({ sheet: z.string(), cell: z.string() })` on the room. Any Standard Schema accepting and returning JSON values works. Import the definition as a type and use `client.rooms.join<typeof sheetRoom>('sheet', '123')` for typed input and output.

```ts
const stop = room.locations.subscribe(
  ({ channelId, key, previous, current }) => {
    drawSelection(channelId, key, previous, current)
  }
)
await room.locations.set('selection', { sheet: 'Stock', cell: 'B2' })
const selections = room.locations.get()
await room.locations.delete('selection')
await room.locations.clear()
stop()
```

`get()` groups selections by channel ID, then by application key. `get(channelId)` returns one map or `undefined`. Only your channel can write its selections. A successful resume preserves them. Leaving or losing access clears them. Treat all presence values as public to the room and keep sensitive edits in authorized functions.

## Cursor

Set `cursor` to a Standard Schema for a JSON value. A timeline might use `z.object({ x: z.number(), y: z.number(), t: z.number() })`. Each channel has one cursor.

```ts
const stop = room.cursor.subscribe(({ channelId, current }) =>
  draw(channelId, current)
)
await room.cursor.set({ x: 25, y: 80, t: 12 })
const cursors = room.cursor.get()
await room.cursor.clear()
stop()
```

The SDK combines movement over 32 ms, keeps at most one update in flight and sends only the last position in each batch. Awaiting a call waits for that batch. `get(channelId)` returns one value or `undefined`. A disconnect hides the cursor immediately. Move again after resume to show it.

## Advisory locks

Provide a `leaseService` on the host. Use `locks: true` for a 30-second lease or `locks: { ttl: '15s' }` on the room definition. A member can hold several keys. Each key is local to the organization, definition and room instance.

```ts
const stop = room.locks.subscribe('A2', ({ key, previous, current }) => {
  renderOwner(key, previous, current)
})
const lock = await room.locks.acquire('A2')
if (lock) {
  try {
    await editCell('A2')
  } finally {
    await lock.release()
  }
}
stop()
```

Contention returns `null`. Omit the key to subscribe to all ownership changes. `get()` returns a snapshot by key. `get(key)` returns the latest `{ channelId, expiresAt }` (epoch milliseconds) or `undefined`. Connected members renew every third of the TTL. A renewal updates the expiry without firing an ownership change.

An interruption stops renewal. A successful resume refreshes only surviving leases. A leave, revocation or channel timeout releases the locks. A server crash leaves the backing leases to expire. Keep TTLs short enough for recovery.

In a local channel function, use the authenticated channel to check ownership. The result is a fencing token that increases when the key changes hands.

```ts
const { rooms } = channel
if (!rooms) throw new Error('Room locks unavailable')
const token = await rooms.get('sheet', instanceId).locks.assertOwnership('A2')
```

Check ordinary application write permissions as well. If a stale edit must never win, enforce the fencing token atomically at the destination. An ownership check alone cannot protect a later write.
