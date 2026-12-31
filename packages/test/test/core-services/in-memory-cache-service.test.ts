import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { defineServiceTests } from '../../src/index.js'
import { InMemoryCacheService } from '@pikku/core/cache'

defineServiceTests({
  name: 'in-memory',
  services: { cacheService: async (now) => new InMemoryCacheService({ now }) },
})

describe('InMemoryCacheService', () => {
  test('an entry expires exactly at its ttl', async () => {
    let now = 1_000
    const cache = new InMemoryCacheService({ now: () => now })
    await cache.set('k', 'v', { ttl: 60 })
    now = 60_999
    assert.equal(await cache.get('k'), 'v')
    now = 61_000
    assert.equal(await cache.get('k'), undefined)
  })

  test('evicts the least recently read entry past maxEntries', async () => {
    const cache = new InMemoryCacheService({ maxEntries: 2 })
    await cache.set('a', 1, { ttl: 60 })
    await cache.set('b', 2, { ttl: 60 })
    await cache.get('a')
    await cache.set('c', 3, { ttl: 60 })
    assert.equal(await cache.get('b'), undefined)
    assert.equal(await cache.get('a'), 1)
    assert.equal(await cache.get('c'), 3)
  })

  test('mutating a returned value does not change the stored one', async () => {
    const cache = new InMemoryCacheService()
    await cache.set('k', { list: [1] }, { ttl: 60 })
    ;((await cache.get('k')) as { list: number[] }).list.push(2)
    assert.deepEqual(await cache.get('k'), { list: [1] })
  })
})
