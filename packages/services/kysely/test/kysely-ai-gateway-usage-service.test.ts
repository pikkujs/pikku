import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CamelCasePlugin, Kysely, SqliteDialect } from 'kysely'
import { applyPikkuSchemas, aiGatewayUsageSchema } from '../src/schema/index.js'
import Database from 'better-sqlite3'
import { KyselyAIGatewayUsageService } from '../src/kysely-ai-gateway-usage-service.js'
import type { KyselyPikkuDB } from '../src/kysely-tables.js'
import { pgliteDb } from './incident-db.js'

const sqliteDb = () =>
  new Kysely<KyselyPikkuDB>({
    dialect: new SqliteDialect({ database: new Database(':memory:') }),
    plugins: [new CamelCasePlugin()],
  })

for (const open of [sqliteDb, pgliteDb]) {
  test(`${open.name} replay verifies existing receipts and rolls back an entire conflicting batch`, async (t) => {
    const db = open()
    t.after(() => db.destroy())
    const store = new KyselyAIGatewayUsageService(db)
    await assert.rejects(store.init(), /pikku db generate/)
    await applyPikkuSchemas(db, [aiGatewayUsageSchema])
    await store.init()
    const receipt = { id: 'a', payload: 'first' }
    const delivery = { ...receipt, cursor: '12-1' }
    await store.write([delivery])
    await store.write([receipt, receipt])
    const upper = { id: crypto.randomUUID().toUpperCase(), payload: 'upper' }
    await store.write([upper])
    await store.write([upper])
    await assert.rejects(
      store.write([
        { id: 'b', payload: 'second' },
        { id: 'a', payload: 'different' },
      ]),
      /Usage import failed/
    )
    assert.deepEqual(
      await db
        .selectFrom('aiGatewayUsage')
        .select(['id', 'payload'])
        .orderBy('payload')
        .execute(),
      [receipt, upper]
    )
  })
}
