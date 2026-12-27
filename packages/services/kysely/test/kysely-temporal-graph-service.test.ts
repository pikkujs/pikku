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
import Database from 'better-sqlite3'
import { SqliteDialect, type CompiledQuery } from 'kysely'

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

  test(`${name} leaves the old ID in no row after anonymise or erase`, async () => {
    for (const method of ['anonymise', 'erase'] as const) {
      const db = await database()
      const { temporal } = new KyselyGraphService(db)
      await temporal.connect(key, 'sam', 'alex', 100)
      await temporal.connect(key, 'alex', 'sam', 100)
      await temporal.disconnect(key, 'alex', 'sam', 200)
      await temporal.connect(key, 'sam', 'sam', 100)
      const endpoints = () =>
        db
          .selectFrom('pikkuGraphHistory')
          .select(['sourceId', 'targetId'])
          .execute()
      const node = { graph: key.graph, scope: key.scope, type: 'person' }
      const before = await endpoints()
      // A caller's transaction that rolls back takes the change with it.
      await assert.rejects(
        db.transaction().execute(async (trx) => {
          const inside = new KyselyGraphService(trx).temporal
          assert.equal(await inside[method](node, 'sam'), true)
          throw new Error('rollback')
        }),
        /rollback/
      )
      assert.deepEqual(await endpoints(), before)

      assert.equal(await temporal[method](node, 'sam'), true)
      const rows = await endpoints()
      // The stored form of an ID is its JSON, so look for the quoted text.
      assert.ok(!JSON.stringify(rows).includes('sam'), JSON.stringify(rows))
      assert.equal(rows.length, method === 'erase' ? 0 : before.length)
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

/** A SQLite database that was never analyzed, and the queries sent to it. */
const unanalyzed = async () => {
  const raw = new Database(':memory:')
  const queries: CompiledQuery[] = []
  const db = new Kysely<KyselyPikkuDB>({
    dialect: new SqliteDialect({ database: raw }),
    plugins: [new CamelCasePlugin(), new SerializePlugin()],
    log: (event) => {
      if (event.level === 'query') queries.push(event.query)
    },
  })
  opened.push(db)
  await prepare(db)
  const plan = (query: CompiledQuery) =>
    raw
      .prepare(`explain query plan ${query.sql}`)
      .all(...(query.parameters as never[]))
      .map((row) => (row as { detail: string }).detail)
  return { db, queries, plan }
}

for (const temporal of [false, true]) {
  for (const direction of ['outgoing', 'incoming'] as const) {
    test(`an unanalyzed sqlite walk seeks each ${direction} step by its node (temporal: ${temporal})`, async () => {
      const { db, queries, plan } = await unanalyzed()
      const service = new KyselyGraphService(db)
      await (temporal
        ? service.temporal.related(key, direction, 'a', 3, {})
        : service.related(key, direction, 'a', 3))
      const steps = plan(queries.at(-1)!)
      const recursion = steps.slice(steps.indexOf('RECURSIVE STEP') + 1)
      const node = direction === 'outgoing' ? 'source_id=?' : 'target_id=?'
      // The walk is read first, then the edges are sought for each of its
      // rows. The subquery bounding the hops is planned in between.
      const walked = recursion.indexOf('SCAN walk')
      const bounded = recursion.indexOf('SCAN sample')
      const edge = recursion.findIndex(
        (step, i) =>
          i > bounded && /^SEARCH (record|pikku_graph_edges) /.test(step)
      )
      assert.ok(walked >= 0 && walked < bounded, steps.join('\n'))
      assert.ok(edge > bounded, steps.join('\n'))
      assert.ok(recursion[edge]!.includes(node), steps.join('\n'))
    })
  }
}

for (const temporal of [false, true]) {
  test(`an unanalyzed sqlite listing seeks and never sorts (temporal: ${temporal})`, async () => {
    const { db, queries, plan } = await unanalyzed()
    const service = new KyselyGraphService(db)
    const { catalog } = temporal ? service.temporal : service
    const after = { from: 'a', to: 'b' }
    for (const read of [
      () => catalog!.relations({ after: key, limit: 1 }),
      () => catalog!.edges(key, { after, limit: 5 }, {}),
    ]) {
      await read()
      const steps = plan(queries.at(-1)!).join('\n')
      assert.match(steps, /^SEARCH (record|pikku_graph_\w+) /)
      assert.doesNotMatch(steps, /SCAN|TEMP B-TREE/)
    }
  })
}

test('has breaks a tie on the valid time by the record time', async () => {
  const { db, queries } = await unanalyzed()
  await new KyselyGraphService(db).temporal.has(key, 'a', 'b', {})
  assert.match(
    queries.at(-1)!.sql,
    /order by "valid_at" desc, "recorded_at" desc/
  )
})

if (postgresUrl) {
  test('postgres accepts two hundred changes to one edge at once', async () => {
    const db = await backends.postgres!()
    const service = new KyselyGraphService(db)
    const results = await Promise.all(
      Array.from({ length: 200 }, (_, at) =>
        service.temporal.connect(key, 'api', 'db', at)
      )
    )
    assert.equal(results.filter(Boolean).length, 200)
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
