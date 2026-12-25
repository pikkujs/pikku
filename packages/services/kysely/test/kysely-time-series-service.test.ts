import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import Database from 'better-sqlite3'
import {
  CamelCasePlugin,
  Kysely,
  sql,
  SqliteDialect,
  type CompiledQuery,
} from 'kysely'
import { PostgresJSDialect } from 'kysely-postgres-js'
import postgres from 'postgres'
import type { TimeSeriesKey } from '@pikku/core/time-series'
import { defineServiceTests } from '@pikku/test'
import { KyselyTimeSeriesService } from '../src/kysely-time-series-service.js'
import type { KyselyPikkuDB } from '../src/kysely-tables.js'
import { SerializePlugin } from '../src/serialize-plugin.js'
import {
  applyPikkuSchemas,
  requiredPikkuSchemas,
  timeSeriesSchema,
} from '../src/schema/index.js'
import { pgliteDb, sqliteDb } from './service-databases.js'

type DB = Kysely<KyselyPikkuDB>

const key: TimeSeriesKey = { name: 'health', scope: 'ada', series: 'pulse' }

const ready = async (db: DB) => {
  await applyPikkuSchemas(db, [timeSeriesSchema])
  const service = new KyselyTimeSeriesService(db)
  await service.init()
  return service
}

const readings = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    at: i,
    id: `id-${String(i).padStart(4, '0')}`,
    value: i,
  }))

// A real server, for true concurrent connections: set PIKKU_TEST_POSTGRES_URL
// to a database the tests may create schemas in.
const postgresUrl = process.env.PIKKU_TEST_POSTGRES_URL
const clients: ReturnType<typeof postgres>[] = []
let schemas = 0

after(async () => {
  for (const client of clients) await client.end()
})

const serverDb = async (): Promise<DB> => {
  const client = postgres(postgresUrl!, { max: 10, onnotice: () => {} })
  clients.push(client)
  const db = new Kysely<KyselyPikkuDB>({
    dialect: new PostgresJSDialect({ postgres: client }),
    plugins: [new CamelCasePlugin(), new SerializePlugin()],
  })
  const schema = `time_series_${process.pid}_${schemas++}`
  await sql`drop schema if exists ${sql.id(schema)} cascade`.execute(db)
  await db.schema.createSchema(schema).execute()
  return db.withSchema(schema)
}

const engines: [string, () => Promise<DB>][] = [
  ['sqlite', async () => sqliteDb()],
  ['postgres (pglite)', async () => pgliteDb()],
  [
    'postgres (pglite, schema)',
    async () => {
      const db = pgliteDb()
      await db.schema.createSchema('app').execute()
      return db.withSchema('app')
    },
  ],
  ...(postgresUrl
    ? [['postgres (server)', serverDb] as [string, () => Promise<DB>]]
    : []),
]

test('only a project that requests timeSeries gets its table', () => {
  assert.ok(
    requiredPikkuSchemas(new Set(['timeSeries'])).includes(timeSeriesSchema)
  )
  assert.ok(
    !requiredPikkuSchemas(new Set(['graph'])).includes(timeSeriesSchema)
  )
})

for (const [name, database] of engines) {
  defineServiceTests({
    name,
    services: { timeSeriesService: async () => ready(await database()) },
  })

  test(`${name} refuses to start without its table`, async () => {
    const service = new KyselyTimeSeriesService(await database())
    await assert.rejects(service.init(), /pikku_time_series.*pikku db migrate/)
  })

  test(`${name} shares readings across instances`, async () => {
    const db = await database()
    const first = await ready(db)
    const second = new KyselyTimeSeriesService(db)
    assert.equal(await first.record(key, readings(1)), 1)
    assert.equal(await second.record(key, readings(1)), 0)
    assert.equal((await second.latest(key))!.value, 0)
  })

  test(`${name} rolls back every chunk when a later one fails`, async () => {
    const db = await database()
    const service = await ready(db)
    if (name === 'sqlite') {
      await sql`create trigger refuse before insert on pikku_time_series
        when new.number_value = 249
        begin select raise(abort, 'refused'); end`.execute(db)
    } else {
      await db.schema
        .alterTable('pikkuTimeSeries')
        .addCheckConstraint('refuse', sql`number_value <> 249`)
        .execute()
    }
    await assert.rejects(service.record(key, readings(250)), /refuse/)
    assert.deepEqual(await service.range(key, { from: 0, to: 1000 }), [])
  })

  test(`${name} joins the caller's transaction`, async () => {
    const db = await database()
    await ready(db)
    await assert.rejects(
      db.transaction().execute(async (trx) => {
        const service = new KyselyTimeSeriesService(trx)
        assert.equal(await service.record(key, readings(150)), 150)
        throw new Error('abandoned')
      }),
      /abandoned/
    )
    const service = new KyselyTimeSeriesService(db)
    assert.equal(await service.latest(key), undefined)
  })
}

test(
  'postgres (server) counts each reading once between racing batches',
  { skip: !postgresUrl && 'PIKKU_TEST_POSTGRES_URL not set' },
  async () => {
    const db = await serverDb()
    const service = await ready(db)
    const batch = readings(500)
    for (let round = 0; round < 5; round++) {
      const stored = await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          service.record(key, i % 2 ? [...batch].reverse() : batch)
        )
      )
      assert.equal(
        stored.reduce((total, count) => total + count),
        500
      )
      await service.remove(key, {})
    }
  }
)

/** The SQL a read sends, and how the engine says it would run it. */
const plan = async (
  db: DB,
  sent: CompiledQuery[],
  explain: (query: CompiledQuery) => Promise<string>,
  read: (service: KyselyTimeSeriesService) => Promise<unknown>
) => {
  sent.length = 0
  await read(new KyselyTimeSeriesService(db))
  return explain(sent[0]!)
}

const assertIndexed = async (
  db: DB,
  sent: CompiledQuery[],
  explain: (query: CompiledQuery) => Promise<string>
) => {
  for (const read of [
    (s: KyselyTimeSeriesService) => s.latest(key),
    (s: KyselyTimeSeriesService) => s.at(key, 500),
    (s: KyselyTimeSeriesService) => s.range(key, { from: 100, to: 200 }),
  ]) {
    assert.match(
      await plan(db, sent, explain, read),
      /idx_pikku_time_series_order/
    )
  }
  // One row off the end of the index, with nothing left to sort. PostgreSQL may
  // sort a range after a bitmap scan of the same index, by cost.
  for (const read of [
    (s: KyselyTimeSeriesService) => s.latest(key),
    (s: KyselyTimeSeriesService) => s.at(key, 500),
  ]) {
    assert.doesNotMatch(await plan(db, sent, explain, read), /TEMP B-TREE|Sort/)
  }
}

test('sqlite reads latest, at and range from the ordering index', async () => {
  const sqlite = new Database(':memory:')
  const sent: CompiledQuery[] = []
  const db = new Kysely<KyselyPikkuDB>({
    dialect: new SqliteDialect({ database: sqlite }),
    plugins: [new CamelCasePlugin(), new SerializePlugin()],
    log: (event) => void sent.push(event.query),
  })
  await ready(db)
  await assertIndexed(db, sent, async (query) =>
    sqlite
      .prepare(`explain query plan ${query.sql}`)
      .all(...query.parameters)
      .map((row: any) => row.detail)
      .join('\n')
  )
})

test(
  'postgres (server) reads latest, at and range from the ordering index',
  { skip: !postgresUrl && 'PIKKU_TEST_POSTGRES_URL not set' },
  async () => {
    const client = postgres(postgresUrl!, { max: 1, onnotice: () => {} })
    clients.push(client)
    const sent: CompiledQuery[] = []
    const db = new Kysely<KyselyPikkuDB>({
      dialect: new PostgresJSDialect({ postgres: client }),
      plugins: [new CamelCasePlugin(), new SerializePlugin()],
      log: (event) => void sent.push(event.query),
    })
    await sql`drop schema if exists time_series_plan cascade`.execute(db)
    await db.schema.createSchema('time_series_plan').execute()
    await sql`set search_path to time_series_plan`.execute(db)
    const service = await ready(db)
    for (const scope of ['ada', 'bob', 'cy', 'dee']) {
      await service.record({ ...key, scope }, readings(2000))
    }
    await sql`analyze pikku_time_series`.execute(db)
    await assertIndexed(db, sent, async (query) =>
      (await client.unsafe(`explain ${query.sql}`, query.parameters as any[]))
        .map((row) => row['QUERY PLAN'])
        .join('\n')
    )
  }
)
