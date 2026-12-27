import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import type { StandardSchemaV1 } from '@standard-schema/spec'
import { TypedCacheService } from '../../src/services/typed-cache-service.js'
import { InMemoryCacheService } from '../../src/cache/in-memory-cache-service.js'

/** A Standard Schema for `{ name: string }` that uppercases on read. */
const nameSchema: StandardSchemaV1<{ name: string }, { name: string }> = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate: (value) => {
      const name = (value as { name?: unknown } | null)?.name
      return typeof name === 'string'
        ? { value: { name: name.toUpperCase() } }
        : { issues: [{ message: 'name must be a string', path: ['name'] }] }
    },
  },
}

type Map = {
  names: { input: { name: string }; output: { name: string } }
  dates: { input: string; output: Date }
}

/** A transforming schema: an ISO string in, a `Date` out. */
const dateSchema: StandardSchemaV1<string, Date> = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate: (value) =>
      typeof value === 'string' && !Number.isNaN(Date.parse(value))
        ? { value: new Date(value) }
        : { issues: [{ message: 'not an ISO date' }] },
  },
}

const typed = (backend = new InMemoryCacheService()) => ({
  backend,
  cache: new TypedCacheService<Map>(backend, {
    names: { ttl: 300, schema: () => nameSchema },
    dates: { ttl: 60, schema: () => dateSchema },
  }),
})

describe('TypedCacheService', () => {
  test('round-trips a value, applying the schema output on get', async () => {
    const { cache } = typed()
    await cache.set('names', 'a', { name: 'ada' })
    assert.deepEqual(await cache.get('names', 'a'), { name: 'ADA' })
  })

  test('namespaces keys with the prefix and stores the input side', async () => {
    const { backend, cache } = typed()
    await cache.set('names', 'a', { name: 'ada' })
    assert.deepEqual(await backend.get('names:a'), { name: 'ada' })
    await cache.del('names', 'a')
    assert.equal(await backend.get('names:a'), undefined)
  })

  test('set takes the input side and get returns the output side', async () => {
    const { backend, cache } = typed()
    await cache.set('dates', 'd', '2026-01-02T03:04:05.000Z')
    assert.equal(await backend.get('dates:d'), '2026-01-02T03:04:05.000Z')
    const read = await cache.get('dates', 'd')
    assert.ok(read instanceof Date)
    assert.equal(read.toISOString(), '2026-01-02T03:04:05.000Z')
  })

  test('set uses the declared ttl', async () => {
    let now = 0
    const { cache } = typed(new InMemoryCacheService({ now: () => now }))
    await cache.set('names', 'a', { name: 'ada' })
    now = 299_999
    assert.deepEqual(await cache.get('names', 'a'), { name: 'ADA' })
    now = 300_000
    assert.equal(await cache.get('names', 'a'), undefined)
  })

  test('set throws on a value that fails the schema, and writes nothing', async () => {
    const { backend, cache } = typed()
    await assert.rejects(
      () => cache.set('names', 'a', { name: 1 } as never),
      /names.*name must be a string.*name/
    )
    assert.equal(await backend.get('names:a'), undefined)
  })

  test('a stored value that fails the schema reads as a miss and stays', async () => {
    const { backend, cache } = typed()
    await backend.set('names:a', { name: 42 }, { ttl: 60 })
    assert.equal(await cache.get('names', 'a'), undefined)
    assert.deepEqual(await backend.get('names:a'), { name: 42 })
  })

  test('an undeclared prefix or an empty key throws', async () => {
    const { cache } = typed()
    await assert.rejects(
      () => cache.get('other' as 'names', 'a'),
      /not declared/
    )
    await assert.rejects(() => cache.get('names', ''), TypeError)
  })

  test('wrapping a typed service wraps its backend, not the typed one', async () => {
    const { backend, cache } = typed()
    const again = new TypedCacheService<Map>(cache, {
      names: { ttl: 300, schema: () => nameSchema },
      dates: { ttl: 60, schema: () => dateSchema },
    })
    await again.set('names', 'a', { name: 'ada' })
    assert.deepEqual(await backend.get('names:a'), { name: 'ada' })
  })
})
