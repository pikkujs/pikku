import { RoomState, type RoomAction } from './room-state.js'

export type RoomLock = Readonly<{ channelId: string; expiresAt: number }>
export type HeldRoomLock = RoomLock & { release(): Promise<void> }
export type RoomLockChange = {
  key: string
  previous?: RoomLock
  current?: RoomLock
}
type Listener = (change: RoomLockChange) => void
export interface RoomLocks {
  get(): Record<string, RoomLock>
  get(key: string): RoomLock | undefined
  acquire(key: string): Promise<HeldRoomLock | null>
  subscribe(listener: Listener): () => void
  subscribe(key: string, listener: Listener): () => void
}

export type LockUpdate = {
  key: string
  channelId: string
  token: number
  expiresAt?: number
}

export class LockList
  extends RoomState<RoomLock, RoomLockChange>
  implements RoomLocks
{
  private tokens = new Map<string, number>()
  constructor(private readonly request: RoomAction) {
    super()
  }
  async acquire(key: string) {
    const lock = (await this.request('locks.acquire', key)) as LockUpdate | null
    if (lock?.expiresAt === undefined) return null
    const { channelId, expiresAt, token } = lock
    return {
      channelId,
      expiresAt,
      release: async () => {
        await this.request('locks.release', key, token)
      },
    }
  }
  subscribe(listener: Listener): () => void
  subscribe(key: string, listener: Listener): () => void
  subscribe(filter: string | Listener, listener?: Listener) {
    if (typeof filter === 'function') return super.subscribe(filter)
    return super.subscribe((event) => {
      if (event.key === filter) listener?.(event)
    })
  }
  apply({ key, channelId, expiresAt, token }: LockUpdate) {
    const last = this.tokens.get(key)
    if (expiresAt === undefined) {
      if (last === token && this.entries.get(key)?.channelId === channelId)
        this.update(key)
      return
    }
    if (last !== undefined && last > token) return
    this.tokens.set(key, token)
    const current = Object.freeze({ channelId, expiresAt })
    if (last === token) this.entries.set(key, current)
    else this.update(key, current)
  }
  update(key: string, current?: RoomLock) {
    const previous = this.entries.get(key)
    if (current) this.entries.set(key, current)
    else {
      this.entries.delete(key)
      this.tokens.delete(key)
    }
    for (const listener of this.listeners) listener({ key, previous, current })
  }
  snapshot(locks: LockUpdate[] = []) {
    const keys = new Set(locks.map((lock) => lock.key))
    for (const key of this.entries.keys()) if (!keys.has(key)) this.update(key)
    for (const lock of locks) this.apply(lock)
  }
}
