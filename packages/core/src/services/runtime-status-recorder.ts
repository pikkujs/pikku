import type { TriggerSourceStore } from './trigger-source-store.js'

/** How long a firing, message, verification or refusal is held before it is written: one write per source per window. */
export const RUNTIME_STATUS_DEBOUNCE_MS = 30_000
/** How long `flush()` waits for the store before giving up, so a stalled connection cannot hold shutdown. */
export const RUNTIME_STATUS_FLUSH_TIMEOUT_MS = 2_000
/** Writes allowed in flight at once; past it a write is dropped, not queued, so a stalled store cannot grow memory without bound. */
export const RUNTIME_STATUS_MAX_INFLIGHT = 100
/** A refusal's reason is user-influenced text (middleware messages), so it is cut before it is stored. */
export const RUNTIME_STATUS_MAX_REASON = 200
const MAX_ERROR_MESSAGE = 500

const truncate = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text

type Warn = (message: string) => void

/**
 * What the trigger and gateway runners tell the store they saw. Every method is
 * fire-and-forget and never throws: a store that is down must not stop a
 * trigger starting or a message being handled.
 */
export interface RuntimeStatusRecorder {
  listenerStarted(name: string): void
  listenerFired(name: string): void
  listenerFailed(name: string, error: unknown): void
  listenerStopped(name: string): void
  gatewayVerified(name: string): void
  gatewayMessage(name: string): void
  gatewayRejected(name: string, reason: string): void
  /**
   * Writes what is still held back and waits for every write in flight, up to
   * the flush deadline: a store that never answers is warned about once and
   * left behind, so `stop()` always finishes.
   */
  flush(): Promise<void>
}

type Held = {
  payload: unknown
  write: (payload: any) => void
  timer: ReturnType<typeof setTimeout>
}

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

// knowledge: decisions/internals/listener-and-gateway-status-is-recorded-into-the-trigger-source-store.md
/**
 * Records runtime status into a {@link TriggerSourceStore}'s optional status
 * methods. A repeated `lastFiredAt` / `lastMessageAt` for one name inside
 * `debounceMs` is coalesced: the first goes straight out, later ones keep only
 * the newest time and go out when the window closes.
 *
 * Returns `undefined` when the store implements neither status method, so a
 * caller on the hot path pays one `undefined` check.
 */
export const createRuntimeStatusRecorder = (
  store: TriggerSourceStore | undefined,
  options: {
    debounceMs?: number
    flushTimeoutMs?: number
    maxInflight?: number
    now?: () => Date
    warn?: Warn
  } = {}
): RuntimeStatusRecorder | undefined => {
  if (!store?.recordListenerStatus && !store?.recordGatewayStatus) {
    return undefined
  }
  const debounceMs = options.debounceMs ?? RUNTIME_STATUS_DEBOUNCE_MS
  const now = options.now ?? (() => new Date())
  const flushTimeoutMs =
    options.flushTimeoutMs ?? RUNTIME_STATUS_FLUSH_TIMEOUT_MS
  const maxInflight = options.maxInflight ?? RUNTIME_STATUS_MAX_INFLIGHT
  const warn = options.warn
  const inflight = new Set<Promise<void>>()
  const lastWritten = new Map<string, number>()
  const held = new Map<string, Held>()
  let warned = false
  let warnedFlush = false
  let warnedDropped = false

  // Writes for one source go out in the order they were issued, so a pooled
  // driver cannot commit `stopped` before the `running` write it follows.
  const tails = new Map<string, Promise<void>>()

  const run = (key: string, write: () => Promise<void> | undefined) => {
    if (inflight.size >= maxInflight) {
      if (!warnedDropped) {
        warnedDropped = true
        warn?.(
          `Runtime status writes are backing up (${inflight.size} unanswered); dropping new ones until the store answers`
        )
      }
      return
    }
    let pending: Promise<void> | undefined
    const previous = tails.get(key)
    try {
      pending = previous ? previous.then(write) : write()
    } catch (error) {
      pending = Promise.reject(error)
    }
    if (!pending) return
    const tracked: Promise<void> = pending
      .catch((error) => {
        if (!warned) {
          warned = true
          warn?.(`Could not record runtime status: ${messageOf(error)}`)
        }
      })
      .finally(() => {
        inflight.delete(tracked)
        if (tails.get(key) === tracked) tails.delete(key)
      })
    inflight.add(tracked)
    tails.set(key, tracked)
  }

  const listener = (
    name: string,
    patch: Parameters<
      NonNullable<TriggerSourceStore['recordListenerStatus']>
    >[1]
  ) => run(`listener:${name}`, () => store.recordListenerStatus?.(name, patch))
  const gateway = (
    name: string,
    patch: Parameters<NonNullable<TriggerSourceStore['recordGatewayStatus']>>[1]
  ) => run(`gateway:${name}`, () => store.recordGatewayStatus?.(name, patch))

  /**
   * `write` runs now for the first call in a window, and once more at its end
   * for any that followed, with the newest payload.
   */
  const coalesced = <T>(
    key: string,
    payload: T,
    write: (payload: T) => void
  ) => {
    const existing = held.get(key)
    if (existing) {
      existing.payload = payload
      return
    }
    const last = lastWritten.get(key)
    const elapsed = last === undefined ? debounceMs : Date.now() - last
    if (elapsed >= debounceMs) {
      lastWritten.set(key, Date.now())
      write(payload)
      return
    }
    const timer = setTimeout(() => release(key), debounceMs - elapsed)
    timer.unref?.()
    held.set(key, { payload, write, timer })
  }

  const release = (key: string) => {
    const entry = held.get(key)
    if (!entry) return
    held.delete(key)
    clearTimeout(entry.timer)
    lastWritten.set(key, Date.now())
    entry.write(entry.payload)
  }

  return {
    listenerStarted: (name) => {
      const at = now().toISOString()
      listener(name, { state: 'running', startedAt: at, error: null })
    },
    listenerFired: (name) =>
      coalesced(`listener:${name}`, now().toISOString(), (at) =>
        listener(name, { lastFiredAt: at })
      ),
    listenerFailed: (name, error) =>
      listener(name, {
        state: 'failed',
        error: {
          at: now().toISOString(),
          message: truncate(messageOf(error), MAX_ERROR_MESSAGE),
        },
      }),
    listenerStopped: (name) => listener(name, { state: 'stopped' }),
    gatewayVerified: (name) =>
      coalesced(`gateway-verified:${name}`, now().toISOString(), (at) =>
        gateway(name, { verifiedAt: at })
      ),
    gatewayMessage: (name) =>
      coalesced(`gateway:${name}`, now().toISOString(), (at) =>
        gateway(name, { lastMessageAt: at })
      ),
    gatewayRejected: (name, reason) =>
      coalesced(
        `gateway-rejected:${name}`,
        {
          at: now().toISOString(),
          reason: truncate(reason, RUNTIME_STATUS_MAX_REASON),
        },
        (rejected) => gateway(name, { rejected })
      ),
    flush: async () => {
      for (const key of [...held.keys()]) release(key)
      let timer: ReturnType<typeof setTimeout> | undefined
      const deadline = new Promise<'late'>((resolve) => {
        timer = setTimeout(() => resolve('late'), flushTimeoutMs)
        timer.unref?.()
      })
      const settled = (async () => {
        while (inflight.size > 0) await Promise.all([...inflight])
        return 'done' as const
      })()
      const outcome = await Promise.race([settled, deadline])
      if (timer) clearTimeout(timer)
      if (outcome === 'late' && !warnedFlush) {
        warnedFlush = true
        warn?.(
          `Runtime status writes did not settle within ${flushTimeoutMs}ms; shutting down without them`
        )
      }
    },
  }
}

const recorders = new WeakMap<
  TriggerSourceStore,
  RuntimeStatusRecorder | undefined
>()

/**
 * The shared recorder for a service bag's `triggerSourceStore`, or `undefined`
 * when the app has none or it keeps no runtime status. Cached per store so the
 * debounce window is shared by every runner writing to it.
 */
export const runtimeStatusFor = (services: {
  triggerSourceStore?: TriggerSourceStore
  logger?: { warn: (message: string) => void }
}): RuntimeStatusRecorder | undefined => {
  const store = services.triggerSourceStore
  if (!store) return undefined
  if (!recorders.has(store)) {
    recorders.set(
      store,
      createRuntimeStatusRecorder(store, {
        warn: (message) => services.logger?.warn(message),
      })
    )
  }
  return recorders.get(store)
}
