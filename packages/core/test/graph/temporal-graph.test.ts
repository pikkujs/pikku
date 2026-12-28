import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  defineGraph,
  InMemoryGraphService,
  type GraphService,
  type TemporalGraphStore,
} from '../../src/graph/index.js'

const relations = { follows: { from: 'person', to: 'person' } } as const
const social = defineGraph({ name: 'social', temporal: true, relations })
const plain = defineGraph({ name: 'social', relations })
const alex = social.node('person', 'alex')
const sam = social.node('person', 'sam')

const recording = () => {
  const calls: unknown[][] = []
  const answer =
    <T>(method: string, result: T) =>
    async (...args: unknown[]) => {
      calls.push([method, ...args.slice(1)])
      return result
    }
  const store: TemporalGraphStore = {
    connect: answer('connect', true),
    disconnect: answer('disconnect', true),
    has: answer('has', true),
    related: answer('related', ['sam']),
    anonymise: answer('anonymise', true),
    erase: answer('erase', false),
  }
  const unused = async () => assert.fail('the plain storage was used')
  const service: GraphService = {
    temporal: store,
    connect: unused,
    disconnect: unused,
    has: unused,
    related: unused,
  }
  return { calls, service }
}

test('an exhausted record clock cannot write an invisible change', async () => {
  const service = new InMemoryGraphService({
    now: () => Number.MAX_SAFE_INTEGER,
  })
  const { follows } = social.use(service, 'team')
  assert.equal(await follows.connect(alex, sam), true)
  assert.equal(await follows.connect(alex, sam), false)
  await assert.rejects(follows.disconnect(alex, sam), RangeError)
  assert.equal(await follows.has(alex, sam), true)
  assert.deepEqual(await follows.incoming(sam), [alex])
})

test('a temporal graph sends writes and reads to the temporal store', async () => {
  const { calls, service } = recording()
  const { follows } = social.use(service, 'team')
  await follows.connect(alex, sam)
  await follows.connect(alex, sam, {})
  await follows.disconnect(alex, sam, { at: 5 })
  await follows.has(alex, sam)
  await follows.outgoing(alex, { depth: 3 })
  await follows.at(7).has(alex, sam)
  await follows.at(7, { knownAt: 9 }).incoming(sam)
  assert.deepEqual(calls, [
    ['connect', 'alex', 'sam', undefined],
    ['connect', 'alex', 'sam', undefined],
    ['disconnect', 'alex', 'sam', 5],
    ['has', 'alex', 'sam', {}],
    ['related', 'outgoing', 'alex', 3, {}],
    ['has', 'alex', 'sam', { validAt: 7 }],
    ['related', 'incoming', 'sam', 1, { validAt: 7, knownAt: 9 }],
  ])
})

test('a view of the past only reads', () => {
  const view = social.use(new InMemoryGraphService(), 'team').follows.at(1)
  assert.deepEqual(Object.keys(view).sort(), ['has', 'incoming', 'outgoing'])
})

test('a plain graph has no history and never touches the temporal store', async () => {
  const service = new InMemoryGraphService()
  const { follows } = plain.use(service, 'team')
  assert.ok(!('at' in follows))
  await follows.connect(alex, sam)
  assert.equal(await social.use(service, 'team').follows.has(alex, sam), false)
})

test('binding a temporal graph to a provider without history fails', () => {
  const { service } = recording()
  const current: GraphService = { ...service, temporal: undefined }
  const refusal = /Graph 'social' is temporal.*no temporal store/
  assert.throws(() => social.use(current, 'team'), refusal)
  assert.throws(() => social.bind(current), refusal)
  assert.doesNotThrow(() => plain.bind(current).scope('team'))
})

test('times and endpoints are refused before the provider runs', async () => {
  const { calls, service } = recording()
  const { follows } = social.use(service, 'team')
  for (const bad of [1.5, NaN, Infinity, 2 ** 53, '1', null] as number[]) {
    await assert.rejects(follows.connect(alex, sam, { at: bad }), /at must be/)
    await assert.rejects(
      follows.disconnect(alex, sam, { at: bad }),
      /at must be/
    )
    assert.throws(() => follows.at(bad), /validAt must be/)
    assert.throws(() => follows.at(1, { knownAt: bad }), /knownAt must be/)
  }
  assert.throws(() => follows.at(undefined as never), /validAt must be/)
  const company = JSON.parse('{"type":"company","id":"acme"}')
  await assert.rejects(follows.at(1).has(company, sam), /person/)
  await assert.rejects(follows.at(1).outgoing(alex, { depth: 0 }), /depth/)
  await assert.rejects(follows.connect(company, sam, { at: 1 }), /person/)
  assert.deepEqual(calls, [])
})

test('a node is removed by its graph, scope, type and id', async () => {
  const { service } = recording()
  const calls: unknown[][] = []
  const bound = social.bind({
    ...service,
    temporal: {
      ...service.temporal!,
      anonymise: async (...args) => calls.push(args) > 0,
      erase: async (...args) => calls.push(args) === 0,
    },
  })
  assert.equal(await bound.anonymise('team', sam), true)
  assert.equal(await bound.erase('team', alex), false)
  const key = { graph: 'social', scope: 'team', type: 'person' }
  assert.deepEqual(calls, [
    [key, 'sam'],
    [key, 'alex'],
  ])
})

test('a removal is refused before the provider runs', async () => {
  const { calls, service } = recording()
  const bound = social.bind(service)
  const company = JSON.parse('{"type":"company","id":"acme"}')
  for (const method of ['anonymise', 'erase'] as const) {
    await assert.rejects(bound[method]('', sam), /scope must be/)
    await assert.rejects(bound[method]('team', company), /Unknown node type/)
    await assert.rejects(
      bound[method]('team', { type: 'person', id: ' ' }),
      /node id must be/
    )
    await assert.rejects(
      bound[method]('team', undefined as never),
      /Unknown node type/
    )
  }
  assert.deepEqual(calls, [])
})

test('a plain graph cannot remove history it does not keep', () => {
  const bound = plain.bind(new InMemoryGraphService())
  assert.deepEqual(Object.keys(bound).sort(), ['node', 'scope'])
  // @ts-expect-error only a temporal graph anonymises
  assert.equal(bound.anonymise, undefined)
  // @ts-expect-error only a temporal graph erases
  assert.equal(bound.erase, undefined)
})
