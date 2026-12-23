import { pending, RoomState, type RoomAction } from './room-state.js'

export type RoomCursorChange<T = unknown> = { channelId: string; current?: T }
export interface RoomCursor<Input = unknown, Output = Input> {
  get(): Record<string, Output>
  get(channelId: string): Output | undefined
  set(value: Input): Promise<void>
  clear(): Promise<void>
  subscribe(listener: (event: RoomCursorChange<Output>) => void): () => void
}

export class CursorList
  extends RoomState<unknown, RoomCursorChange>
  implements RoomCursor
{
  private queued?: { value: unknown; result: ReturnType<typeof pending<void>> }
  private timer?: ReturnType<typeof setTimeout>
  private sending = false

  constructor(
    private readonly request: RoomAction,
    private readonly active: () => boolean
  ) {
    super()
  }
  set(value: unknown) {
    if (value === undefined)
      return Promise.reject(new Error('Missing cursor value'))
    return this.queue(value)
  }
  clear() {
    return this.queue(undefined)
  }

  private queue(value: unknown) {
    if (!this.active()) return Promise.reject(new Error('Room is not active'))
    if (this.queued) this.queued.value = value
    else {
      this.queued = { value, result: pending<void>() }
      if (!this.sending) this.schedule()
    }
    return this.queued.result.promise
  }
  private schedule() {
    this.timer = setTimeout(() => void this.flush(), 32)
  }
  private async flush() {
    if (!this.queued) return
    const { value, result } = this.queued
    this.queued = undefined
    this.sending = true
    try {
      await this.request(
        value === undefined ? 'cursor.clear' : 'cursor.set',
        undefined,
        value
      )
      result.resolve()
    } catch (error) {
      result.reject(error as Error)
    } finally {
      this.sending = false
      if (this.queued) this.schedule()
    }
  }
  cancel() {
    clearTimeout(this.timer)
    this.queued?.result.reject(new Error('Cursor interrupted'))
    this.queued = undefined
  }
  update(channelId: string, current?: unknown) {
    if (current === undefined) {
      if (!this.entries.delete(channelId)) return
    } else this.entries.set(channelId, current)
    for (const listener of this.listeners) listener({ channelId, current })
  }
}
