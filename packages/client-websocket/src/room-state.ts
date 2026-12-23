export type RoomAction = (
  action: string,
  key?: string,
  value?: unknown
) => Promise<unknown>

export function pending<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((accept, fail) => {
    resolve = accept
    reject = fail
  })
  return { promise, resolve, reject }
}

export abstract class RoomState<T, Event> {
  protected entries = new Map<string, T>()
  protected listeners = new Set<(change: Event) => void>()

  get(): Record<string, T>
  get(channelId: string): T | undefined
  get(channelId?: string) {
    return channelId === undefined
      ? Object.fromEntries(this.entries)
      : this.entries.get(channelId)
  }
  subscribe(listener: (change: Event) => void) {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  abstract update(channelId: string, value?: T): void
  replace(snapshot: Record<string, T> = {}) {
    for (const id of this.entries.keys())
      if (!Object.prototype.hasOwnProperty.call(snapshot, id)) this.update(id)
    for (const [id, value] of Object.entries(snapshot)) this.update(id, value)
  }
}
