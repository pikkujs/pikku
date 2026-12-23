import type {
  ChannelCheckpoint,
  ChannelResumptionStore,
} from '../channel-store.js'
import type { CoreChannel } from '../channel.types.js'
import type { StoredSubscription } from '../event-hub/event-hub.types.js'
import { parseDurationString } from '../../../time-utils.js'

export const resumeTiming = (
  config: CoreChannel<unknown, string>['resume']
) => {
  const values = typeof config === 'object' ? config : {}
  const timeout = parseDurationString(values.timeout ?? '30s')
  const heartbeat = parseDurationString(values.heartbeat ?? '10s')
  if (!(heartbeat > 0 && heartbeat < timeout && timeout <= 2147483647)) {
    throw new Error(
      'Channel resume requires 0 < heartbeat < timeout <= 2147483647ms'
    )
  }
  return { timeout, heartbeat }
}

export type Subscription = Omit<StoredSubscription, 'session'> & {
  topic: string
}
type SavedChannel = {
  binding: string
  resumeKeyHash: string
  lastHeartbeat: number
  timeout: number
  state?: unknown
  subscriptions: Subscription[]
}

export class MemoryResumptions implements ChannelResumptionStore {
  private records = new Map<string, ChannelCheckpoint>()
  async read(id: string) {
    return this.records.get(id)
  }
  async swap(
    id: string,
    expected: string | null,
    next: ChannelCheckpoint | null
  ) {
    const current = this.records.get(id)
    if ((current?.version ?? null) !== expected) return false
    if (next) this.records.set(id, next)
    else this.records.delete(id)
    return true
  }
}

const localStores = new WeakMap<object, MemoryResumptions>()
export function localResumptions(host: object) {
  let records = localStores.get(host)
  if (!records) {
    records = new MemoryResumptions()
    localStores.set(host, records)
  }
  return records
}

export async function digest(value: string) {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value)
  )
  return Array.from(new Uint8Array(bytes), (n) =>
    n.toString(16).padStart(2, '0')
  ).join('')
}

export class Continuation {
  private version: string | null = null
  private tail = Promise.resolve()
  private constructor(
    private store: ChannelResumptionStore,
    readonly id: string,
    readonly saved: SavedChannel
  ) {}

  static async open(
    store: ChannelResumptionStore,
    freshId: string,
    timeout: number,
    binding: string,
    key?: string
  ) {
    const secret = crypto.randomUUID() + crypto.randomUUID()
    const resumeKeyHash = await digest(secret)
    const now = Date.now()
    const [id, proof] = key?.split('.') ?? []
    if (
      id &&
      proof &&
      key === id + '.' + proof &&
      /^[a-zA-Z0-9_-]{1,128}$/.test(id)
    ) {
      // A heartbeat may have advanced the version while a valid key was being claimed.
      for (let attempt = 0; attempt < 3; attempt++) {
        const row = await store.read(id)
        if (!row || row.expiresAt <= Date.now()) break
        const prior: SavedChannel = JSON.parse(row.payload)
        if (
          prior.binding === binding &&
          prior.lastHeartbeat + Math.min(timeout, prior.timeout) > Date.now() &&
          prior.resumeKeyHash === (await digest(proof))
        ) {
          const link = new Continuation(store, id, {
            ...prior,
            resumeKeyHash,
            timeout,
            lastHeartbeat: now,
          })
          link.version = row.version
          if (await link.write())
            return { link, key: id + '.' + secret, resumed: true }
        } else break
      }
    }
    const link = new Continuation(store, freshId, {
      binding,
      resumeKeyHash,
      lastHeartbeat: now,
      timeout,
      subscriptions: [],
    })
    if (!(await link.write())) throw new Error('Channel ID already active')
    return { link, key: freshId + '.' + secret, resumed: false }
  }

  private serialized<T>(fn: () => Promise<T>) {
    const next = this.tail.then(fn)
    this.tail = next.then(
      () => {},
      () => {}
    )
    return next
  }

  private async write(saved = this.saved) {
    const next = {
      version: crypto.randomUUID(),
      payload: JSON.stringify(saved),
      // knowledge: decisions/internals/a-channel-resumes-with-a-single-use-key.md
      expiresAt: Date.now() + 2 * saved.timeout,
    }
    if (!(await this.store.swap(this.id, this.version, next))) return false
    this.version = next.version
    return true
  }

  current() {
    return this.serialized(async () => {
      const row = await this.store.read(this.id)
      return !!row && row.version === this.version && row.expiresAt > Date.now()
    })
  }

  save(
    changes: Partial<
      Pick<SavedChannel, 'state' | 'subscriptions' | 'lastHeartbeat'>
    >
  ) {
    return this.serialized(async () => {
      if (!(await this.write({ ...this.saved, ...changes })))
        throw new Error('Channel continuation superseded')
      Object.assign(this.saved, changes)
    })
  }

  remove() {
    return this.serialized(async () => {
      if (!this.version) return false
      return this.store.swap(this.id, this.version, null)
    })
  }
}
