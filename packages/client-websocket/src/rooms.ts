import { LockList, type LockUpdate, type RoomLocks } from './room-locks.js'
import { CursorList, type RoomCursor } from './room-cursor.js'
import { pending } from './room-state.js'
import { LocationList, type RoomLocations } from './room-locations.js'
import {
  MemberList,
  type RoomMember,
  type RoomMembers,
} from './room-members.js'

// oxlint-disable-next-line pikku/no-exported-constants -- Fixed wire protocol shared with the WebSocket peer.
export const ROOM_FRAME = '\u001epikku:room:'

type SchemaType<
  Definition,
  Key extends string,
  Type extends 'input' | 'output',
> = Definition extends { [K in Key]?: infer Schema }
  ? NonNullable<Schema> extends { '~standard': { types?: infer Types } }
    ? NonNullable<Types> extends Record<Type, infer T>
      ? T
      : unknown
    : unknown
  : unknown

export interface Room<D = unknown> {
  readonly locks: RoomLocks
  readonly cursor: RoomCursor<
    SchemaType<D, 'cursor', 'input'>,
    SchemaType<D, 'cursor', 'output'>
  >
  readonly locations: RoomLocations<
    SchemaType<D, 'locations', 'input'>,
    SchemaType<D, 'locations', 'output'>
  >
  readonly members: RoomMembers
  leave(): Promise<void>
}

export interface Rooms {
  join<D extends { id: string } = { id: string }>(
    roomId: D['id'],
    instanceId: string
  ): Promise<Room<D>>
}

type Reply = { roomId: string; instanceId: string } & (
  | {
      type: 'joined'
      locks?: LockUpdate[]
      members: RoomMember[]
      cursors?: Record<string, unknown>
      locations?: Record<string, Record<string, unknown>>
    }
  | {
      type: 'presence'
      cursor?: { value?: unknown }
      channelId: string
      locations?: Record<string, unknown>
    }
  | { type: 'lock'; update: LockUpdate }
  | { type: 'result'; requestId: number; error?: boolean; value?: unknown }
  | { type: 'left' | 'denied' }
  | { type: 'change'; channelId: string; current?: RoomMember }
)

type Entry = {
  roomId: string
  instanceId: string
  locks: LockList
  cursor: CursorList
  locations: LocationList
  requests: Map<number, ReturnType<typeof pending<unknown>>>
  members: MemberList
  joined?: ReturnType<typeof pending<Room>>
  leaving?: ReturnType<typeof pending<void>>
  active: boolean
  established: boolean
}

export class ChannelRooms implements Rooms {
  private readonly entries = new Map<string, Entry>()
  private waiting?: Entry[]
  private sequence = 0

  constructor(private readonly send: (frame: string) => void) {}

  private request(type: 'join' | 'leave', { roomId, instanceId }: Entry) {
    this.send(ROOM_FRAME + JSON.stringify({ type, roomId, instanceId }))
  }

  // The channel buffers a limited number of early frames. A single room
  // reply proves that the transport has finished opening, even without resume.
  private sendJoin(entry: Entry) {
    if (this.waiting) this.waiting.push(entry)
    else this.request('join', entry)
  }

  private async action(
    entry: Entry,
    action: string,
    key?: string,
    value?: unknown
  ) {
    if (!entry.active || entry.leaving) throw new Error('Room is not active')
    const requestId = ++this.sequence
    const response = pending<unknown>()
    entry.requests.set(requestId, response)
    try {
      this.send(
        ROOM_FRAME +
          JSON.stringify({
            type: 'action',
            roomId: entry.roomId,
            instanceId: entry.instanceId,
            requestId,
            action,
            key,
            value,
          })
      )
      return await response.promise
    } finally {
      entry.requests.delete(requestId)
    }
  }

  private cancel(entry: Entry) {
    entry.active = false
    entry.cursor.cancel()
    entry.cursor.replace()
    for (const request of entry.requests.values())
      request.reject(new Error('Room disconnected'))
    entry.requests.clear()
  }

  async join<D extends { id: string } = { id: string }>(
    roomId: D['id'],
    instanceId: string
  ): Promise<Room<D>>
  async join(roomId: string, instanceId: string): Promise<Room> {
    const key = JSON.stringify([roomId, instanceId])
    const existing = this.entries.get(key)
    if (existing?.leaving) {
      await existing.leaving.promise
      return this.join(roomId, instanceId)
    }
    if (existing) return (existing.joined ??= pending<Room>()).promise
    const joined = pending<Room>()
    const entry: Entry = {
      roomId,
      instanceId,
      locks: new LockList((...args) => this.action(entry, ...args)),
      cursor: new CursorList(
        (...args) => this.action(entry, ...args),
        () => entry.active && !entry.leaving
      ),
      locations: new LocationList((...args) => this.action(entry, ...args)),
      requests: new Map(),
      members: new MemberList(),
      joined,
      active: false,
      established: false,
    }
    this.sendJoin(entry)
    if (!this.entries.size) this.waiting = []
    this.entries.set(key, entry)
    return joined.promise
  }

  private async leave(key: string, entry: Entry) {
    if (this.entries.get(key) !== entry) return
    if (!entry.leaving) {
      this.request('leave', entry)
      entry.leaving = pending<void>()
    }
    return entry.leaving.promise
  }

  receive(frame: string) {
    const reply: Reply = JSON.parse(frame.slice(ROOM_FRAME.length))
    const key = JSON.stringify([reply.roomId, reply.instanceId])
    const entry = this.entries.get(key)
    if (!entry) return
    if (this.waiting) {
      const queued = this.waiting
      this.waiting = undefined
      for (const other of queued)
        if (!other.leaving) this.request('join', other)
    }
    if (reply.type === 'result') {
      const request = entry.requests.get(reply.requestId)
      if (reply.error) request?.reject(new Error('Room operation rejected'))
      else request?.resolve(reply.value)
    } else if (reply.type === 'lock') {
      entry.locks.apply(reply.update)
    } else if (reply.type === 'presence') {
      if (reply.cursor) entry.cursor.update(reply.channelId, reply.cursor.value)
      if (reply.locations)
        entry.locations.update(reply.channelId, reply.locations)
    } else if (reply.type === 'change') {
      if (reply.current?.status !== 'connected')
        entry.cursor.update(reply.channelId)
      if (!reply.current) entry.locations.update(reply.channelId)
      entry.members.update(reply.channelId, reply.current)
    } else if (reply.type === 'joined') {
      entry.locks.snapshot(reply.locks)
      entry.cursor.replace(reply.cursors)
      entry.locations.replace(reply.locations)
      entry.members.replace(reply.members)
      entry.active = true
      entry.established = true
      entry.joined ??= pending<Room>()
      entry.joined.resolve({
        locks: entry.locks,
        cursor: entry.cursor,
        locations: entry.locations,
        members: entry.members,
        leave: () => this.leave(key, entry),
      })
    } else {
      this.entries.delete(key)
      entry.joined?.reject(new Error('Room access denied'))
      entry.leaving?.resolve()
      this.cancel(entry)
      entry.locks.snapshot()
      entry.locations.replace()
      entry.members.replace([])
    }
  }

  reconnect() {
    const [first, ...others] = this.entries.values()
    if (!first) return
    this.waiting = others
    this.request('join', first)
  }

  disconnect(retrying: boolean) {
    this.waiting = undefined
    for (const [key, entry] of this.entries) {
      // A new join must wait for the next snapshot, even when the roster
      // is identical. Keep pending callers through repeated network failures.
      if (entry.active) entry.joined = undefined
      this.cancel(entry)
      if (retrying && entry.established && !entry.leaving) continue
      this.entries.delete(key)
      const error = new Error('Channel closed')
      entry.joined?.reject(error)
      entry.leaving?.reject(error)
      entry.locks.snapshot()
      entry.locations.replace()
      entry.members.replace([])
    }
  }
}
