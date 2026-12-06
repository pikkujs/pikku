/**
 * A key-value cache whose entries always expire. Values are JSON: what comes
 * back is what `JSON.parse(JSON.stringify(value))` gives, on every backend.
 *
 * Every ttl is whole seconds, at least {@link CACHE_MIN_TTL_SECONDS}, on every
 * backend: Cloudflare KV cannot expire anything sooner, and a shorter ttl is
 * refused rather than silently lengthened.
 *
 * Declare typed, namespaced caches with `defineCache`; the CLI generates a
 * `TypedCacheService` over this.
 */
export interface CacheService {
  /** The stored value, or `undefined` on a miss (never set, expired, deleted or unreadable). */
  get(key: string): Promise<unknown>
  /** Stores `value` for `ttl` seconds, replacing any value under `key`. */
  set(key: string, value: unknown, options: { ttl: number }): Promise<void>
  /** Removes `key`. No-op when it is absent. */
  del(key: string): Promise<void>
}

/** The shortest ttl any backend accepts, in seconds. */
export const CACHE_MIN_TTL_SECONDS = 60

/** @throws TypeError when `ttl` is not a whole number of seconds of at least {@link CACHE_MIN_TTL_SECONDS}. */
export const assertCacheTtl = (ttl: number): void => {
  if (!Number.isInteger(ttl) || ttl < CACHE_MIN_TTL_SECONDS) {
    throw new TypeError(
      `Cache ttl must be a whole number of seconds, at least ${CACHE_MIN_TTL_SECONDS}, got ${ttl}`
    )
  }
}

/** JSON text for `value`. @throws TypeError for `undefined`, a function or a value JSON cannot hold (a cycle, a BigInt). */
export const encodeCacheValue = (value: unknown): string => {
  let text: string | undefined
  try {
    text = JSON.stringify(value)
  } catch (error) {
    throw new TypeError(
      `Cache value is not JSON: ${error instanceof Error ? error.message : String(error)}`
    )
  }
  if (text === undefined) {
    throw new TypeError('Cache value must be JSON, got undefined or a function')
  }
  return text
}

/** The value in `text`, or `undefined` when it is not valid JSON. A backend treats `undefined` as a miss. */
export const decodeCacheValue = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
