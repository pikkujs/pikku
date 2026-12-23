import {
  assertCacheTtl,
  decodeCacheValue,
  encodeCacheValue,
  type CacheService,
} from '@pikku/core/cache'
import { Cluster, Redis, type RedisOptions } from 'ioredis'

export interface RedisCacheServiceConfig {
  /** Redis key prefix (default: 'pikku') */
  keyPrefix?: string
}

/**
 * `CacheService` on Redis, one key per entry with the TTL set on it.
 *
 * Eviction is Redis's `maxmemory-policy`, which Pikku does not set. Use
 * `volatile-lru` (or `volatile-ttl`): every cache key has a TTL, so only cache
 * keys are evicted, never the workflow, session or lease keys a shared Redis
 * also holds. `allkeys-lru` is safe only on a Redis dedicated to the cache.
 *
 * Connection errors propagate; the caller decides whether a cache outage is
 * fatal.
 *
 * @example
 * ```typescript
 * const cache = new RedisCacheService(new Redis('redis://localhost:6379'))
 * ```
 */
export class RedisCacheService implements CacheService {
  private redis: Redis | Cluster
  private keyPrefix: string

  /**
   * @param connectionOrConfig - ioredis Redis or Cluster instance, RedisOptions config, or connection string
   */
  constructor(
    connectionOrConfig: Redis | Cluster | RedisOptions | string | undefined,
    config: RedisCacheServiceConfig = {}
  ) {
    if (
      connectionOrConfig instanceof Redis ||
      connectionOrConfig instanceof Cluster
    ) {
      this.redis = connectionOrConfig
    } else if (typeof connectionOrConfig === 'string') {
      this.redis = new Redis(connectionOrConfig)
    } else {
      this.redis = new Redis(connectionOrConfig ?? {})
    }
    this.keyPrefix = config.keyPrefix ?? 'pikku'
  }

  private redisKey(key: string): string {
    return `${this.keyPrefix}:cache:${key}`
  }

  async get(key: string): Promise<unknown> {
    const text = await this.redis.get(this.redisKey(key))
    return text === null ? undefined : decodeCacheValue(text)
  }

  async set(
    key: string,
    value: unknown,
    options: { ttl: number }
  ): Promise<void> {
    assertCacheTtl(options?.ttl)
    await this.redis.set(
      this.redisKey(key),
      encodeCacheValue(value),
      'EX',
      options.ttl
    )
  }

  async del(key: string): Promise<void> {
    await this.redis.del(this.redisKey(key))
  }
}
