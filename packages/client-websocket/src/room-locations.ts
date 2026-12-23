import { RoomState, type RoomAction } from './room-state.js'
export type RoomLocationChange<T = unknown> = {
  channelId: string
  key: string
  previous?: T
  current?: T
}

export interface RoomLocations<Input = unknown, Output = Input> {
  get(): Record<string, Record<string, Output>>
  get(channelId: string): Record<string, Output> | undefined
  set(key: string, value: Input): Promise<void>
  delete(key: string): Promise<void>
  clear(): Promise<void>
  subscribe(listener: (change: RoomLocationChange<Output>) => void): () => void
}

export class LocationList
  extends RoomState<Record<string, unknown>, RoomLocationChange>
  implements RoomLocations
{
  constructor(private readonly request: RoomAction) {
    super()
  }
  async set(key: string, value: unknown) {
    await this.request('locations.set', key, value)
  }
  async delete(key: string) {
    await this.request('locations.delete', key)
  }
  async clear() {
    await this.request('locations.clear')
  }

  update(channelId: string, next: Record<string, unknown> = {}) {
    const old = this.entries.get(channelId) ?? {}
    if (Object.keys(next).length)
      this.entries.set(channelId, Object.freeze(next))
    else this.entries.delete(channelId)
    for (const key of new Set([...Object.keys(old), ...Object.keys(next)])) {
      const previous = Object.prototype.hasOwnProperty.call(old, key)
        ? old[key]
        : undefined
      const current = Object.prototype.hasOwnProperty.call(next, key)
        ? next[key]
        : undefined
      if (JSON.stringify(previous) === JSON.stringify(current)) continue
      for (const listener of this.listeners)
        listener({ channelId, key, previous, current })
    }
  }
}
