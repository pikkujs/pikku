import {
  assertCacheTtl,
  decodeCacheValue,
  encodeCacheValue,
  type CacheService,
} from './cache-service.js'

/**
 * Keeps entries in this process only: they are lost on restart and not shared
 * between instances. Evicts the least recently used entry past `maxEntries`.
 * The capacity is a non-negative safe integer. Zero retains no entries.
 *
 * Entries are stored as JSON text, so a caller mutating a returned value cannot
 * change the cache, and a `Date` comes back a string as it does on every other
 * backend.
 */
export class InMemoryCacheService implements CacheService {
  // Map order is the LRU order: the first key is the least recently used.
  private entries = new Map<string, { text: string; expiresAt: number }>()
  private maxEntries: number
  private now: () => number

  constructor(options: { maxEntries?: number; now?: () => number } = {}) {
    this.maxEntries = options.maxEntries ?? 10_000
    if (!Number.isSafeInteger(this.maxEntries) || this.maxEntries < 0) {
      throw new RangeError(
        'Cache maxEntries must be a non-negative safe integer'
      )
    }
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
    while (this.entries.size > this.maxEntries) {
      this.entries.delete(this.entries.keys().next().value as string)
    }
  }

  async del(key: string): Promise<void> {
    this.entries.delete(key)
  }
}
