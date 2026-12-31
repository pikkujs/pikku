import type { StandardSchemaV1 } from '@standard-schema/spec'
import { pikkuAtomicFunc } from '@pikku/core/services'

type Hit = {
  /** The caller's window: one key that expires when the window ends. */
  window: string
  /** The day's refusals: one key for every scope and hour of that day. */
  refused: string
  /** The hour and scope a refusal is added to. */
  total: string
  limit: number
  windowMs: number
  keepMs: number
}
type HitResult = { allowed: boolean; count: number; retryAfterMs: number }

// The service checks the limit and window itself and builds everything else,
// so there is nothing here for a schema to add on every call.
const trusted = <T>(): StandardSchemaV1<T, T> => ({
  '~standard': {
    version: 1,
    vendor: 'pikku',
    validate: (value) => ({ value: value as T }),
  },
})
const hit = trusted<Hit>()
const result = trusted<HitResult>()

/**
 * `rate-limit.atomic.compiled.ts` is this function compiled. The CLI's
 * `redis-rate-limit-atomic.test.ts` fails, and prints the new body, when the
 * two differ.
 */
export const hitRateLimit = pikkuAtomicFunc({
  name: 'Hit rate limit',
  description: 'Admit a hit while the window has room, or total the refusal.',
  input: hit,
  output: result,
  func: async (store, { window, refused, total, limit, windowMs, keepMs }) => {
    const count = await store.get(window, 'count')
    const left = await store.remaining(window)
    // No window, or one that something else left without its expiry.
    if (left === 0) {
      await store.increment(window, 'count', 1 - count)
      await store.expire(window, windowMs)
      return { allowed: true, count: 1, retryAfterMs: windowMs }
    }
    if (count >= limit) {
      await store.increment(refused, total, 1)
      await store.expire(refused, keepMs)
      return { allowed: false, count: count, retryAfterMs: left }
    }
    await store.increment(window, 'count', 1)
    return { allowed: true, count: count + 1, retryAfterMs: left }
  },
})
