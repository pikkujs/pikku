import type { StandardSchemaV1 } from '@standard-schema/spec'
import { getDurationInMilliseconds } from '../time-utils.js'
import { assertCacheTtl, type CacheService } from './cache-service.js'
import { cacheOf } from './default-cache.js'

export type CacheDefinition<S extends StandardSchemaV1> = {
  /** Namespaces every key: `<prefix>:<key>`. Letters, digits, `.`, `_`, `-`. */
  prefix: string
  /** The shape of a value. A stored value that no longer matches it reads as a miss. */
  schema: S
  /** How long an entry lives: a duration (`'30s'`, `'5min'`, `'1hour'`) or milliseconds. */
  ttl: string | number
}

export type CacheHandle<S extends StandardSchemaV1> = {
  readonly prefix: string
  /** The default TTL in milliseconds. */
  readonly ttl: number
  /** The value under `key`, or `undefined` when it is missing, expired or no longer matches the schema. */
  get(
    cache: CacheService | undefined,
    key: string
  ): Promise<StandardSchemaV1.InferOutput<S> | undefined>
  /** Stores `value`, throwing a `TypeError` when it does not match the schema. */
  set(
    cache: CacheService | undefined,
    key: string,
    value: StandardSchemaV1.InferInput<S>,
    options?: { ttl?: string | number }
  ): Promise<void>
  del(cache: CacheService | undefined, key: string): Promise<void>
}

/**
 * Declares a typed, namespaced cache. Each call takes the `cache` service as
 * its first argument (`undefined` uses an in-process default), so a function
 * destructures `{ cache }` and a deploy knows it needs one.
 *
 * A stored value that no longer matches the schema reads as a miss and is left
 * in place, so changing the type needs no migration: the next `set` overwrites.
 *
 * @example snippet: cache
 */
export const defineCache = <S extends StandardSchemaV1>({
  prefix,
  schema,
  ttl,
}: CacheDefinition<S>): CacheHandle<S> => {
  if (!/^[A-Za-z0-9._-]+$/.test(prefix)) {
    throw new TypeError(
      `Cache prefix '${prefix}' may only hold letters, digits, '.', '_' and '-'`
    )
  }
  const defaultTtl = getDurationInMilliseconds(ttl)
  assertCacheTtl(defaultTtl)

  const keyOf = (key: string): string => {
    if (typeof key !== 'string' || key === '') {
      throw new TypeError(`Cache '${prefix}' keys must be non-empty strings`)
    }
    return `${prefix}:${key}`
  }

  return {
    prefix,
    ttl: defaultTtl,

    async get(cache, key) {
      const stored = await cacheOf(cache).get(keyOf(key))
      if (stored === undefined) return undefined
      const result = await schema['~standard'].validate(stored)
      return result.issues ? undefined : result.value
    },

    async set(cache, key, value, options) {
      const result = await schema['~standard'].validate(value)
      if (result.issues) {
        const [issue] = result.issues
        const path = issue!.path?.map((p) =>
          String(typeof p === 'object' ? p.key : p)
        )
        throw new TypeError(
          `Cache '${prefix}' value does not match its schema: ${issue!.message}${path?.length ? ` (at ${path.join('.')})` : ''}`
        )
      }
      // The input side is stored, so what is read back is always accepted again.
      await cacheOf(cache).set(keyOf(key), value, {
        ttl:
          options?.ttl === undefined
            ? defaultTtl
            : getDurationInMilliseconds(options.ttl),
      })
    },

    async del(cache, key) {
      await cacheOf(cache).del(keyOf(key))
    },
  }
}
