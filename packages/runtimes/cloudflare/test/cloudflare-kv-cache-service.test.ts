import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { KVNamespace } from '@cloudflare/workers-types'
import { defineServiceTests } from '@pikku/test'
import { CloudflareKVCacheService } from '../src/cloudflare-kv-cache-service.js'

/** The three calls the service makes, over a map. */
const fakeKV = () => {
  const store = new Map<string, string>()
  const puts: { key: string; options: unknown }[] = []
  const kv = {
    get: async (key: string) => store.get(key) ?? null,
    put: async (key: string, value: string, options: unknown) => {
      puts.push({ key, options })
      store.set(key, value)
    },
    delete: async (key: string) => void store.delete(key),
  } as unknown as KVNamespace
  return { kv, puts }
}

defineServiceTests({
  name: 'cloudflare-kv',
  services: {
    cacheService: async () => new CloudflareKVCacheService(fakeKV().kv),
    cacheServiceOptions: { expiry: false },
  },
})

test('a ttl is rounded up to KV seconds, with a 60 second minimum', async () => {
  const { kv, puts } = fakeKV()
  const cache = new CloudflareKVCacheService(kv)
  await cache.set('short', 1, { ttl: 1_500 })
  await cache.set('long', 1, { ttl: 90_500 })
  assert.deepEqual(
    puts.map((p) => p.options),
    [{ expirationTtl: 60 }, { expirationTtl: 91 }]
  )
})

test('keys carry the prefix', async () => {
  const { kv, puts } = fakeKV()
  await new CloudflareKVCacheService(kv).set('k', 1, { ttl: 1000 })
  await new CloudflareKVCacheService(kv, { keyPrefix: 'x' }).set('k', 1, {
    ttl: 1000,
  })
  assert.deepEqual(
    puts.map((p) => p.key),
    ['cache:k', 'x:k']
  )
})
