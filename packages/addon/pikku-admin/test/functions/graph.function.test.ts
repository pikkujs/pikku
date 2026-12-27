import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { BadRequestError } from '@pikku/core/errors'
import { InMemoryGraphService, type GraphService } from '@pikku/core/graph'

import {
  graphEdges,
  type GraphEdgesInput,
  type GraphEdgesOutput,
} from '../../src/functions/graph-edges.function.js'
import {
  graphListRelations,
  type GraphListRelationsInput,
  type GraphListRelationsOutput,
  type StoredGraphRelation,
} from '../../src/functions/graph-list-relations.function.js'

const call =
  <In, Out>(fn: { func: unknown }) =>
  (graph: GraphService | undefined, input: In) =>
    (fn.func as (s: object, d: In, w: object) => Promise<Out>)(
      { graph },
      input,
      {}
    )

const list = call<GraphListRelationsInput, GraphListRelationsOutput>(
  graphListRelations
)
const edges = call<GraphEdgesInput, GraphEdgesOutput>(graphEdges)

const follows = {
  graph: 'social',
  scope: 'berlin',
  relation: 'follows',
  from: 'person',
  to: 'person',
}

/** A provider written before stores could say what they hold. */
const withoutCatalog = (service: GraphService): GraphService => ({
  connect: (key, from, to) => service.connect(key, from, to),
  disconnect: (key, from, to) => service.disconnect(key, from, to),
  has: (key, from, to) => service.has(key, from, to),
  related: (key, direction, id, depth) =>
    service.related(key, direction, id, depth),
})

describe('graphListRelations', () => {
  test('pages across plain relations, then those with history', async () => {
    const service = new InMemoryGraphService()
    for (const scope of ['a', 'b', 'c']) {
      await service.connect({ ...follows, scope }, 'alex', 'sam')
      await service.temporal.connect({ ...follows, scope }, 'alex', 'sam')
    }
    const expected = [false, true].flatMap((temporal) =>
      ['a', 'b', 'c'].map((scope) => ({ ...follows, scope, temporal }))
    )
    for (const limit of [1, 2, 3, 4, 6, 50]) {
      const found: StoredGraphRelation[] = []
      let cursor: StoredGraphRelation | undefined
      do {
        const page = await list(service, { cursor, limit })
        assert.ok(page.relations.length <= limit)
        found.push(...page.relations)
        cursor = page.nextCursor ?? undefined
      } while (cursor)
      assert.deepEqual(found, expected)
    }
  })

  test('tells no store from one that cannot be listed', async () => {
    const empty = { listable: false, relations: [], nextCursor: null }
    assert.deepEqual(await list(undefined, {}), { available: false, ...empty })
    const old = withoutCatalog(new InMemoryGraphService())
    assert.deepEqual(await list(old, {}), { available: true, ...empty })
  })
})

describe('graphEdges', () => {
  test('pages with nextCursor until it is null', async () => {
    const service = new InMemoryGraphService()
    for (const to of ['kai', 'lee', 'sam']) {
      await service.connect(follows, 'alex', to)
    }
    const input = { ...follows, temporal: false, limit: 2 }
    const first = await edges(service, input)
    assert.deepEqual(first.edges, [
      { from: 'alex', to: 'kai', since: null },
      { from: 'alex', to: 'lee', since: null },
    ])
    assert.deepEqual(first.nextCursor, { from: 'alex', to: 'lee' })
    const second = await edges(service, { ...input, cursor: first.nextCursor! })
    assert.deepEqual(second.edges, [{ from: 'alex', to: 'sam', since: null }])
    assert.equal(second.nextCursor, null)
  })

  test('reads history at a moment, and only where there is some', async () => {
    const service = new InMemoryGraphService()
    await service.temporal.connect(follows, 'alex', 'sam', 100)
    await service.temporal.disconnect(follows, 'alex', 'sam', 200)
    const input = { ...follows, temporal: true }
    assert.deepEqual((await edges(service, { ...input, validAt: 150 })).edges, [
      { from: 'alex', to: 'sam', since: 100 },
    ])
    assert.deepEqual((await edges(service, input)).edges, [])
    await assert.rejects(
      edges(service, { ...follows, temporal: false, validAt: 150 }),
      BadRequestError
    )
    await assert.rejects(
      edges(service, { ...input, validAt: 1.5 }),
      BadRequestError
    )
  })

  test('says so when there is nothing to list from', async () => {
    const none = { listable: false, edges: [], nextCursor: null }
    const old = withoutCatalog(new InMemoryGraphService())
    for (const temporal of [false, true]) {
      assert.deepEqual(await edges(undefined, { ...follows, temporal }), none)
      assert.deepEqual(await edges(old, { ...follows, temporal }), none)
    }
  })
})
