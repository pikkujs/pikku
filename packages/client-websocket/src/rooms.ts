import {
  MemberList,
  type RoomMember,
  type RoomMembers,
} from './room-members.js'

// oxlint-disable-next-line pikku/no-exported-constants -- Fixed wire protocol shared with the WebSocket peer.
export const ROOM_FRAME = '\u001epikku:room:'

export interface Room {
  readonly members: RoomMembers
  leave(): Promise<void>
}

export interface Rooms {
  join(roomId: string, instanceId: string): Promise<Room>
}

type Reply = { roomId: string; instanceId: string } & (
  | { type: 'joined'; members: RoomMember[] }
  | { type: 'left' | 'denied' }
  | { type: 'change'; channelId: string; current?: RoomMember }
)

function pending<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((accept, fail) => {
    resolve = accept
    reject = fail
  })
  return { promise, resolve, reject }
}

type Entry = {
  roomId: string
  instanceId: string
  members: MemberList
  joined: ReturnType<typeof pending<Room>>
  leaving?: ReturnType<typeof pending<void>>
  active: boolean
}

export class ChannelRooms implements Rooms {
  private readonly entries = new Map<string, Entry>()
  private waiting?: Entry[]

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

  async join(roomId: string, instanceId: string): Promise<Room> {
    const key = JSON.stringify([roomId, instanceId])
    const existing = this.entries.get(key)
    if (existing?.leaving) {
      await existing.leaving.promise
      return this.join(roomId, instanceId)
    }
    if (existing) return existing.joined.promise
    const entry: Entry = {
      roomId,
      instanceId,
      members: new MemberList(),
      joined: pending<Room>(),
      active: false,
    }
    this.sendJoin(entry)
    if (!this.entries.size) this.waiting = []
    this.entries.set(key, entry)
    return entry.joined.promise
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
    if (reply.type === 'change') {
      entry.members.update(reply.channelId, reply.current)
    } else if (reply.type === 'joined') {
      entry.members.replace(reply.members)
      entry.active = true
      entry.joined.resolve({
        members: entry.members,
        leave: () => this.leave(key, entry),
      })
    } else {
      this.entries.delete(key)
      entry.joined.reject(new Error('Room access denied'))
      entry.leaving?.resolve()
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
      if (retrying && entry.active && !entry.leaving) continue
      this.entries.delete(key)
      const error = new Error('Channel closed')
      entry.joined.reject(error)
      entry.leaving?.reject(error)
      entry.members.replace([])
    }
  }
}
