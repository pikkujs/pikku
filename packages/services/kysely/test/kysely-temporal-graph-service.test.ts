import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { CamelCasePlugin, Kysely, sql } from 'kysely'
import { PostgresJSDialect } from 'kysely-postgres-js'
import postgres from 'postgres'
import { defineGraph, type GraphRelationKey } from '@pikku/core/graph'
import { defineServiceTests } from '@pikku/test'
import { KyselyGraphService } from '../src/kysely-graph-service.js'
import type { KyselyPikkuDB } from '../src/kysely-tables.js'
import { applyPikkuSchemas, graphSchema } from '../src/schema/index.js'
import { SerializePlugin } from '../src/serialize-plugin.js'
import { pgliteDb, sqliteDb } from './service-databases.js'

const opened: Kysely<KyselyPikkuDB>[] = []
after(async () => {
  for (const db of opened) await db.destroy()
})

const prepare = async (db: Kysely<KyselyPikkuDB>) => {
  await applyPikkuSchemas(db, [graphSchema])
  return db
}

/** A database of its own for each call. */
const backends: Record<string, () => Promise<Kysely<KyselyPikkuDB>>> = {
  sqlite: async () => {
    const db = sqliteDb()
    opened.push(db)
    return prepare(db)
  },
  pglite: async () => {
    const db = pgliteDb()
    opened.push(db)
    return prepare(db)
  },
}

// A real server, for writers on separate connections.
const postgresUrl = process.env.PIKKU_TEST_POSTGRES_URL
if (postgresUrl) {
  let server: Kysely<KyselyPikkuDB> | undefined
  const schemas: string[] = []
  backends.postgres = async () => {
    if (!server) {
      server = new Kysely<KyselyPikkuDB>({
        dialect: new PostgresJSDialect({
          postgres: postgres(postgresUrl, { max: 10, onnotice: () => {} }),
        }),
        plugins: [new CamelCasePlugin(), new SerializePlugin()],
      })
    }
    const schema = `temporal_graph_${process.pid}_${schemas.length}`
    schemas.push(schema)
    await server.schema.createSchema(schema).execute()
    return prepare(server.withSchema(schema))
  }
  after(async () => {
    for (const schema of schemas) {
      await server!.schema.dropSchema(schema).cascade().execute()
    }
    await server?.destroy()
  })
}

const key: GraphRelationKey = {
  graph: 'social',
  scope: 'alpha',
  relation: 'follows',
  from: 'person',
  to: 'person',
}

for (const [name, database] of Object.entries(backends)) {
  defineServiceTests({
    name,
    services: {
      temporalGraphService: async (now) =>
        new KyselyGraphService(await database(), { now }),
    },
  })

  test(`${name} instances write one record between them and keep every row`, async () => {
    const db = await database()
    const a = new KyselyGraphService(db)
    const b = new KyselyGraphService(db)
    const rows = () =>
      db
        .selectFrom('pikkuGraphHistory')
        .select(['revision', 'connected', 'validAt', 'recordedAt'])
        .orderBy('revision')
        .execute()
    for (const [at, change] of [
      [undefined, 'connect'],
      [undefined, 'disconnect'],
      [100, 'connect'],
    ] as const) {
      const before = await rows()
      const results = await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          (i % 2 ? a : b).temporal[change](key, 'api', 'db', at)
        )
      )
      assert.equal(results.filter(Boolean).length, 1)
      const after = await rows()
      assert.equal(after.length, before.length + 1)
      assert.deepEqual(after.slice(0, -1), before)
    }
    const written = await rows()
    assert.deepEqual(
      written.map((row) => Number(row.revision)),
      [1, 2, 3]
    )
    for (let i = 1; i < written.length; i++) {
      assert.ok(
        Number(written[i]!.recordedAt) > Number(written[i - 1]!.recordedAt)
      )
    }
  })

  test(`${name} reads temporal history inside an explicit schema`, async () => {
    const connection = await database()
    let db = connection
    if (name === 'pglite') {
      await connection.schema.createSchema('app').execute()
      db = await prepare(connection.withSchema('app'))
    }
    const relation = defineGraph({
      name: 'social',
      temporal: true,
      relations: { follows: { from: 'person', to: 'person' } },
    })
    const service = new KyselyGraphService(db)
    await service.init()
    const { follows } = relation.use(service, 'alpha')
    const person = (id: string) => relation.node('person', id)
    await follows.connect(person('a'), person('b'))
    await follows.connect(person('b'), person('c'))
    assert.equal((await follows.outgoing(person('a'), { depth: 4 })).length, 2)
  })
}

if (postgresUrl) {
  test('postgres takes time from the database, not the host', async (t) => {
    const db = await backends.postgres!()
    const service = new KyselyGraphService(db)
    const real = Date.now()
    t.mock.method(Date, 'now', () => 5)
    await service.temporal.connect(key, 'api', 'db')
    const row = await db
      .selectFrom('pikkuGraphHistory')
      .select([
        'validAt',
        'recordedAt',
        sql<number>`(extract(epoch from now()) * 1000)::bigint`.as('database'),
      ])
      .executeTakeFirstOrThrow()
    for (const time of [row.validAt, row.recordedAt]) {
      assert.ok(Math.abs(Number(time) - Number(row.database)) < 60_000)
      assert.ok(Number(time) > real - 60_000)
    }
    assert.equal(await service.temporal.has(key, 'api', 'db', {}), true)
  })
}
