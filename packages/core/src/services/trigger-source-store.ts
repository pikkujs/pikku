import type { WebhookSourceState } from '../wirings/trigger/webhook-source.types.js'

/** The kinds of trigger source a provider can be registered for. */
export type TriggerSourceKind = 'webhook'

/**
 * A trigger source as declared in code, before anything is registered with its
 * provider.
 */
export type DeclaredTriggerSource = {
  name: string
  kind: TriggerSourceKind
  /** Where the running app is served and how it labels provider endpoints: what enabling a source registers it with. */
  baseUrl?: string
  labelPrefix?: string
}

/**
 * What was registered with the provider for one declared trigger source.
 * `state` is what the last `setup` returned — provider identifiers only; any
 * secret it issued lives in the credential service.
 */
export type TriggerSourceRow = Required<
  Pick<DeclaredTriggerSource, 'name' | 'kind'>
> & {
  baseUrl: string | null
  labelPrefix: string | null
  /** False once the declaration has gone from code without a teardown: an orphan. */
  declared: boolean
  /** Only an enabled source is registered with its provider or receives events. Off until someone turns it on. */
  enabled: boolean
  status: string | null
  state: WebhookSourceState | null
  /** The last step's instructions or error. */
  detail: string | null
  updatedAt: string | null
}

/** The outcome of a setup or teardown step for a trigger source. */
export type TriggerSourceResult = {
  status: string
  state?: WebhookSourceState | null
  detail?: string | null
}

/** Where an in-process listener source is: set up and subscribed, torn down, or last failed. */
export type ListenerState = 'running' | 'stopped' | 'failed'

/** What the in-process trigger runner last recorded for one `wireTriggerSource` listener. */
export type ListenerStatus = {
  /** The `wireTriggerSource` name. */
  name: string
  /** Whether the source is subscribed now, was torn down cleanly, or last threw. */
  state: ListenerState
  /** When the source last finished setting up; null if it never has. */
  startedAt: string | null
  /** When it last fired, to within the recorder's debounce window. */
  lastFiredAt: string | null
  /** The last throw while starting or tearing down, cleared when it next starts. */
  error: { at: string; message: string } | null
}

/** The fields of a {@link ListenerStatus} one event changes; the rest are kept. */
export type ListenerStatusPatch = Partial<Omit<ListenerStatus, 'name'>>

/** What the messaging runner last recorded for one messaging registration. */
export type MessagingStatus = {
  /** The `wireMessaging` name. */
  name: string
  /** When a platform's `verifyWebhook` handshake last succeeded. */
  verifiedAt: string | null
  /** When a message was last accepted, to within the recorder's debounce window. */
  lastMessageAt: string | null
  /** The last request refused (a bad signature, a failed handshake). */
  rejected: { at: string; reason: string } | null
}

/** The fields of a {@link MessagingStatus} one event changes; the rest are kept. */
export type MessagingStatusPatch = Partial<Omit<MessagingStatus, 'name'>>

/**
 * What each declared trigger source registered with its provider, plus, where
 * the store implements the optional methods, the runtime status of listener
 * sources and messaging.
 *
 * The status methods are optional so a store written before they existed keeps
 * compiling and keeps working: a runner that finds them missing records
 * nothing.
 */
export interface TriggerSourceStore {
  /** Upserts the declared sources, keeping a known address when none is given, and marks the rest undeclared. */
  syncTriggerSources(sources: DeclaredTriggerSource[]): Promise<void>
  listTriggerSources(): Promise<TriggerSourceRow[]>
  getTriggerSource(name: string): Promise<TriggerSourceRow | null>
  recordTriggerSource(name: string, result: TriggerSourceResult): Promise<void>
  setTriggerSourceEnabled(name: string, enabled: boolean): Promise<void>
  deleteTriggerSource(name: string): Promise<void>
  /**
   * Merges `patch` into the listener's row, creating it. A `state` sent with a
   * `startedAt` older than the stored start or error is from a process that has
   * since been replaced: its `state`, `startedAt` and `error` are ignored, so an old
   * process stopping during a rolling restart leaves the new one `running`.
   */
  recordListenerStatus?(name: string, patch: ListenerStatusPatch): Promise<void>
  /** Every listener a runner has recorded, by name. */
  listListenerStatuses?(): Promise<ListenerStatus[]>
  /** Merges `patch` into the registration's row, creating it. Last writer wins across instances. */
  recordMessagingStatus?(
    name: string,
    patch: MessagingStatusPatch
  ): Promise<void>
  /** Every messaging registration a runner has recorded, by name. */
  listMessagingStatuses?(): Promise<MessagingStatus[]>
}

/**
 * A {@link TriggerSourceStore} held in process memory, for development and
 * tests. Registrations are lost on restart.
 *
 * @throws Error from `recordTriggerSource` and `setTriggerSourceEnabled` when
 * the source is unknown
 */
export class InMemoryTriggerSourceStore implements TriggerSourceStore {
  private rows = new Map<string, TriggerSourceRow>()
  private listeners = new Map<string, ListenerStatus>()
  private messaging = new Map<string, MessagingStatus>()

  async syncTriggerSources(sources: DeclaredTriggerSource[]) {
    const names = new Set(sources.map((s) => s.name))
    for (const row of this.rows.values()) {
      row.declared = names.has(row.name)
    }
    for (const { name, kind, baseUrl, labelPrefix } of sources) {
      const row = this.rows.get(name)
      if (row) {
        row.kind = kind
        if (baseUrl !== undefined) row.baseUrl = baseUrl
        if (labelPrefix !== undefined) row.labelPrefix = labelPrefix
        continue
      }
      this.rows.set(name, {
        name,
        kind,
        baseUrl: baseUrl ?? null,
        labelPrefix: labelPrefix ?? null,
        declared: true,
        enabled: false,
        status: null,
        state: null,
        detail: null,
        updatedAt: null,
      })
    }
  }

  async listTriggerSources() {
    return [...this.rows.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((row) => ({ ...row }))
  }

  async getTriggerSource(name: string) {
    const row = this.rows.get(name)
    return row ? { ...row } : null
  }

  async recordTriggerSource(name: string, result: TriggerSourceResult) {
    const row = this.rows.get(name)
    if (!row) throw new Error(`Unknown trigger source: ${name}`)
    row.status = result.status
    if (result.state !== undefined) row.state = result.state
    row.detail = result.detail ?? null
    row.updatedAt = new Date().toISOString()
  }

  async setTriggerSourceEnabled(name: string, enabled: boolean) {
    const row = this.rows.get(name)
    if (!row) throw new Error(`Unknown trigger source: ${name}`)
    row.enabled = enabled
  }

  async deleteTriggerSource(name: string) {
    this.rows.delete(name)
  }

  async recordListenerStatus(name: string, patch: ListenerStatusPatch) {
    const row = this.listeners.get(name) ?? {
      name,
      state: 'stopped' as ListenerState,
      startedAt: null,
      lastFiredAt: null,
      error: null,
    }
    const { state, startedAt, error, ...rest } = patch
    const superseded =
      state &&
      startedAt &&
      [row.startedAt, row.error?.at].some((at) => at && startedAt < at)
    this.listeners.set(name, { ...row, ...(superseded ? rest : patch) })
  }

  async listListenerStatuses() {
    return [...this.listeners.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((row) => ({ ...row }))
  }

  async recordMessagingStatus(name: string, patch: MessagingStatusPatch) {
    const row = this.messaging.get(name) ?? {
      name,
      verifiedAt: null,
      lastMessageAt: null,
      rejected: null,
    }
    this.messaging.set(name, { ...row, ...patch })
  }

  async listMessagingStatuses() {
    return [...this.messaging.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((row) => ({ ...row }))
  }
}
