import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import type { CacheService } from '@pikku/core/cache'

const HOUR = 60 * 60

export interface CacheServiceTestOptions {
  /** The backend reads its clock from the `now` it is created with, so expiry can be tested by moving it. Default true. */
  expiry?: boolean
}

/**
 * Conformance suite for `CacheService`. Each test gets a fresh service, built
 * with a clock (milliseconds) the suite moves to test expiry without waiting.
 */
export const defineCacheServiceTests = (
  name: string,
  createWithClock: (now: () => number) => Promise<CacheService>,
  options: CacheServiceTestOptions = {}
): void => {
  let clock = Date.now()
  const create = () => createWithClock(() => clock)

  describe(`CacheService [${name}]`, () => {
    test('a miss is undefined', async () => {
      const cache = await create()
      assert.equal(await cache.get('missing'), undefined)
    })

    test('round-trips JSON values', async () => {
      const cache = await create()
      const values: Record<string, unknown> = {
        object: { a: 1, nested: { b: [1, 'two', null] } },
        array: [1, 2, 3],
        number: 42,
        string: 'abc',
        empty: '',
        zero: 0,
        no: false,
        nothing: null,
      }
      for (const [key, value] of Object.entries(values)) {
        await cache.set(key, value, { ttl: HOUR })
      }
      for (const [key, value] of Object.entries(values)) {
        assert.deepEqual(await cache.get(key), value, key)
      }
    })

    test('a Date comes back as an ISO string', async () => {
      const cache = await create()
      const date = new Date('2026-01-02T03:04:05.000Z')
      await cache.set('date', { date }, { ttl: HOUR })
      assert.deepEqual(await cache.get('date'), { date: date.toISOString() })
    })

    test('set overwrites', async () => {
      const cache = await create()
      await cache.set('k', 'one', { ttl: HOUR })
      await cache.set('k', 'two', { ttl: HOUR })
      assert.equal(await cache.get('k'), 'two')
    })

    test('del removes, and deleting a missing key is a no-op', async () => {
      const cache = await create()
      await cache.set('k', 1, { ttl: HOUR })
      await cache.del('k')
      assert.equal(await cache.get('k'), undefined)
      await cache.del('k')
    })

    test('keys are independent', async () => {
      const cache = await create()
      await cache.set('a', 1, { ttl: HOUR })
      await cache.set('b', 2, { ttl: HOUR })
      await cache.del('a')
      assert.equal(await cache.get('b'), 2)
    })

    test('a ttl that is not a whole number of seconds throws', async () => {
      const cache = await create()
      for (const ttl of [0, -1, 90.5, Number.NaN, Number.POSITIVE_INFINITY]) {
        await assert.rejects(() => cache.set('k', 1, { ttl }), TypeError)
      }
      assert.equal(await cache.get('k'), undefined)
    })

    test('a ttl under 60 seconds is refused, not rounded up', async () => {
      const cache = await create()
      await assert.rejects(() => cache.set('k', 1, { ttl: 59 }), TypeError)
      assert.equal(await cache.get('k'), undefined)
      await cache.set('k', 1, { ttl: 60 })
      assert.equal(await cache.get('k'), 1)
    })

    test('a set without a ttl names the typed service it was meant for', async () => {
      const cache = await create()
      await assert.rejects(
        () => cache.set('items', 'all', [1] as never),
        /TypedCacheService/
      )
    })

    test('a value JSON cannot hold throws', async () => {
      const cache = await create()
      await assert.rejects(
        () => cache.set('k', undefined, { ttl: HOUR }),
        TypeError
      )
    })

    if (options.expiry !== false) {
      test('an entry is gone after its ttl', async () => {
        const cache = await create()
        await cache.set('short', 1, { ttl: 60 })
        await cache.set('long', 1, { ttl: HOUR })
        clock += 59_999
        assert.equal(await cache.get('short'), 1)
        clock += 1
        assert.equal(await cache.get('short'), undefined)
        assert.equal(await cache.get('long'), 1)
      })
    }
  })
}
