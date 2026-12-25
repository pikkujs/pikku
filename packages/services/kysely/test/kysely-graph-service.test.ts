import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defineGraph, type GraphRelationKey } from '@pikku/core/graph'
import { KyselyGraphService } from '../src/kysely-graph-service.js'
import {
  applyPikkuSchemas,
  graphSchema,
  requiredPikkuSchemas,
} from '../src/schema/index.js'
import { sqliteDb, pgliteDb } from './service-databases.js'

const key: GraphRelationKey = {
  graph: 'infrastructure',
  scope: 'alpha',
  relation: 'dependsOn',
  from: 'service',
  to: 'service',
}

test('only a project that requests graph gets its table', () => {
  assert.ok(requiredPikkuSchemas(new Set(['graph'])).includes(graphSchema))
  assert.ok(!requiredPikkuSchemas(new Set(['cache'])).includes(graphSchema))
})

for (const database of [sqliteDb, pgliteDb]) {
  test(
    database.name +
      ' shares an edge across instances and isolates every namespace field',
    async (t) => {
      const db = database()
      t.after(() => db.destroy())
      const a = new KyselyGraphService(db)
      const b = new KyselyGraphService(db)
      await assert.rejects(a.init(), /pikku_graph_edges.*pikku db migrate/)
      await applyPikkuSchemas(db, [graphSchema])
      await a.init()
      await b.init()
      const insert = (provider: KyselyGraphService) =>
        provider.connect(key, 'api', 'db')
      assert.deepEqual((await Promise.all([insert(a), insert(b)])).sort(), [
        false,
        true,
      ])
      assert.equal(await b.has(key, 'api', 'db'), true)
      assert.equal(await a.has(key, 'db', 'api'), false)
      for (const field of Object.keys(key)) {
        const other = { ...key, [field]: 'other' }
        assert.equal(await b.has(other, 'api', 'db'), false)
        assert.equal(await a.disconnect(other, 'api', 'db'), false)
        assert.deepEqual(await a.related(other, 'incoming', 'db', 1), [])
        await b.connect(other, 'db', 'foreign')
      }
      assert.deepEqual(await b.related(key, 'outgoing', 'api', 2), ['db'])
      assert.equal(await a.disconnect(key, 'api', 'db'), true)
      assert.equal(await b.disconnect(key, 'api', 'db'), false)
      assert.deepEqual(await b.related(key, 'incoming', 'db', 1), [])
    }
  )

  test(
    database.name +
      ' walks both directions of cyclic diamonds at the requested depth',
    async (t) => {
      const connection = database()
      t.after(() => connection.destroy())
      if (database === pgliteDb)
        await connection.schema.createSchema('app').execute()
      const db =
        database === pgliteDb ? connection.withSchema('app') : connection
      await applyPikkuSchemas(db, [graphSchema])
      const service = new KyselyGraphService(db)
      const definition = defineGraph({
        name: key.graph,
        relations: { dependsOn: { from: 'service', to: 'service' } },
      })
      const relation = definition.use(service, key.scope).dependsOn
      const node = (id: string) => definition.node('service', id)
      for (const [source, target] of [
        ['root', 'a'],
        ['root', 'b'],
        ['a', 'leaf'],
        ['b', 'leaf'],
        ['leaf', 'a'],
        ['leaf', 'root'],
        ['leaf', 'end'],
      ] as const) {
        await relation.connect(node(source), node(target))
      }
      assert.deepEqual(await relation.incoming(node('end')), [node('leaf')])
      assert.deepEqual(
        (await relation.outgoing(node('root'), { depth: 2 }))
          .map((n) => n.id)
          .sort(),
        ['a', 'b', 'leaf']
      )
      assert.deepEqual(
        (await relation.incoming(node('end'), { depth: 3 }))
          .map((n) => n.id)
          .sort(),
        ['a', 'b', 'leaf', 'root']
      )
      await relation.connect(node('root'), node('root'))
      assert.deepEqual(
        (
          await relation.outgoing(node('root'), {
            depth: Number.MAX_SAFE_INTEGER,
          })
        )
          .map((n) => n.id)
          .sort(),
        ['a', 'b', 'end', 'leaf', 'root']
      )
    }
  )

  test(
    database.name + ' preserves opaque IDs in direct and transitive reads',
    async (t) => {
      const db = database()
      t.after(() => db.destroy())
      await applyPikkuSchemas(db, [graphSchema])
      const service = new KyselyGraphService(db)
      const ids = [
        'true',
        'false',
        '{"id":1}',
        '[]',
        '2026-01-02T03:04:05Z',
        'a\0b',
        "🐥'",
      ]
      for (const id of ids) await service.connect(key, 'start', id)
      await service.connect(key, 'root', 'start')
      assert.deepEqual(
        (await service.related(key, 'outgoing', 'start', 1)).sort(),
        ids.sort()
      )
      assert.deepEqual(
        (await service.related(key, 'outgoing', 'root', 2)).sort(),
        [...ids, 'start'].sort()
      )
    }
  )
}
