import assert from 'node:assert/strict'
import { test } from 'node:test'
import Database from 'better-sqlite3'
import { CamelCasePlugin, Kysely, SqliteDialect } from 'kysely'
import type { AIGatewayService } from '@pikku/core/services'
import { KyselyAIGatewayService } from '../src/kysely-ai-gateway-service.js'
import type { KyselyPikkuDB } from '../src/kysely-tables.js'
import { aiGatewaySchema, applyPikkuSchemas } from '../src/schema/index.js'
import { pgliteDb } from './incident-db.js'

const sqliteDb = () =>
  new Kysely<KyselyPikkuDB>({
    dialect: new SqliteDialect({ database: new Database(':memory:') }),
    plugins: [new CamelCasePlugin()],
  })

for (const open of [sqliteDb, pgliteDb]) {
  test(`${open.name} keeps model assignments scoped and rejects stale edits`, async (t) => {
    const db = open()
    t.after(() => db.destroy())
    const first = new KyselyAIGatewayService(db, 'team')
    await assert.rejects(first.init(), /pikku db generate/)
    await applyPikkuSchemas(db, [aiGatewaySchema])
    await first.init()

    const other: AIGatewayService = new KyselyAIGatewayService(db, 'personal')
    const binding = { alias: 'reasoning', target: 'provider/base', revision: 0 }
    const defaults = new Map([[binding.alias, binding.target]])
    await first.seedModelAssignments(new Map())
    await first.seedModelAssignments(defaults)
    assert.deepEqual(await first.getModelAssignment(binding.alias), binding)
    assert.equal(await other.getModelAssignment(binding.alias), undefined)
    assert.equal(await other.updateModelAssignment(binding, 'alice'), undefined)
    await other.seedModelAssignments(defaults)

    const replica = new KyselyAIGatewayService(db, 'team')
    const results = await Promise.all(
      [first, replica].map((store, i) =>
        store.updateModelAssignment(
          { ...binding, target: `provider/${i}` },
          `operator-${i}`
        )
      )
    )
    assert.equal(results.filter(Boolean).length, 1)
    const winner = results.findIndex(Boolean)
    const saved = { ...binding, target: `provider/${winner}`, revision: 1 }
    assert.deepEqual(results[winner], saved)
    assert.equal(await first.updateModelAssignment(binding, 'stale'), undefined)

    await replica.seedModelAssignments(
      new Map([...defaults, ['fast', 'provider/fast']])
    )
    assert.deepEqual(await replica.getModelAssignment(binding.alias), saved)
    assert.deepEqual(await other.getModelAssignment(binding.alias), binding)
    assert.deepEqual(await first.getModelAssignment('fast'), {
      alias: 'fast',
      target: 'provider/fast',
      revision: 0,
    })
    const row = await db
      .selectFrom('aiGatewayModelAssignments')
      .select('updatedBy')
      .where('namespace', '=', 'team')
      .where('alias', '=', binding.alias)
      .executeTakeFirstOrThrow()
    assert.equal(row.updatedBy, `operator-${winner}`)
  })
}
