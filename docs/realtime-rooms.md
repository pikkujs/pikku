# Pikku Rooms API

**Agreed contract for DEV-848.** This is the target API for [PR #2868](https://github.com/pikkujs/pikku/pull/2868). The branch still implements the earlier `createRealtimeRoom` and `connectRealtimeRoom` design.

A room answers four questions. Who is here? What have they selected? Where is each cursor? Who holds a lock? The application edits its own data through authorized Pikku functions.

## Define and join

```ts
export const sheetRoom = defineRoom({
  id: 'sheet',
  name: 'Spreadsheet',
  description: 'Live spreadsheet collaboration',
  permissions: { access: canViewSheet },
  reconnectTimeout: '15s',
  locations: z.object({ sheet: z.string(), cell: z.string() }),
  cursor: z.object({ x: z.number(), y: z.number() }),
  locks: { ttl: '30s' },
})
```

```ts
const room = await client.rooms.join('sheet', '123')
// When the participant deliberately exits
await room.leave()
```

The definition ID selects the generated types. The second argument identifies an instance within that namespace. Resolve the instance in the authorized tenant or project. Pikku manages the underlying subscription. A channel can join several rooms and a room can span several channels.

Every room has members. Enable locations, cursor and locks independently. Validate location and cursor values against the declared schemas and infer their client types. A room can use a cursor with any shape, including `{ x, y, z, t }` or `{ blockId, offset }`.

## Read and observe

Joining supplies the current state, including existing selections and locks. A late joiner can render the room without waiting for someone to move. Each `subscribe` returns a function that removes that listener. Unsubscribing leaves the member in the room.

| Capability | All entries | One entry | Change callback receives |
| --- | --- | --- | --- |
| Members | `room.members.get()` | `room.members.get(memberId)` | `{ memberId, previous, current }` |
| Locations | `room.locations.get()` | `room.locations.get(memberId)` | `{ memberId, key, previous, current }` |
| Cursor | `room.cursor.get()` | `room.cursor.get(memberId)` | `{ memberId, current }` |
| Locks | `room.locks.get()` | `room.locks.get(key)` | `{ key, previous, current }` |

### Members

```ts
type RoomMember = {
  memberId: string
  userId: string
  status: 'connected' | 'disconnected'
}

const unsubscribe = room.members.subscribe(({ memberId, previous, current }) => {
  renderMember(memberId, previous, current)
})
unsubscribe()
```

Derive identity and access from the authenticated session. A member ID identifies a particular participation in a room. Two tabs belonging to one user have different member IDs. An authorized server-side agent can participate under its own identity without opening a browser. A member ID alone grants no access.

### Locations

```ts
await room.locations.set('primary', { sheet: 'Inventory', cell: 'B4' })
await room.locations.set('secondary', { sheet: 'Inventory', cell: 'C7' })
const selections = await room.locations.get()
const memberSelections = await room.locations.get(memberId)
const stopLocations = room.locations.subscribe(({ memberId, key, previous, current }) => {
  renderSelection(memberId, key, previous, current)
})
await room.locations.delete('secondary')
await room.locations.clear()
```

Each member controls only its own map. The schema describes one value. Keys are stable, application-defined strings. Deleting a key leaves every other key intact. Clearing affects only the caller. The full result has shape `Record<string, Record<string, Location>>`, keyed by member ID and then by location key.

```json
{
  "member-123": {
    "primary": { "sheet": "Inventory", "cell": "B4" },
    "secondary": { "sheet": "Inventory", "cell": "C7" }
  },
  "member-456": {
    "primary": { "sheet": "Inventory", "cell": "A1" }
  }
}
```

### Cursor

```ts
room.cursor.set({ x: 100, y: 200 })
const stopCursor = room.cursor.subscribe(({ memberId, current }) => {
  renderCursor(memberId, current)
})
room.cursor.clear()
```

Each member controls one optional cursor. Throttle and batch movement. The latest position wins. Omit previous positions and historical replay.

### Locks

```ts
const stopAll = room.locks.subscribe(({ key, previous, current }) => {
  renderOwner(key, previous, current)
})
const stopCell = room.locks.subscribe('Inventory:B4', onChange)

const lock = await room.locks.acquire('Inventory:B4')
if (lock) {
  try {
    await editCell()
  } finally {
    await lock.release()
  }
}
```

A key has one owner per room instance. A member can hold several keys. Acquisition returns `null` when another member holds the key. A lock exposes `{ memberId, expiresAt }` with an expiry in Unix milliseconds. Acquisition changes the owner from `null` to a lock. Release and expiry change it back to `null`.

Use `locks: true` for the default 30-second TTL or `locks: { ttl: '1min' }` to configure the whole definition. There is no per-acquisition override. Pikku renews connected members' locks every third of the TTL. Renewal alone emits no ownership event. A displayed expiry describes the last observed lease. Listen for ownership changes before treating the key as free.

Locks are advisory by default. A server function can require ownership before editing.

```ts
const room = rooms.get('sheet', sheetId)
await room.locks.assertOwnership('Inventory:B4')
```

Resolve the calling member from the authenticated request. Check normal write permissions separately. The assertion checks ownership at that instant. An operation that must exclude stale writers through commit also needs to check the lease fencing token at the write boundary.

## Leaving and reconnecting

| Event | Observable result |
| --- | --- |
| Explicit `room.leave()` | Remove the member and their locations and cursor. Release all their locks immediately. |
| Unexpected disconnect | Mark the member `disconnected`, hide their cursor and retain their locations during the grace period. Locks remain subject to expiry. |
| Authenticated resume within `reconnectTimeout` (default 15 seconds) | Reauthorize, restore the same member ID, refresh the snapshot and resume renewal of surviving locks. A lost lock stays lost. |
| Grace period ends | Remove the member, clear their state and release their remaining locks. A subsequent join creates a new membership. |
| Owner process fails | Lease expiry bounds how long an abandoned lock can block another member. Reconcile ownership when service resumes. |

Notify observers of status, cleanup and ownership changes. An old connection cannot release a replacement owner's lock. Permission revocation ends access immediately.

## Scope

EventHub distributes changes. CacheService holds transient locations and cursor values. LeaseService coordinates locks. See the [ownership decision](../packages/core/knowledge/decisions/realtime-room-ownership.md) for lifecycle and deployment constraints.

The application owns document state, edit ordering, duplicate suppression, conflict handling, attribution, undo and revision recovery. Reconnecting to a room refreshes awareness. The application separately catches up missed edits. Shared records and persistence triggers are deferred.
