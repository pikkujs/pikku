import type { TriggerSourceStore } from './trigger-source-store.js'

/** How long a firing or a message is held before it is written: one write per source per window. */
export const RUNTIME_STATUS_DEBOUNCE_MS = 30_000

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
  /** Writes what is still held back and waits for every write in flight. */
  flush(): Promise<void>
}

type Held = {
  at: string
  write: (at: string) => void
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
  options: { debounceMs?: number; now?: () => Date; warn?: Warn } = {}
): RuntimeStatusRecorder | undefined => {
  if (!store?.recordListenerStatus && !store?.recordGatewayStatus) {
    return undefined
  }
  const debounceMs = options.debounceMs ?? RUNTIME_STATUS_DEBOUNCE_MS
  const now = options.now ?? (() => new Date())
  const warn = options.warn
  const inflight = new Set<Promise<void>>()
  const lastWritten = new Map<string, number>()
  const held = new Map<string, Held>()
  let warned = false

  const run = (write: () => Promise<void> | undefined) => {
    let pending: Promise<void> | undefined
    try {
      pending = write()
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
      .finally(() => inflight.delete(tracked))
    inflight.add(tracked)
  }

  const listener = (
    name: string,
    patch: Parameters<
      NonNullable<TriggerSourceStore['recordListenerStatus']>
    >[1]
  ) => run(() => store.recordListenerStatus?.(name, patch))
  const gateway = (
    name: string,
    patch: Parameters<NonNullable<TriggerSourceStore['recordGatewayStatus']>>[1]
  ) => run(() => store.recordGatewayStatus?.(name, patch))

  /** `write` runs now for the first call in a window, and once more at its end for any that followed. */
  const coalesced = (key: string, write: (at: string) => void) => {
    const at = now().toISOString()
    const existing = held.get(key)
    if (existing) {
      existing.at = at
      return
    }
    const last = lastWritten.get(key)
    const elapsed = last === undefined ? debounceMs : Date.now() - last
    if (elapsed >= debounceMs) {
      lastWritten.set(key, Date.now())
      write(at)
      return
    }
    const timer = setTimeout(() => release(key), debounceMs - elapsed)
    timer.unref?.()
    held.set(key, { at, write, timer })
  }

  const release = (key: string) => {
    const entry = held.get(key)
    if (!entry) return
    held.delete(key)
    clearTimeout(entry.timer)
    lastWritten.set(key, Date.now())
    entry.write(entry.at)
  }

  return {
    listenerStarted: (name) => {
      const at = now().toISOString()
      listener(name, { state: 'running', startedAt: at, error: null })
    },
    listenerFired: (name) =>
      coalesced(`listener:${name}`, (at) =>
        listener(name, { lastFiredAt: at })
      ),
    listenerFailed: (name, error) =>
      listener(name, {
        state: 'failed',
        error: { at: now().toISOString(), message: messageOf(error) },
      }),
    listenerStopped: (name) => listener(name, { state: 'stopped' }),
    gatewayVerified: (name) =>
      gateway(name, { verifiedAt: now().toISOString() }),
    gatewayMessage: (name) =>
      coalesced(`gateway:${name}`, (at) =>
        gateway(name, { lastMessageAt: at })
      ),
    gatewayRejected: (name, reason) =>
      gateway(name, { rejected: { at: now().toISOString(), reason } }),
    flush: async () => {
      for (const key of [...held.keys()]) release(key)
      while (inflight.size > 0) await Promise.all([...inflight])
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
