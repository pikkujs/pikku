import { describe, test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  CamelCasePlugin,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  SqliteDialect,
  type CompiledQuery,
  type DatabaseConnection,
} from 'kysely'
import Database from 'better-sqlite3'
import { PGlite } from '@electric-sql/pglite'
import { SerializePlugin } from '../src/serialize-plugin.js'
import type { KyselyPikkuDB } from '../src/kysely-tables.js'
import { KyselyTriggerSourceStore } from '../src/kysely-trigger-source-store.js'
import {
  applyPikkuSchemas,
  runtimeStatusSchema,
  triggerSourceSchema,
} from '../src/schema/index.js'

let store: KyselyTriggerSourceStore

beforeEach(async () => {
  const db = new Kysely<KyselyPikkuDB>({
    dialect: new SqliteDialect({ database: new Database(':memory:') }),
    plugins: [new CamelCasePlugin(), new SerializePlugin()],
  })
  await applyPikkuSchemas(db, [triggerSourceSchema, runtimeStatusSchema])
  store = new KyselyTriggerSourceStore(db)
  await store.init()
  await store.syncTriggerSources([
    { name: 'stripe', kind: 'webhook' },
    { name: 'github', kind: 'webhook' },
  ])
})

describe('KyselyTriggerSourceStore', () => {
  test('registers declared sources', async () => {
    const rows = await store.listTriggerSources()
    assert.deepEqual(
      rows.map((r) => [r.name, r.declared, r.status]),
      [
        ['github', true, null],
        ['stripe', true, null],
      ]
    )
  })

  test('records what setup registered and keeps it across a sync', async () => {
    await store.recordTriggerSource('stripe', {
      status: 'created',
      state: { id: 'we_1' },
    })
    await store.syncTriggerSources([{ name: 'stripe', kind: 'webhook' }])

    const row = await store.getTriggerSource('stripe')
    assert.equal(row!.status, 'created')
    assert.deepEqual(row!.state, { id: 'we_1' })
    assert.equal((await store.getTriggerSource('github'))!.declared, false)
  })

  test('starts off and keeps the switch across a sync', async () => {
    assert.equal((await store.getTriggerSource('stripe'))!.enabled, false)
    await store.setTriggerSourceEnabled('stripe', true)
    await store.syncTriggerSources([{ name: 'stripe', kind: 'webhook' }])
    assert.equal((await store.getTriggerSource('stripe'))!.enabled, true)
    await assert.rejects(store.setTriggerSourceEnabled('nope', true))
  })

  test('keeps the recorded address when a sync gives none', async () => {
    await store.syncTriggerSources([
      {
        name: 'stripe',
        kind: 'webhook',
        baseUrl: 'https://shop.test',
        labelPrefix: 'p',
      },
    ])
    await store.syncTriggerSources([{ name: 'stripe', kind: 'webhook' }])
    const row = await store.getTriggerSource('stripe')
    assert.equal(row!.baseUrl, 'https://shop.test')
    assert.equal(row!.labelPrefix, 'p')
  })

  test('forgets a torn-down source', async () => {
    await store.deleteTriggerSource('github')
    assert.equal(await store.getTriggerSource('github'), null)
  })

  test('refuses an unknown source', async () => {
    await assert.rejects(
      store.recordTriggerSource('nope', { status: 'created' })
    )
  })
})

describe('runtime status', () => {
  test('a listener is created by its first event and merged by the next', async () => {
    await store.recordListenerStatus('poller', {
      state: 'running',
      startedAt: '2026-01-01T00:00:00.000Z',
      error: null,
    })
    await store.recordListenerStatus('poller', {
      lastFiredAt: '2026-01-01T00:05:00.000Z',
    })
    assert.deepEqual(await store.listListenerStatuses(), [
      {
        name: 'poller',
        state: 'running',
        startedAt: '2026-01-01T00:00:00.000Z',
        lastFiredAt: '2026-01-01T00:05:00.000Z',
        error: null,
      },
    ])

    await store.recordListenerStatus('poller', {
      state: 'failed',
      error: { at: '2026-01-01T00:06:00.000Z', message: 'lost connection' },
    })
    const [failed] = await store.listListenerStatuses()
    assert.equal(failed!.state, 'failed')
    assert.deepEqual(failed!.error, {
      at: '2026-01-01T00:06:00.000Z',
      message: 'lost connection',
    })
    assert.equal(failed!.lastFiredAt, '2026-01-01T00:05:00.000Z')

    await store.recordListenerStatus('poller', {
      state: 'running',
      error: null,
    })
    assert.equal((await store.listListenerStatuses())[0]!.error, null)
  })

  test('a messaging keeps each field until that event happens again', async () => {
    await store.recordMessagingStatus('slack', {
      verifiedAt: '2026-01-01T00:00:00.000Z',
    })
    await store.recordMessagingStatus('slack', {
      rejected: { at: '2026-01-01T00:01:00.000Z', reason: 'bad signature' },
    })
    await store.recordMessagingStatus('slack', {
      lastMessageAt: '2026-01-01T00:02:00.000Z',
    })
    assert.deepEqual(await store.listMessagingStatuses(), [
      {
        name: 'slack',
        verifiedAt: '2026-01-01T00:00:00.000Z',
        lastMessageAt: '2026-01-01T00:02:00.000Z',
        rejected: { at: '2026-01-01T00:01:00.000Z', reason: 'bad signature' },
      },
    ])
  })

  test('webhook rows never list a listener or a messaging', async () => {
    await store.recordListenerStatus('poller', { state: 'running' })
    await store.recordMessagingStatus('slack', {
      verifiedAt: '2026-01-01T00:00:00.000Z',
    })
    assert.deepEqual(
      (await store.listTriggerSources()).map((r) => r.name),
      ['github', 'stripe']
    )
  })

  test('a database that has not migrated yet keeps its trigger sources and records nothing', async () => {
    const db = new Kysely<KyselyPikkuDB>({
      dialect: new SqliteDialect({ database: new Database(':memory:') }),
      plugins: [new CamelCasePlugin(), new SerializePlugin()],
    })
    await applyPikkuSchemas(db, [triggerSourceSchema])
    const old = new KyselyTriggerSourceStore(db, { warn: () => {} })
    await old.init()
    await old.syncTriggerSources([{ name: 'stripe', kind: 'webhook' }])

    await old.recordListenerStatus('poller', { state: 'running' })
    await old.recordMessagingStatus('slack', {
      verifiedAt: '2026-01-01T00:00:00.000Z',
    })

    assert.deepEqual(await old.listListenerStatuses(), [])
    assert.deepEqual(await old.listMessagingStatuses(), [])
    assert.equal((await old.listTriggerSources()).length, 1)
  })

  test('an older time arriving late never moves a timestamp backwards', async () => {
    await store.recordListenerStatus('poller', {
      lastFiredAt: '2026-01-01T00:10:00.000Z',
    })
    await store.recordListenerStatus('poller', {
      lastFiredAt: '2026-01-01T00:05:00.000Z',
    })
    assert.equal(
      (await store.listListenerStatuses())[0]!.lastFiredAt,
      '2026-01-01T00:10:00.000Z'
    )
    await store.recordListenerStatus('poller', {
      lastFiredAt: '2026-01-01T00:15:00.000Z',
    })
    assert.equal(
      (await store.listListenerStatuses())[0]!.lastFiredAt,
      '2026-01-01T00:15:00.000Z'
    )

    await store.recordMessagingStatus('slack', {
      verifiedAt: '2026-01-01T00:10:00.000Z',
      lastMessageAt: '2026-01-01T00:10:00.000Z',
    })
    await store.recordMessagingStatus('slack', {
      verifiedAt: '2026-01-01T00:01:00.000Z',
      lastMessageAt: '2026-01-01T00:01:00.000Z',
    })
    const [messaging] = await store.listMessagingStatuses()
    assert.equal(messaging!.verifiedAt, '2026-01-01T00:10:00.000Z')
    assert.equal(messaging!.lastMessageAt, '2026-01-01T00:10:00.000Z')
  })
})

const pgliteDb = () => {
  const pg = new PGlite()
  const connection: DatabaseConnection = {
    executeQuery: async <R>(query: CompiledQuery) => {
      const result = await pg.query<R>(query.sql, [...query.parameters])
      return { rows: result.rows }
    },
    streamQuery: async function* () {},
  }
  return new Kysely<KyselyPikkuDB>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => ({
        init: async () => {},
        acquireConnection: async () => connection,
        beginTransaction: async () => void (await pg.exec('BEGIN')),
        commitTransaction: async () => void (await pg.exec('COMMIT')),
        rollbackTransaction: async () => void (await pg.exec('ROLLBACK')),
        releaseConnection: async () => {},
        destroy: async () => pg.close(),
      }),
      createIntrospector: (db) => new PostgresIntrospector(db),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
    plugins: [new CamelCasePlugin()],
  })
}

const sqliteDb = () =>
  new Kysely<KyselyPikkuDB>({
    dialect: new SqliteDialect({ database: new Database(':memory:') }),
    plugins: [new CamelCasePlugin(), new SerializePlugin()],
  })

const at = (minute: number) =>
  new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString()

for (const [dialect, connect] of Object.entries({
  sqlite: sqliteDb,
  postgres: pgliteDb,
})) {
  describe(`runtime status on ${dialect}`, () => {
    let db: Kysely<KyselyPikkuDB>
    let status: KyselyTriggerSourceStore

    beforeEach(async () => {
      db = connect()
      await applyPikkuSchemas(db, [triggerSourceSchema, runtimeStatusSchema])
      status = new KyselyTriggerSourceStore(db)
      await status.init()
    })
    afterEach(() => db.destroy())

    test('timestamps are stored and never move backwards', async () => {
      for (const minute of [10, 5]) {
        await status.recordListenerStatus('poller', { lastFiredAt: at(minute) })
        await status.recordMessagingStatus('slack', {
          verifiedAt: at(minute),
          lastMessageAt: at(minute),
        })
      }
      const read = async () => {
        const [listener] = await status.listListenerStatuses()
        const [messaging] = await status.listMessagingStatuses()
        return [
          listener!.lastFiredAt,
          messaging!.verifiedAt,
          messaging!.lastMessageAt,
        ]
      }
      assert.deepEqual(await read(), [at(10), at(10), at(10)])

      await status.recordListenerStatus('poller', { lastFiredAt: at(15) })
      await status.recordMessagingStatus('slack', {
        verifiedAt: at(15),
        lastMessageAt: at(15),
      })
      assert.deepEqual(await read(), [at(15), at(15), at(15)])
    })

    test('an older process stopping leaves the newer start running', async () => {
      const start = (minute: number) =>
        status.recordListenerStatus('poller', {
          state: 'running',
          startedAt: at(minute),
          error: null,
        })
      await start(1)
      await start(2)
      await status.recordListenerStatus('poller', {
        state: 'failed',
        startedAt: at(1),
        lastFiredAt: at(3),
        error: { at: at(3), message: 'teardown refused' },
      })
      assert.deepEqual(await status.listListenerStatuses(), [
        {
          name: 'poller',
          state: 'running',
          startedAt: at(2),
          lastFiredAt: at(3),
          error: null,
        },
      ])

      await status.recordListenerStatus('poller', {
        state: 'stopped',
        startedAt: at(2),
      })
      const [own] = await status.listListenerStatuses()
      assert.equal(own!.state, 'stopped')
    })

    test('an older process firing or stopping does not hide a newer failed start', async () => {
      const error = { at: at(2), message: 'bad creds' }
      const old = { startedAt: at(1), error: null }
      await status.recordListenerStatus('poller', { state: 'running', ...old })
      await status.recordListenerStatus('poller', { state: 'failed', error })
      await status.recordListenerStatus('poller', { state: 'running', ...old })
      await status.recordListenerStatus('poller', {
        state: 'stopped',
        startedAt: at(1),
      })
      const [failed] = await status.listListenerStatuses()
      assert.equal(failed!.state, 'failed')
      assert.deepEqual(failed!.error, error)

      await status.recordListenerStatus('poller', {
        state: 'running',
        startedAt: at(3),
        error: null,
      })
      const [restarted] = await status.listListenerStatuses()
      assert.equal(restarted!.state, 'running')
      assert.equal(restarted!.error, null)
    })
  })
}

describe('status tables that appear later or cannot be checked', () => {
  const newDb = () =>
    new Kysely<KyselyPikkuDB>({
      dialect: new SqliteDialect({ database: new Database(':memory:') }),
      plugins: [new CamelCasePlugin(), new SerializePlugin()],
    })

  test('an app that migrates while running starts recording, after a delay, and was warned once', async () => {
    const db = newDb()
    await applyPikkuSchemas(db, [triggerSourceSchema])
    let clock = 0
    const warnings: string[] = []
    const late = new KyselyTriggerSourceStore(db, {
      warn: (m) => warnings.push(m),
      now: () => clock,
      recheckMs: 1000,
    })
    await late.init()
    await late.recordListenerStatus('poller', { state: 'running' })
    assert.equal(warnings.length, 1)
    assert.match(warnings[0]!, /pikku db migrate/)

    await applyPikkuSchemas(db, [runtimeStatusSchema])
    await late.recordListenerStatus('poller', { state: 'running' })
    assert.deepEqual(
      await late.listListenerStatuses(),
      [],
      'too soon to look again'
    )

    clock = 1000
    await late.recordListenerStatus('poller', { state: 'running' })
    assert.equal((await late.listListenerStatuses())[0]!.state, 'running')
    assert.equal(warnings.length, 1)
  })

  test('a failed schema check is not "not migrated": it warns once and recovers', async () => {
    let calls = 0
    const sqlite = new SqliteDialect({ database: new Database(':memory:') })
    const db = new Kysely<KyselyPikkuDB>({
      dialect: {
        createAdapter: () => sqlite.createAdapter(),
        createDriver: () => sqlite.createDriver(),
        createQueryCompiler: () => sqlite.createQueryCompiler(),
        createIntrospector: (k) => {
          const real = sqlite.createIntrospector(k)
          return {
            ...real,
            getSchemas: () => real.getSchemas(),
            getMetadata: (o) => real.getMetadata(o),
            // 1: the trigger-source check at init, 2: the runtime-status check.
            getTables: async (o) => {
              if (++calls === 2) throw new Error('connection reset')
              return real.getTables(o)
            },
          }
        },
      },
      plugins: [new CamelCasePlugin(), new SerializePlugin()],
    })
    await applyPikkuSchemas(db, [triggerSourceSchema, runtimeStatusSchema])
    calls = 0
    let clock = 0
    const warnings: string[] = []
    const store = new KyselyTriggerSourceStore(db, {
      warn: (m) => warnings.push(m),
      now: () => clock,
      recheckMs: 1000,
    })
    await store.init()
    assert.equal(warnings.length, 1)
    assert.match(warnings[0]!, /connection reset/)
    assert.doesNotMatch(warnings[0]!, /pikku db migrate/)

    await store.recordListenerStatus('poller', { state: 'running' })
    assert.deepEqual(await store.listListenerStatuses(), [], 'waits to retry')

    clock = 1000
    await store.recordListenerStatus('poller', { state: 'running' })
    assert.equal((await store.listListenerStatuses())[0]!.state, 'running')
    assert.equal(warnings.length, 1)
  })
})
