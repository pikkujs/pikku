import { afterEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { pikkuState } from '../../src/pikku-state.js'
import { InMemoryCacheService } from '../../src/cache/in-memory-cache-service.js'
import type { CoreSingletonServices } from '../../src/types/core.types.js'

const register = (services: CoreSingletonServices | undefined) =>
  pikkuState(null, 'package', 'singletonServices', services)

describe('InMemoryCacheService maxEntries', () => {
  afterEach(() => register(undefined))

  test('a set before the services are registered does not lock in the default', async () => {
    register(undefined)
    const cache = new InMemoryCacheService()
    await cache.set('early', 1, { ttl: 60 })

    register({ config: { cache: { maxEntries: 2 } } } as CoreSingletonServices)
    await cache.set('a', 1, { ttl: 60 })
    await cache.set('b', 1, { ttl: 60 })

    assert.equal(await cache.get('early'), undefined)
    assert.equal(await cache.get('a'), 1)
    assert.equal(await cache.get('b'), 1)
  })
})
