import type { KVNamespace } from '@cloudflare/workers-types'
import {
  assertCacheTtl,
  decodeCacheValue,
  encodeCacheValue,
  type CacheService,
} from '@pikku/core/cache'

/**
 * `CacheService` on a Workers KV namespace, which expires entries itself.
 *
 * KV's minimum TTL is 60 seconds, so a shorter `ttl` is rounded up to it.
 * KV is eventually consistent: another location can read an old value, or a
 * deleted key, for up to about 60 seconds. It allows about one write per second
 * per key, keys up to 512 bytes and values up to 25 MiB. Keys are namespaced
 * with `keyPrefix`, so the binding can be shared (the `browser` service uses
 * it too).
 */
export class CloudflareKVCacheService implements CacheService {
  private keyPrefix: string

  constructor(
    private kv: KVNamespace,
    options: { keyPrefix?: string } = {}
  ) {
    this.keyPrefix = options.keyPrefix ?? 'cache'
  }

  private kvKey(key: string): string {
    return `${this.keyPrefix}:${key}`
  }

  async get(key: string): Promise<unknown> {
    const text = await this.kv.get(this.kvKey(key), 'text')
    return text === null ? undefined : decodeCacheValue(text)
  }

  async set(
    key: string,
    value: unknown,
    options: { ttl: number }
  ): Promise<void> {
    assertCacheTtl(options.ttl)
    await this.kv.put(this.kvKey(key), encodeCacheValue(value), {
      expirationTtl: Math.max(60, Math.ceil(options.ttl / 1000)),
    })
  }

  async del(key: string): Promise<void> {
    await this.kv.delete(this.kvKey(key))
  }
}
