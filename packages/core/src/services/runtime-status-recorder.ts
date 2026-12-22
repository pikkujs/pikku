import type {
  MessagingStatusPatch,
  ListenerStatusPatch,
  TriggerSourceStore,
} from './trigger-source-store.js'

/** How long a repeated firing, message, verification or refusal is held before it is written: one write per source per window. */
export const RUNTIME_STATUS_DEBOUNCE_MS = 30_000
/** How long one write may go unanswered before it is given up on and its values are written again. */
export const RUNTIME_STATUS_WRITE_TIMEOUT_MS = 10_000
/** How long `flush()` waits for the store before giving up, so a stalled connection cannot hold shutdown. */
export const RUNTIME_STATUS_FLUSH_TIMEOUT_MS = 2_000
/** A refusal's reason is user-influenced text (middleware messages), so it is cut before it is stored. */
export const RUNTIME_STATUS_MAX_REASON = 200
const MAX_ERROR_MESSAGE = 500

const truncate = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text

/**
 * What the trigger and messaging runners tell the store they saw. Every method is
 * fire-and-forget and never throws: a store that is down must not stop a
 * trigger starting or a message being handled.
 */
export interface RuntimeStatusRecorder {
  listenerStarted(name: string): void
  listenerFired(name: string): void
  listenerFailed(name: string, error: unknown): void
  listenerStopped(name: string): void
  messagingVerified(name: string): void
  messageReceived(name: string): void
  messagingRejected(name: string, reason: string): void
  /**
   * Writes what is still held back and waits for every write in flight, up to
   * the flush deadline: a store that never answers is warned about once and
   * left behind, so `stop()` always finishes.
   */
  flush(): Promise<void>
}

type Patch = ListenerStatusPatch & MessagingStatusPatch
type Write = { patch: Patch; startedAt: number; settled: Promise<void> }

/** What one listener or messaging registration still has to write, and the write it is waiting on. */
type Source = {
  send: (patch: Patch) => Promise<void> | undefined
  pending: Patch | undefined
  /** When `pending` may go out. */
  dueAt: number
  /** When each field was last sent, which is what opens its window. */
  sentAt: Partial<Record<keyof Patch, number>>
  write: Write | undefined
  timer: ReturnType<typeof setTimeout> | undefined
}

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

// knowledge: decisions/internals/listener-and-messaging-status-is-recorded-into-the-trigger-source-store.md
/**
 * Records runtime status into a {@link TriggerSourceStore}'s optional status
 * methods. Each source holds one merged patch and has at most one write out, so
 * its writes stay in order and memory is bounded by the number of sources.
 * Lifecycle changes go out at once; a repeated time or refusal waits for its
 * `debounceMs` window to close. A write that fails or times out puts its
 * values back, to go out with the next window.
 *
 * Returns `undefined` when the store implements neither status method, so a
 * caller on the hot path pays one `undefined` check.
 */
export const createRuntimeStatusRecorder = (
  store: TriggerSourceStore | undefined,
  options: {
    debounceMs?: number
    writeTimeoutMs?: number
    flushTimeoutMs?: number
    now?: () => Date
    warn?: (message: string) => void
  } = {}
): RuntimeStatusRecorder | undefined => {
  if (!store?.recordListenerStatus && !store?.recordMessagingStatus) {
    return undefined
  }
  const debounceMs = options.debounceMs ?? RUNTIME_STATUS_DEBOUNCE_MS
  const writeTimeoutMs =
    options.writeTimeoutMs ?? RUNTIME_STATUS_WRITE_TIMEOUT_MS
  const flushTimeoutMs =
    options.flushTimeoutMs ?? RUNTIME_STATUS_FLUSH_TIMEOUT_MS
  const isoNow = () => (options.now?.() ?? new Date()).toISOString()
  const sources = new Map<string, Source>()
  /** The start time of every listener running in this process. */
  const running = new Map<string, string>()

  const warned = new Set<string>()
  const warnOnce = (kind: string, message: string) => {
    if (warned.has(kind)) return
    warned.add(kind)
    options.warn?.(message)
  }

  const wakeAt = (source: Source, at: number) => {
    clearTimeout(source.timer)
    source.timer = setTimeout(
      () => advance(source),
      Math.max(0, at - Date.now())
    )
    source.timer.unref?.()
  }

  /** Puts an unwritten patch back under whatever has happened since. */
  const giveBack = (source: Source, write: Write, reason: string) => {
    source.write = undefined
    source.pending = { ...write.patch, ...source.pending }
    source.dueAt = Math.min(source.dueAt, Date.now() + debounceMs)
    warnOnce('write', `Could not record runtime status: ${reason}`)
  }

  /**
   * Sends what is due, or sets the timer for when it will be. Every event calls
   * this too, so a timer the platform dropped only delays a write until then.
   */
  const advance = (source: Source): void => {
    const now = Date.now()
    if (source.write) {
      const deadline = source.write.startedAt + writeTimeoutMs
      if (now < deadline) return wakeAt(source, deadline)
      giveBack(source, source.write, `no answer in ${writeTimeoutMs}ms`)
    }
    clearTimeout(source.timer)
    if (!source.pending) return
    if (now < source.dueAt) return wakeAt(source, source.dueAt)

    const patch = source.pending
    source.pending = undefined
    source.dueAt = Infinity
    for (const field of Object.keys(patch) as (keyof Patch)[]) {
      source.sentAt[field] = now
    }
    let sent: Promise<void> | undefined
    try {
      sent = source.send(patch)
    } catch (error) {
      sent = Promise.reject(error)
    }
    // A write that was timed out may still settle; by then it is not ours.
    const write: Write = {
      patch,
      startedAt: now,
      settled: Promise.resolve(sent).then(
        () => {
          if (source.write !== write) return
          source.write = undefined
          advance(source)
        },
        (error) => {
          if (source.write !== write) return
          giveBack(source, write, messageOf(error))
          advance(source)
        }
      ),
    }
    source.write = write
    wakeAt(source, now + writeTimeoutMs)
  }

  /** `debounced` is the field whose window holds the patch back; without one it goes out at once. */
  const record = (
    key: string,
    send: Source['send'],
    patch: Patch,
    debounced?: keyof Patch
  ) => {
    let source = sources.get(key)
    if (!source) {
      source = {
        send,
        pending: undefined,
        dueAt: Infinity,
        sentAt: {},
        write: undefined,
        timer: undefined,
      }
      sources.set(key, source)
    }
    source.pending = { ...source.pending, ...patch }
    const sentAt = debounced && source.sentAt[debounced]
    source.dueAt = Math.min(
      source.dueAt,
      sentAt === undefined ? 0 : sentAt + debounceMs
    )
    advance(source)
  }

  const listener = (
    name: string,
    patch: ListenerStatusPatch,
    debounced?: keyof ListenerStatusPatch
  ) =>
    record(
      `listener:${name}`,
      (merged) => store.recordListenerStatus?.(name, merged),
      patch,
      debounced
    )
  const messaging = (
    name: string,
    patch: MessagingStatusPatch,
    debounced: keyof MessagingStatusPatch
  ) =>
    record(
      `messaging:${name}`,
      (merged) => store.recordMessagingStatus?.(name, merged),
      patch,
      debounced
    )

  /** The start a listener's stop or failed teardown belongs to; it is no longer running after this. */
  const endOf = (name: string): ListenerStatusPatch => {
    const startedAt = running.get(name)
    running.delete(name)
    return startedAt ? { startedAt } : {}
  }

  return {
    listenerStarted: (name) => {
      const startedAt = isoNow()
      running.set(name, startedAt)
      listener(name, { state: 'running', startedAt, error: null })
    },
    listenerFired: (name) => {
      // Restates `running`, so a start that was never stored is repaired. Not
      // for a source that fires before its start or after its stop.
      const startedAt = running.get(name)
      listener(
        name,
        {
          lastFiredAt: isoNow(),
          ...(startedAt
            ? { state: 'running' as const, startedAt, error: null }
            : {}),
        },
        'lastFiredAt'
      )
    },
    listenerFailed: (name, error) =>
      listener(name, {
        ...endOf(name),
        state: 'failed',
        error: {
          at: isoNow(),
          message: truncate(messageOf(error), MAX_ERROR_MESSAGE),
        },
      }),
    listenerStopped: (name) =>
      listener(name, { ...endOf(name), state: 'stopped' }),
    messagingVerified: (name) =>
      messaging(name, { verifiedAt: isoNow() }, 'verifiedAt'),
    messageReceived: (name) =>
      messaging(name, { lastMessageAt: isoNow() }, 'lastMessageAt'),
    messagingRejected: (name, reason) =>
      messaging(
        name,
        {
          rejected: {
            at: isoNow(),
            reason: truncate(reason, RUNTIME_STATUS_MAX_REASON),
          },
        },
        'rejected'
      ),
    flush: async () => {
      for (const source of sources.values()) {
        if (!source.pending) continue
        source.dueAt = 0
        advance(source)
      }
      const writes = () =>
        [...sources.values()].flatMap((source) => source.write?.settled ?? [])
      let timer: ReturnType<typeof setTimeout> | undefined
      const deadline = new Promise<'late'>((resolve) => {
        timer = setTimeout(() => resolve('late'), flushTimeoutMs)
        timer.unref?.()
      })
      const settled = (async () => {
        for (let out = writes(); out.length > 0; out = writes()) {
          await Promise.all(out)
        }
        return 'done' as const
      })()
      const outcome = await Promise.race([settled, deadline])
      clearTimeout(timer)
      if (outcome === 'late') {
        warnOnce(
          'flush',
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
