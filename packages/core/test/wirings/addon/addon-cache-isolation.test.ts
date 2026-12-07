import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import type { StandardSchemaV1 } from '@standard-schema/spec'

import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import { getOrCreatePackageSingletonServices } from '../../../src/wirings/addon/addon-runner.js'
import { wireAddon } from '../../../src/wirings/addon/wire-addon.js'
import { InMemoryCacheService } from '../../../src/cache/in-memory-cache-service.js'
import type { CacheService } from '../../../src/cache/cache-service.js'
import { TypedCacheService } from '../../../src/services/typed-cache-service.js'
import type { CoreSingletonServices } from '../../../src/types/core.types.js'

const text: StandardSchemaV1<string, string> = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate: (value) =>
      typeof value === 'string'
        ? { value }
        : { issues: [{ message: 'not a string' }] },
  },
}

type Map = { items: { input: string; output: string } }
const META = { items: { ttl: 60, schema: () => text } }

/** What an addon's generated TypedCacheService does with the cache it is handed. */
const typed = (cache: CacheService | TypedCacheService<any>) =>
  new TypedCacheService<Map>(cache, META)

const register = (packageName: string, requires: string[]) => {
  pikkuState(packageName, 'package', 'factories', {
    createSingletonServices: (async (_config: unknown, parent: any) => ({
      ...parent,
      cacheSeenByAddon: parent.cache,
    })) as never,
  })
  pikkuState(packageName, 'package', 'requiredParentServices', requires)
}

const cacheHandedTo = async (
  namespace: string,
  hostCache: TypedCacheService<Map>
): Promise<CacheService> => {
  const cfg = pikkuState(null, 'addons', 'packages').get(namespace)!
  const services = (await getOrCreatePackageSingletonServices(
    cfg.package,
    {
      config: {},
      logger: { debug() {}, info() {}, warn() {}, error() {} },
      cache: hostCache,
    } as unknown as CoreSingletonServices,
    { namespace, ...cfg } as never
  )) as any
  return services.cacheSeenByAddon
}

describe('each addon that uses a cache gets the backend under its own namespace', () => {
  let backend: InMemoryCacheService
  let host: TypedCacheService<Map>

  beforeEach(() => {
    resetPikkuState()
    backend = new InMemoryCacheService({ maxEntries: 100 })
    host = typed(backend)
  })

  test('two addons and the host on one prefix do not share entries', async () => {
    register('@addon/a', ['cache'])
    register('@addon/b', ['cache'])
    wireAddon({ name: 'one', package: '@addon/a' })
    wireAddon({ name: 'two', package: '@addon/b' })
    const one = typed(await cacheHandedTo('one', host))
    const two = typed(await cacheHandedTo('two', host))

    await host.set('items', 'all', 'host')
    await one.set('items', 'all', 'one')
    await two.set('items', 'all', 'two')

    assert.equal(await host.get('items', 'all'), 'host')
    assert.equal(await one.get('items', 'all'), 'one')
    assert.equal(await two.get('items', 'all'), 'two')
    assert.equal(await backend.get('one:items:all'), 'one')
    assert.equal(await backend.get('two:items:all'), 'two')

    await one.del('items', 'all')
    assert.equal(await host.get('items', 'all'), 'host')
    assert.equal(await two.get('items', 'all'), 'two')
  })

  test('an addon that does not use a cache is handed the host cache untouched', async () => {
    register('@addon/plain', [])
    wireAddon({ name: 'plain', package: '@addon/plain' })
    assert.equal(await cacheHandedTo('plain', host), host)
  })
})
