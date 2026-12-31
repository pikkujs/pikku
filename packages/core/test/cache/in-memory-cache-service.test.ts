import assert from 'node:assert/strict'
import { test } from 'node:test'
import { InMemoryCacheService } from '../../src/cache/in-memory-cache-service.js'

test('invalid cache capacities fail at construction', () => {
  for (const maxEntries of [
    -1,
    0.5,
    NaN,
    Infinity,
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    assert.throws(() => new InMemoryCacheService({ maxEntries }), {
      name: 'RangeError',
      message: /maxEntries/,
    })
  }
})

test('zero capacity keeps no entries', async () => {
  const cache = new InMemoryCacheService({ maxEntries: 0 })
  await cache.set('note', 'one', { ttl: 60 })
  assert.equal(await cache.get('note'), undefined)
})
