import assert from 'node:assert'
import { describe, test } from 'node:test'
import {
  answerMock,
  type MockProject,
} from '../../../src/functions/mocks/mock-endpoint.js'
import {
  createSampleStore,
  manySample,
  MANY_COUNT,
  MAX_SAMPLE_BYTES,
  MAX_SAMPLES,
} from '../../../src/functions/mocks/mock-samples.js'

const SAMPLE = {
  total: 2,
  rows: [
    { id: 'p1', name: 'Alpha', source: 'local', active: true, count: 3 },
    { id: 'p2', name: 'Beta', source: 'remote', active: false, count: 0 },
  ],
}

const project: MockProject = {
  functionMeta: () => ({ outputSchemaName: 'Out' }),
  schema: () => ({
    type: 'object',
    required: ['total', 'rows'],
    properties: {
      total: { type: 'number' },
      rows: {
        type: 'array',
        minItems: 2,
        items: { type: 'object', properties: { id: { type: 'string' } } },
      },
    },
  }),
  mocks: async () => [],
}
const ask = (scenario: string, sample?: unknown) =>
  answerMock({ functionName: 'list', scenario, sample }, project)

describe('sample store', () => {
  test('keeps a deep clone, the latest wins', () => {
    const store = createSampleStore()
    const body = { a: [1] }
    store.remember('f', body)
    body.a.push(2)
    assert.deepStrictEqual(store.get('f'), { a: [1] })
    store.remember('f', { a: [9] })
    assert.deepStrictEqual(store.get('f'), { a: [9] })
    ;(store.get('f') as any).a.push(1)
    assert.deepStrictEqual(store.get('f'), { a: [9] })
  })

  test('skips a body over the size cap, and one that is not JSON', () => {
    const store = createSampleStore()
    store.remember('big', { text: 'x'.repeat(MAX_SAMPLE_BYTES) })
    store.remember('undef', undefined)
    store.remember('cycle', Object.assign({}, { self: null as any }, {}))
    const loop: any = {}
    loop.self = loop
    store.remember('loop', loop)
    assert.strictEqual(store.size(), 1)
    assert.ok(store.has('cycle'))
  })

  test('evicts the least recently used past the cap', () => {
    const store = createSampleStore()
    for (let i = 0; i < MAX_SAMPLES; i++) store.remember(`f${i}`, { i })
    store.get('f0')
    store.remember('extra', { i: -1 })
    assert.strictEqual(store.size(), MAX_SAMPLES)
    assert.ok(store.has('f0'))
    assert.ok(!store.has('f1'))
    assert.ok(store.has('extra'))
  })
})

describe('scenarios on a sample', () => {
  test('healthy is the sample', async () => {
    const answer = await ask('healthy', SAMPLE)
    assert.deepStrictEqual(answer.body, SAMPLE)
  })

  test('many grows the list with unique ids and the real enums and booleans', async () => {
    const { rows } = (await ask('many', SAMPLE)).body as any
    assert.strictEqual(rows.length, MANY_COUNT)
    assert.strictEqual(new Set(rows.map((r: any) => r.id)).size, MANY_COUNT)
    assert.strictEqual(new Set(rows.map((r: any) => r.name)).size, MANY_COUNT)
    assert.deepStrictEqual(rows[0], SAMPLE.rows[0])
    assert.strictEqual(rows[2].id, 'p1 2')
    assert.deepStrictEqual(rows.map((r: any) => r.source).slice(0, 4), [
      'local',
      'remote',
      'local',
      'remote',
    ])
    assert.ok(rows.every((r: any) => typeof r.active === 'boolean'))
    assert.strictEqual(((await ask('many', SAMPLE)).body as any).total, 2)
  })

  test('many grows a root array and an array one level down only', async () => {
    const root = (await ask('many', [{ id: 'a' }])).body as any[]
    assert.strictEqual(root.length, MANY_COUNT)
    const nested = (
      await ask('many', { page: { items: [{ id: 'a' }], deep: { x: [1] } } })
    ).body as any
    assert.strictEqual(nested.page.items.length, MANY_COUNT)
    assert.deepStrictEqual(nested.page.deep.x, [1])
  })

  test('empty empties arrays at every depth and keeps the rest', async () => {
    const answer = await ask('empty', { total: 4, a: { b: [{ c: [1] }] } })
    assert.deepStrictEqual(answer.body, { total: 4, a: { b: [] } })
  })

  test('an empty array in the sample falls back to the generator for many', async () => {
    const answer = await ask('many', { total: 0, rows: [] })
    const body = answer.body as any
    assert.ok(Array.isArray(body.rows) && body.rows.length >= 2)
  })

  test('no sample is the generator, and an error scenario ignores the sample', async () => {
    const generated = (await ask('healthy')).body as any
    assert.ok(generated.rows.length >= 2)
    const failed = await ask('error', SAMPLE)
    assert.strictEqual(failed.status, 500)
  })

  test('many numbers a name nested in a card too, and keeps an email an email', () => {
    const out = manySample({
      lane: [
        {
          project: { name: 'This Studio', source: 'local' },
          owner: { email: 'ada@example.com' },
        },
      ],
    }) as {
      lane: {
        project: { name: string; source: string }
        owner: { email: string }
      }[]
    }
    assert.equal(out.lane.length, 50)
    assert.equal(out.lane[0]!.project.name, 'This Studio')
    assert.equal(out.lane[1]!.project.name, 'This Studio 2')
    assert.equal(out.lane[49]!.project.name, 'This Studio 50')
    assert.ok(out.lane.every((x) => x.project.source === 'local'))
    assert.equal(out.lane[1]!.owner.email, 'ada+2@example.com')
    assert.equal(new Set(out.lane.map((x) => x.project.name)).size, 50)
  })
})
