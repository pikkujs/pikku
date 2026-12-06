import {
  assertCacheTtl,
  decodeCacheValue,
  encodeCacheValue,
  type CacheService,
} from './cache-service.js'
import { resolveCacheMaxEntries } from './cache-max-entries.js'

/**
 * Keeps entries in this process only: they are lost on restart and not shared
 * between instances. Evicts the least recently used entry past `maxEntries`.
 *
 * Entries are stored as JSON text, so a caller mutating a returned value cannot
 * change the cache, and a `Date` comes back a string as it does on every other
 * backend.
 */
export class InMemoryCacheService implements CacheService {
  // Map order is the LRU order: the first key is the least recently used.
  private entries = new Map<string, { text: string; expiresAt: number }>()
  private maxEntries?: number
  private now: () => number

  constructor(options: { maxEntries?: number; now?: () => number } = {}) {
    this.maxEntries = options.maxEntries
    this.now = options.now ?? Date.now
  }

  async get(key: string): Promise<unknown> {
    const entry = this.entries.get(key)
    if (!entry) return undefined
    this.entries.delete(key)
    if (entry.expiresAt <= this.now()) return undefined
    this.entries.set(key, entry)
    return decodeCacheValue(entry.text)
  }

  async set(
    key: string,
    value: unknown,
    options: { ttl: number }
  ): Promise<void> {
    assertCacheTtl(options?.ttl)
    const text = encodeCacheValue(value)
    this.entries.delete(key)
    this.entries.set(key, { text, expiresAt: this.now() + options.ttl * 1000 })
    const max = this.maxEntries ?? (await this.resolveMaxEntries())
    while (this.entries.size > max) {
      this.entries.delete(this.entries.keys().next().value as string)
    }
  }

  /** Kept only once it is final, so a set before registration does not lock in the default. */
  private async resolveMaxEntries(): Promise<number> {
    const { max, final } = await resolveCacheMaxEntries()
    if (final) this.maxEntries = max
    return max
  }

  async del(key: string): Promise<void> {
    this.entries.delete(key)
  }
}
