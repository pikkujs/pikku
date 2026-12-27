import { describe, test, after } from 'node:test'
import assert from 'node:assert/strict'
import { Redis } from 'ioredis'
import { defineServiceTests } from '@pikku/test'
import { RedisCacheService } from '../src/redis-cache-service.js'

const redisUrl = process.env.REDIS_URL

describe(
  'RedisCacheService',
  { skip: !redisUrl ? 'REDIS_URL not set' : undefined },
  () => {
    const redis = new Redis(redisUrl!, { lazyConnect: true })
    const prefixes: string[] = []
    const create = async () => {
      const keyPrefix = `test-${crypto.randomUUID()}`
      prefixes.push(keyPrefix)
      return new RedisCacheService(redis, { keyPrefix })
    }

    after(async () => {
      for (const prefix of prefixes) {
        const keys = await redis.keys(`${prefix}:*`)
        if (keys.length > 0) await redis.del(...keys)
      }
      await redis.quit()
    })

    defineServiceTests({
      name: 'redis',
      services: {
        cacheService: create,
        cacheServiceOptions: { expiry: false },
      },
    })

    test('the entry is namespaced and carries the ttl', async () => {
      const cache = await create()
      const keyPrefix = prefixes.at(-1)!
      await cache.set('k', 1, { ttl: 90 })
      const ttl = await redis.ttl(`${keyPrefix}:cache:k`)
      assert.ok(ttl > 0 && ttl <= 90)
    })
  }
)
