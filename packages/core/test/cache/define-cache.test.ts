import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import type { StandardSchemaV1 } from '@standard-schema/spec'
import { defineCache } from '../../src/cache/define-cache.js'
import { InMemoryCacheService } from '../../src/cache/in-memory-cache-service.js'

/** A Standard Schema for `{ name: string }` that defaults a missing name and uppercases on read. */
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

const names = () =>
  defineCache({ prefix: 'names', schema: nameSchema, ttl: '5min' })

describe('defineCache', () => {
  test('round-trips a value, applying the schema output on get', async () => {
    const cache = new InMemoryCacheService()
    await names().set(cache, 'a', { name: 'ada' })
    assert.deepEqual(await names().get(cache, 'a'), { name: 'ADA' })
  })

  test('namespaces keys with the prefix', async () => {
    const cache = new InMemoryCacheService()
    await names().set(cache, 'a', { name: 'ada' })
    assert.deepEqual(await cache.get('names:a'), { name: 'ada' })
    await names().del(cache, 'a')
    assert.equal(await cache.get('names:a'), undefined)
  })

  test('a bad prefix, ttl or key throws', async () => {
    assert.throws(() =>
      defineCache({ prefix: 'a b', schema: nameSchema, ttl: 1 })
    )
    assert.throws(() =>
      defineCache({ prefix: 'a', schema: nameSchema, ttl: 0 })
    )
    assert.throws(() =>
      defineCache({ prefix: 'a', schema: nameSchema, ttl: 'soon' })
    )
    await assert.rejects(
      () => names().get(new InMemoryCacheService(), ''),
      TypeError
    )
  })

  test('set throws on a value that fails the schema, and writes nothing', async () => {
    const cache = new InMemoryCacheService()
    await assert.rejects(
      () => names().set(cache, 'a', { name: 1 } as never),
      /names.*name must be a string.*name/
    )
    assert.equal(await cache.get('names:a'), undefined)
  })

  test('a stored value that fails the schema reads as a miss and stays', async () => {
    const cache = new InMemoryCacheService()
    await cache.set('names:a', { name: 42 }, { ttl: 1000 })
    assert.equal(await names().get(cache, 'a'), undefined)
    assert.deepEqual(await cache.get('names:a'), { name: 42 })
  })

  test('a per-call ttl overrides the default', async () => {
    let now = 0
    const cache = new InMemoryCacheService({ now: () => now })
    await names().set(cache, 'a', { name: 'ada' }, { ttl: '1s' })
    await names().set(cache, 'b', { name: 'bob' })
    now = 1000
    assert.equal(await names().get(cache, 'a'), undefined)
    assert.deepEqual(await names().get(cache, 'b'), { name: 'BOB' })
  })

  test('an undefined cache uses the process default', async () => {
    await names().set(undefined, 'shared', { name: 'ada' })
    assert.deepEqual(await names().get(undefined, 'shared'), { name: 'ADA' })
    await names().del(undefined, 'shared')
  })
})
