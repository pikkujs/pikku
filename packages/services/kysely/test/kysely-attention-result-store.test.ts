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
import { after, test } from 'node:test'
import { SerializePlugin } from '../src/serialize-plugin.js'
import type { KyselyPikkuDB } from '../src/kysely-tables.js'
import { KyselyAttentionResultStore } from '../src/kysely-attention-result-store.js'
import { applyPikkuSchemas, attentionSchema } from '../src/schema/index.js'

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

for (const [engine, makeDb] of [
  ['sqlite', sqliteDb],
  ['postgres', pgliteDb],
] as const) {
  const open: Array<ReturnType<typeof makeDb>> = []
  after(() => Promise.all(open.map((db) => db.destroy())))

  const store = async () => {
    const db = makeDb()
    open.push(db)
    await applyPikkuSchemas(db, [attentionSchema])
    return new KyselyAttentionResultStore(db)
  }

  test(`${engine}: a project that asked is listed for its widget, with no result yet`, async () => {
    const results = await store()
    await results.watch('p1', 'health.verdict')
    await results.watch('p1', 'health.verdict')
    assert.deepEqual(await results.projectKeys('health.verdict'), ['p1'])
    assert.equal(await results.get('p1', 'health.verdict'), undefined)
    assert.deepEqual(await results.list('p1'), [])
  })

  test(`${engine}: the latest run replaces the one before, and watching keeps it`, async () => {
    const results = await store()
    const updatedAt = new Date('2026-12-07T10:00:00.000Z')
    await results.put({
      projectKey: 'p1',
      widget: 'health.verdict',
      status: 'attention',
      score: { score: 0.5, reason: 'slow', verdict: { tone: 'bad' } },
      updatedAt,
    })
    await results.watch('p1', 'health.verdict')
    assert.deepEqual(await results.get('p1', 'health.verdict'), {
      projectKey: 'p1',
      widget: 'health.verdict',
      status: 'attention',
      score: { score: 0.5, reason: 'slow', verdict: { tone: 'bad' } },
      updatedAt,
    })
    await results.put({
      projectKey: 'p1',
      widget: 'health.verdict',
      status: 'failed',
      error: 'down',
      updatedAt,
    })
    await results.put({
      projectKey: 'p2',
      widget: 'health.verdict',
      status: 'quiet',
      updatedAt,
    })
    assert.deepEqual(await results.list('p1'), [
      {
        projectKey: 'p1',
        widget: 'health.verdict',
        status: 'failed',
        error: 'down',
        updatedAt,
      },
    ])
    assert.deepEqual(await results.projectKeys('health.verdict'), ['p1', 'p2'])
  })
}
