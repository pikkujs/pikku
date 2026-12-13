import { describe, test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { CamelCasePlugin, Kysely, SqliteDialect } from 'kysely'
import Database from 'better-sqlite3'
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

  test('a gateway keeps each field until that event happens again', async () => {
    await store.recordGatewayStatus('slack', {
      verifiedAt: '2026-01-01T00:00:00.000Z',
    })
    await store.recordGatewayStatus('slack', {
      rejected: { at: '2026-01-01T00:01:00.000Z', reason: 'bad signature' },
    })
    await store.recordGatewayStatus('slack', {
      lastMessageAt: '2026-01-01T00:02:00.000Z',
    })
    assert.deepEqual(await store.listGatewayStatuses(), [
      {
        name: 'slack',
        verifiedAt: '2026-01-01T00:00:00.000Z',
        lastMessageAt: '2026-01-01T00:02:00.000Z',
        rejected: { at: '2026-01-01T00:01:00.000Z', reason: 'bad signature' },
      },
    ])
  })

  test('webhook rows never list a listener or a gateway', async () => {
    await store.recordListenerStatus('poller', { state: 'running' })
    await store.recordGatewayStatus('slack', {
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
    const old = new KyselyTriggerSourceStore(db)
    await old.init()
    await old.syncTriggerSources([{ name: 'stripe', kind: 'webhook' }])

    await old.recordListenerStatus('poller', { state: 'running' })
    await old.recordGatewayStatus('slack', {
      verifiedAt: '2026-01-01T00:00:00.000Z',
    })

    assert.deepEqual(await old.listListenerStatuses(), [])
    assert.deepEqual(await old.listGatewayStatuses(), [])
    assert.equal((await old.listTriggerSources()).length, 1)
  })
})
