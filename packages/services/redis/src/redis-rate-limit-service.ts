import {
  assertRateLimitArgs,
  RATE_LIMIT_REFUSAL_DAYS,
  type AtomicStoreService,
  type RateLimitRefusals,
  type RateLimitResult,
  type RateLimitService,
} from '@pikku/core/services'
import { Cluster, Redis, type RedisOptions } from 'ioredis'
import { hitRateLimit } from './rate-limit.atomic.js'
import { atomicFunctions } from './rate-limit.atomic.compiled.js'
import { clusterSend, createValkeyAtomicStore } from './valkey-atomic-store.js'

const HOUR_MS = 60 * 60_000
const DAY_MS = 24 * HOUR_MS
const KEEP_MS = RATE_LIMIT_REFUSAL_DAYS * DAY_MS

export interface RedisRateLimitServiceConfig {
  /** Redis key prefix (default: 'pikku') */
  keyPrefix?: string
}

/**
 * `RateLimitService` on Valkey, or Redis 7 and later. One atomic function
 * counts, compares and totals a refusal, so concurrent hits never admit more
 * than the limit. Counts are shared by every process using the same server and
 * survive their restarts.
 *
 * On a cluster every key of one `keyPrefix` shares a hash slot, which the
 * atomic function requires.
 *
 * @example
 * ```typescript
 * const redis = new Redis('redis://localhost:6379')
 * const rateLimitService = new RedisRateLimitService(redis)
 * ```
 */
export class RedisRateLimitService implements RateLimitService {
  private redis: Redis | Cluster
  private prefix: string
  private store?: Promise<AtomicStoreService>

  /**
   * @param connectionOrConfig - ioredis Redis or Cluster instance, RedisOptions config, or connection string
   */
  constructor(
    connectionOrConfig: Redis | Cluster | RedisOptions | string | undefined,
    config: RedisRateLimitServiceConfig = {}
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
    const keyPrefix = config.keyPrefix ?? 'pikku'
    // First as it is, for a login limited to it, then as the cluster's hash tag.
    this.prefix = `${keyPrefix}:{${keyPrefix}:rate-limit}`
  }

  async hit(
    key: string,
    limit: number,
    windowMs: number,
    scope = ''
  ): Promise<RateLimitResult> {
    assertRateLimitArgs(limit, windowMs)
    const now = Date.now()
    const store = await this.open()
    const { allowed, count, retryAfterMs } = await store.run(hitRateLimit, {
      // Valkey's JSON reader refuses half a surrogate pair.
      window: `window:${key}`.toWellFormed(),
      refused: `refused:${Math.floor(now / DAY_MS)}`,
      total: `${Math.floor((now % DAY_MS) / HOUR_MS)}:${scope}`.toWellFormed(),
      limit,
      windowMs,
      keepMs: KEEP_MS,
    })
    return {
      allowed,
      count,
      limit,
      resetAt: new Date(Date.now() + retryAfterMs),
      retryAfterMs,
    }
  }

  async refusals({ since }: { since: number }): Promise<RateLimitRefusals[]> {
    const now = Date.now()
    const today = Math.floor(now / DAY_MS)
    const first = Math.max(
      Math.floor(since / DAY_MS),
      today - RATE_LIMIT_REFUSAL_DAYS
    )
    const days = Array.from(
      { length: Math.max(0, today - first + 1) },
      (_, i) => first + i
    )
    const totals = await Promise.all(
      days.map(async (day) => {
        const fields = await this.redis.hgetall(`${this.prefix}:refused:${day}`)
        return Object.entries(fields).map(([field, count]) => {
          const split = field.indexOf(':')
          return {
            scope: field.slice(split + 1),
            hour: day * DAY_MS + Number(field.slice(0, split)) * HOUR_MS,
            count: Number(count),
          }
        })
      })
    )
    return totals
      .flat()
      .filter(({ scope, hour }) => scope && hour + HOUR_MS > since)
      .sort((a, b) => a.hour - b.hour)
  }

  /** Installs the function on first use, and tries again after a failure. */
  private open(): Promise<AtomicStoreService> {
    const { redis } = this
    this.store ??= createValkeyAtomicStore(
      redis instanceof Cluster
        ? clusterSend(redis)
        : (command, args) => redis.call(command, ...args),
      atomicFunctions,
      this.prefix
    ).catch((error: unknown) => {
      this.store = undefined
      throw error
    })
    return this.store
  }
}
