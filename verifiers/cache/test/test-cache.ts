/**
 * Verifies the cache against real generated code and real backends.
 *
 * A function destructures `cache` and reads through a `defineCache` handle.
 * What is worth checking here is what the unit tests replaced: that `pikku`
 * sees the function needs the `cache` service, that the same read-through
 * holds on the default (no service), Kysely over SQLite, and Redis, and that
 * a value whose shape changed reads as a miss.
 *
 * Redis runs when REDIS_URL is set.
 */

import { createConfig, createSingletonServices } from '../src/services.js'
import '../.pikku/pikku-bootstrap.gen.js'

import { fetch } from '@pikku/core/http'
import { defineCache, type CacheService } from '@pikku/core/cache'
import { z } from 'zod'
import { pikkuState } from '@pikku/core/state'
import {
  applyPikkuSchemas,
  cacheSchema,
  KyselyCacheService,
  type KyselyPikkuDB,
} from '@pikku/kysely'
import { RedisCacheService } from '@pikku/redis'
import Database from 'better-sqlite3'
import { Redis } from 'ioredis'
import { CamelCasePlugin, Kysely, SqliteDialect } from 'kysely'
import { loadCount } from '../src/functions.js'

let failed = 0

async function runTest(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn()
    console.log(`  ✓ ${name}`)
  } catch (e: any) {
    failed++
    console.log(`  ✗ ${name}: ${e.message}`)
  }
}

function assertEqual(actual: unknown, expected: unknown, label: string): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
    )
  }
}

const call = async (method: 'GET' | 'DELETE') => {
  const response = await fetch(
    new Request(`http://localhost/items`, { method })
  )
  return response.json() as Promise<{ fromCache?: boolean }>
}

type Backend = {
  name: string
  /** `undefined` is the default: no `cache` service at all. */
  create: () => Promise<CacheService | undefined>
  cleanup?: () => Promise<void>
}

const sqliteBackend = (): Backend => {
  const db = new Kysely<KyselyPikkuDB>({
    dialect: new SqliteDialect({ database: new Database(':memory:') }),
    plugins: [new CamelCasePlugin()],
  })
  let service: KyselyCacheService | undefined
  return {
    name: 'kysely (sqlite)',
    create: async () => {
      await applyPikkuSchemas(db, [cacheSchema])
      service = new KyselyCacheService(db)
      await service.init()
      return service
    },
    cleanup: () => service!.stop(),
  }
}

const redisBackend = (url: string): Backend => {
  const redis = new Redis(url)
  const keyPrefix = `verify-${crypto.randomUUID()}`
  return {
    name: 'redis',
    create: async () => new RedisCacheService(redis, { keyPrefix }),
    cleanup: async () => {
      const keys = await redis.keys(`${keyPrefix}:*`)
      if (keys.length > 0) await redis.del(...keys)
      await redis.quit()
    },
  }
}

async function verifyBackend(backend: Backend): Promise<void> {
  const singleton = pikkuState(null, 'package', 'singletonServices')!
  const cache = await backend.create()
  singleton.cache = cache
  console.log(`\n--- ${backend.name} ---`)
  await call('DELETE')

  await runTest(
    'the first read loads, the second is served from cache',
    async () => {
      const before = loadCount()
      assertEqual((await call('GET')).fromCache, false, 'first read')
      assertEqual((await call('GET')).fromCache, true, 'second read')
      assertEqual(loadCount() - before, 1, 'loads')
    }
  )

  await runTest(
    'deleting the entry makes the next read load again',
    async () => {
      await call('DELETE')
      const before = loadCount()
      assertEqual((await call('GET')).fromCache, false, 'read after delete')
      assertEqual(loadCount() - before, 1, 'loads')
    }
  )

  await runTest('a value of a changed shape reads as a miss', async () => {
    // Another shape under the same prefix, as an older deploy would have written.
    const oldShape = defineCache({
      prefix: 'items',
      schema: z.object({ names: z.string() }),
      ttl: '5min',
    })
    await oldShape.set(cache, 'all', { names: 'not a list' })
    const before = loadCount()
    assertEqual((await call('GET')).fromCache, false, 'read of old shape')
    assertEqual(loadCount() - before, 1, 'loads')
    assertEqual((await call('GET')).fromCache, true, 'read after rewrite')
  })

  await backend.cleanup?.()
}

async function main(): Promise<void> {
  const config = await createConfig()
  await createSingletonServices(config)

  console.log('\nCache Verifier')
  console.log('==============')

  await verifyBackend({
    name: 'default (in-memory)',
    create: async () => undefined,
  })
  await verifyBackend(sqliteBackend())

  const redisUrl = process.env.REDIS_URL
  if (redisUrl) await verifyBackend(redisBackend(redisUrl))
  else console.log('\n--- redis ---\n  skipped: REDIS_URL is not set')

  console.log(failed === 0 ? '\nall passed' : `\n${failed} failed`)
  if (failed > 0) process.exit(1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
