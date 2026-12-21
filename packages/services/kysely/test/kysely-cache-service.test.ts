import {
  CamelCasePlugin,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  SqliteDialect,
  type CompiledQuery,
  type DatabaseConnection,
  type Driver,
} from 'kysely'
import Database from 'better-sqlite3'
import { PGlite } from '@electric-sql/pglite'
import assert from 'node:assert/strict'
import { after, mock, test } from 'node:test'
import type { CacheService } from '@pikku/core/cache'
import { defineServiceTests } from '@pikku/test'
import { SerializePlugin } from '../src/serialize-plugin.js'
import type { KyselyPikkuDB } from '../src/kysely-tables.js'
import { KyselyCacheService } from '../src/kysely-cache-service.js'
import { applyPikkuSchemas, cacheSchema } from '../src/schema/index.js'

const pgliteDriver = (pg: PGlite): Driver => {
  const connection: DatabaseConnection = {
    executeQuery: async <R>(query: CompiledQuery) => {
      const result = await pg.query<R>(query.sql, [...query.parameters])
      return {
        rows: result.rows,
        numAffectedRows:
          result.affectedRows !== undefined
            ? BigInt(result.affectedRows)
            : undefined,
      }
    },
    streamQuery: async function* () {},
  }
  return {
    init: async () => {},
    acquireConnection: async () => connection,
    beginTransaction: async () => void (await pg.exec('BEGIN')),
    commitTransaction: async () => void (await pg.exec('COMMIT')),
    rollbackTransaction: async () => void (await pg.exec('ROLLBACK')),
    releaseConnection: async () => {},
    destroy: async () => {},
  }
}

const sqliteDb = () =>
  new Kysely<KyselyPikkuDB>({
    dialect: new SqliteDialect({ database: new Database(':memory:') }),
    plugins: [new CamelCasePlugin(), new SerializePlugin()],
  })

const pgliteDb = () => {
  const pg = new PGlite()
  return new Kysely<KyselyPikkuDB>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => pgliteDriver(pg),
      createIntrospector: (db) => new PostgresIntrospector(db),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
    plugins: [new CamelCasePlugin(), new SerializePlugin()],
  })
}

const kyselyCache = async (
  db: Kysely<KyselyPikkuDB>,
  options?: ConstructorParameters<typeof KyselyCacheService>[1]
) => {
  await applyPikkuSchemas(db, [cacheSchema])
  const service = new KyselyCacheService(db, options)
  await service.init()
  return service
}

const databases: Record<string, () => Kysely<KyselyPikkuDB>> = {
  sqlite: sqliteDb,
  postgres: pgliteDb,
}

const rows = (db: Kysely<KyselyPikkuDB>) =>
  db.selectFrom('pikkuCache').select('key').execute()

for (const [name, database] of Object.entries(databases)) {
  const created: KyselyCacheService[] = []
  const create = async (now: () => number): Promise<CacheService> => {
    const cache = await kyselyCache(database(), { now })
    created.push(cache)
    return cache
  }
  defineServiceTests({ name, services: { cacheService: create } })
  after(() => Promise.all(created.map((cache) => cache.stop())))

  test(`an expired row reads as a miss and is deleted [${name}]`, async () => {
    let now = 1_000
    const db = database()
    const cache = await kyselyCache(db, { now: () => now })
    await cache.set('k', 'v', { ttl: 60 })
    assert.equal(await cache.get('k'), 'v')
    now = 61_000
    assert.equal(await cache.get('k'), undefined)
    assert.deepEqual(await rows(db), [])
    await cache.stop()
  })

  test(`deleteExpired returns the count and keeps live rows [${name}]`, async () => {
    let now = 1_000
    const db = database()
    const cache = await kyselyCache(db, { now: () => now })
    await cache.set('a', 1, { ttl: 60 })
    await cache.set('b', 1, { ttl: 60 })
    await cache.set('live', 1, { ttl: 3600 })
    now = 61_000
    assert.equal(await cache.deleteExpired(), 2)
    assert.deepEqual(await rows(db), [{ key: 'live' }])
    await cache.stop()
  })

  test(`the sweep trims the rows closest to expiry past maxEntries [${name}]`, async () => {
    const db = database()
    const cache = await kyselyCache(db, {
      sweepIntervalMs: 20,
      maxEntries: 2,
    })
    for (let i = 0; i < 3; i++) {
      await cache.set(`k${i}`, 1, { ttl: 100 + i * 10 })
    }
    await new Promise((r) => setTimeout(r, 120))
    assert.deepEqual((await rows(db)).map((r) => r.key).sort(), ['k1', 'k2'])
    await cache.stop()
  })

  test(`the sweep deletes expired rows on its interval, until stopped [${name}]`, async () => {
    let now = 1_000
    const db = database()
    const cache = await kyselyCache(db, { now: () => now, sweepIntervalMs: 20 })
    await cache.set('k', 1, { ttl: 60 })
    now = 61_000
    await new Promise((r) => setTimeout(r, 120))
    assert.deepEqual(await rows(db), [])

    await cache.stop()
    await cache.set('late', 1, { ttl: 60 })
    now = 200_000
    await new Promise((r) => setTimeout(r, 120))
    assert.deepEqual(await rows(db), [{ key: 'late' }])
  })
}

test('sweepIntervalMs: 0 starts no timer and sweep is public', async () => {
  const setIntervalMock = mock.method(globalThis, 'setInterval')
  try {
    let now = 1_000
    const db = sqliteDb()
    const cache = await kyselyCache(db, { now: () => now, sweepIntervalMs: 0 })
    assert.equal(setIntervalMock.mock.callCount(), 0)
    await cache.set('k', 1, { ttl: 60 })
    now = 61_000
    await cache.sweep()
    assert.deepEqual(await rows(db), [])
    await cache.stop()
  } finally {
    setIntervalMock.mock.restore()
  }
})

test('init works when setInterval returns a number without unref', async () => {
  const setIntervalMock = mock.method(
    globalThis,
    'setInterval',
    (() => 1) as any
  )
  const clearIntervalMock = mock.method(globalThis, 'clearInterval', () => {})
  try {
    const cache = await kyselyCache(sqliteDb())
    assert.equal(setIntervalMock.mock.callCount(), 1)
    await cache.stop()
  } finally {
    setIntervalMock.mock.restore()
    clearIntervalMock.mock.restore()
  }
})

test('the maxEntries trim works past the SQLite variable limit', async () => {
  const db = sqliteDb()
  const cache = await kyselyCache(db, { sweepIntervalMs: 0, maxEntries: 10 })
  const total = 40_010
  for (let i = 0; i < total; i += 5_000) {
    await db
      .insertInto('pikkuCache')
      .values(
        Array.from({ length: Math.min(5_000, total - i) }, (_, j) => ({
          key: `k${i + j}`,
          value: '1',
          expiresAt: 10_000_000_000_000 + i + j,
        }))
      )
      .execute()
  }
  await cache.sweep()
  const left = (await rows(db)).map((r) => r.key)
  assert.deepEqual(
    left.sort(),
    Array.from({ length: 10 }, (_, i) => `k${40_000 + i}`).sort()
  )
  await cache.stop()
})
