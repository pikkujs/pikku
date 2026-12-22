import { RoomError } from './error.js'
import type { RoomRequest, RoomSnapshot, RoomReceipt } from './types.js'

export type RoomView<State, Presence> = RoomSnapshot<State, Presence> & {
  state: State
}
export type RoomClientOptions<State, Operation, Presence> = {
  /** Send over authenticated HTTP or a channel. Map refused operations to RoomError. */
  exchange(
    request: RoomRequest<Operation, Presence>,
    signal: AbortSignal
  ): Promise<RoomSnapshot<State, Presence>>
  /** Use PikkuRealtime.subscribeToSSE or a channel to receive invalidations. */
  subscribe?(
    invalidate: () => void,
    disconnected: (error: unknown) => void
  ): { close(): void }
  onSnapshot(view: RoomView<State, Presence>): void
  onError?(error: unknown): void
  onConnection?(connected: boolean): void
  connectionId?: string
  heartbeatMs?: number
  retryMs?: number
  retries?: number
}

export type RoomClient<State, Operation, Presence> = {
  readonly connectionId: string
  readonly ready: Promise<void>
  readonly current: RoomView<State, Presence> | undefined
  edit(
    operation: Operation,
    options?: { base?: number; id?: string }
  ): Promise<RoomReceipt>
  setPresence(value: Presence): void
  sync(): Promise<void>
  close(): Promise<void>
}

/**
 * Follow a room with an authenticated transport. Lost acknowledgements retry
 * with the same operation id and base. A refused edit is returned to its caller.
 * @example snippet: realtimeRoom
 */
export const connectRealtimeRoom = <State, Operation, Presence = unknown>(
  options: RoomClientOptions<State, Operation, Presence>
): RoomClient<State, Operation, Presence> => {
  const {
    connectionId = crypto.randomUUID(),
    heartbeatMs = 15_000,
    retries = 3,
    retryMs = 300,
  } = options
  const controller = new AbortController()
  const { signal } = controller
  let subscription: { close(): void } | undefined
  let view: RoomView<State, Presence> | undefined
  let presence: Presence | undefined
  let tail = Promise.resolve()
  let queued = false
  let reconnect: ReturnType<typeof setTimeout> | undefined
  let wake: (() => void) | undefined
  let closing: Promise<void> | undefined

  const run = <T>(task: () => Promise<T>) => {
    const next = tail.then(async () => {
      if (signal.aborted) throw new RoomError('closed')
      return await task()
    })
    tail = next.then(
      () => {},
      () => {}
    )
    return next
  }

  const send = async (request: RoomRequest<Operation, Presence>) => {
    let snapshot: RoomSnapshot<State, Presence>
    for (let attempt = 0; ; attempt++) {
      if (signal.aborted) throw new RoomError('closed')
      try {
        snapshot = await options.exchange(request, signal)
        break
      } catch (error) {
        if (error instanceof RoomError || signal.aborted) throw error
        options.onConnection?.(false)
        if (attempt >= retries) throw error
        await new Promise<void>((resolve) => {
          const timer = setTimeout(
            resolve,
            Math.min(8000, retryMs * 2 ** attempt)
          )
          wake = () => {
            clearTimeout(timer)
            resolve()
          }
        })
        wake = undefined
      }
    }
    if (signal.aborted) throw new RoomError('closed')
    const state = Object.hasOwn(snapshot, 'state')
      ? snapshot.state
      : view?.state
    if (state === undefined)
      throw new RoomError('invalid', 'Missing initial room snapshot')
    view = { ...snapshot, state }
    options.onConnection?.(true)
    options.onSnapshot(view)
    return snapshot.receipt
  }

  const refresh = async () => {
    await send({ type: 'sync', connectionId, since: view?.version, presence })
  }
  const sync = () => run(refresh)
  const report = (error: unknown) => {
    if (!signal.aborted) options.onError?.(error)
  }
  const invalidate = () => {
    if (signal.aborted || queued) return
    queued = true
    void run(async () => {
      queued = false
      await refresh()
    }).catch(report)
  }

  const listen = () => {
    if (signal.aborted || !options.subscribe) return
    const disconnect = (error: unknown) => {
      if (signal.aborted || reconnect) return
      report(error)
      reconnect = setTimeout(
        () => {
          reconnect = undefined
          subscription?.close()
          listen()
          invalidate()
        },
        Math.max(1000, retryMs)
      )
    }
    try {
      subscription = options.subscribe(invalidate, disconnect)
    } catch (error) {
      disconnect(error)
    }
  }
  const heartbeat = setInterval(invalidate, heartbeatMs)
  const ready = sync()
  void ready.then(listen, (error) => {
    report(error)
    listen()
  })
  return {
    connectionId,
    ready,
    get current() {
      return view
    },
    sync,
    setPresence(value) {
      presence = structuredClone(value)
      invalidate()
    },
    edit(operation, { base = view?.version, id = crypto.randomUUID() } = {}) {
      const payload = structuredClone(operation)
      return run(async () => {
        if (!view) await refresh()
        try {
          const receipt = await send({
            type: 'edit',
            connectionId,
            base: base ?? view!.version,
            id,
            operation: payload,
          })
          if (!receipt || receipt.id !== id)
            throw new RoomError('invalid', 'Missing edit receipt')
          return receipt
        } catch (error) {
          if (error instanceof RoomError && error.code === 'conflict')
            invalidate()
          throw error
        }
      })
    },
    close() {
      if (closing) return closing
      controller.abort()
      wake?.()
      clearInterval(heartbeat)
      clearTimeout(reconnect)
      subscription?.close()
      closing = tail.then(async () => {
        try {
          await options.exchange(
            { type: 'leave', connectionId },
            AbortSignal.timeout(3000)
          )
        } catch {
          /* A disconnected tab expires from the roster by TTL. */
        }
      })
      return closing
    },
  }
}
