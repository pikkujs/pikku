import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defineGraph, InMemoryGraphService } from '../../src/graph/index.js'

const social = defineGraph({
  name: 'social',
  relations: {
    follows: { from: 'person', to: 'person' },
    manages: { from: 'person', to: 'person' },
    owns: { from: 'person', to: 'company' },
  },
})
const alex = social.node('person', 'alex')
const sam = social.node('person', 'sam')
const lee = social.node('person', 'lee')
const kai = social.node('person', 'kai')

test('a directed edge is unique and removal updates both directions', async () => {
  const service = new InMemoryGraphService()
  const { follows } = social.use(service, 'team')
  const other = social.use(service, 'team').follows
  assert.deepEqual(
    await Promise.all([follows.connect(alex, sam), other.connect(alex, sam)]),
    [true, false]
  )
  assert.equal(await follows.has(sam, alex), false)
  assert.deepEqual(await other.incoming(sam), [alex])
  assert.deepEqual(await other.outgoing(alex), [sam])
  assert.equal(await other.disconnect(alex, sam), true)
  assert.equal(await follows.disconnect(alex, sam), false)
  assert.deepEqual(await follows.outgoing(alex), [])
  assert.deepEqual(await follows.incoming(sam), [])
  assert.equal(await follows.has(alex, sam), false)
})

test('graph, scope, relation, endpoint type and provider each isolate edges', async () => {
  const service = new InMemoryGraphService()
  const { follows, manages, owns } = social.use(service, 'one:two')
  const other = defineGraph({ name: 'social:one', relations: social.relations })
  await follows.connect(alex, sam)
  assert.equal(await other.use(service, 'two').follows.has(alex, sam), false)
  assert.equal(await social.use(service, 'one').follows.has(alex, sam), false)
  assert.equal(
    await social
      .use(new InMemoryGraphService(), 'one:two')
      .follows.has(alex, sam),
    false
  )
  assert.equal(await manages.has(alex, sam), false)
  const company = social.node('company', 'sam')
  await owns.connect(alex, company)
  assert.deepEqual(await owns.outgoing(alex), [company])
  assert.deepEqual(await owns.incoming(company), [alex])
  assert.deepEqual(await follows.outgoing(alex), [sam])
})

test('bounded traversal deduplicates a diamond and terminates on cycles', async () => {
  const { follows } = social.use(new InMemoryGraphService(), 'team')
  await follows.connect(alex, sam)
  await follows.connect(alex, lee)
  await follows.connect(sam, kai)
  await follows.connect(lee, kai)
  await follows.connect(kai, alex)
  assert.deepEqual(new Set(await follows.outgoing(alex)), new Set([sam, lee]))
  assert.deepEqual(
    (await follows.outgoing(alex, { depth: 100 })).map((n) => n.id).sort(),
    ['kai', 'lee', 'sam']
  )
  assert.deepEqual(
    (await follows.incoming(kai, { depth: 2 })).map((n) => n.id).sort(),
    ['alex', 'lee', 'sam']
  )
  await follows.disconnect(lee, kai)
  assert.deepEqual(await follows.incoming(kai), [sam])
  assert.deepEqual(await follows.outgoing(lee), [])
})

test('invalid scopes, endpoints and traversal depths fail before the provider runs', async () => {
  const service = new InMemoryGraphService()
  const { follows, owns } = social.use(service, 'team')
  assert.throws(() => social.use(service, ''), /scope/)
  assert.throws(
    () => defineGraph({ name: '', relations: social.relations }),
    /name/
  )
  assert.throws(
    () =>
      defineGraph({
        name: 'x',
        relations: { bad: { from: '', to: 'person' } },
      }),
    /from/
  )
  await assert.rejects(follows.connect(alex, { ...sam, id: '' }), /id/)
  const invalid = JSON.parse('{"type":"company","id":"alex"}')
  await assert.rejects(follows.connect(invalid, sam), /person/)
  await assert.rejects(follows.has(sam, invalid), /person/)
  await assert.rejects(follows.disconnect(invalid, sam), /person/)
  await assert.rejects(follows.incoming(invalid), /person/)
  await assert.rejects(owns.outgoing(alex, JSON.parse('{"depth":2}')), /depth/)
  for (const depth of [0, -1, 1.1, NaN, Infinity]) {
    await assert.rejects(follows.outgoing(alex, { depth }), /depth/)
  }
  assert.deepEqual(await follows.outgoing(alex), [])
})

test('a direct self-edge is visible once, including on a deeper query', async () => {
  const { follows } = social.use(new InMemoryGraphService(), 'team')
  await follows.connect(alex, alex)
  assert.deepEqual(await follows.outgoing(alex), [alex])
  assert.deepEqual(await follows.incoming(alex, { depth: 3 }), [alex])
  await follows.disconnect(alex, alex)
  assert.deepEqual(await follows.incoming(alex), [])
})

test('the provider receives one scoped traversal with opaque IDs and the requested depth', async () => {
  const service = new InMemoryGraphService()
  const calls: Parameters<typeof service.related>[] = []
  service.related = async (...args) => {
    calls.push(args)
    return ['x:y']
  }
  const { follows } = social.use(service, 'team/a')
  assert.deepEqual(await follows.incoming(alex, { depth: 5 }), [
    social.node('person', 'x:y'),
  ])
  assert.deepEqual(calls, [
    [
      {
        graph: 'social',
        scope: 'team/a',
        relation: 'follows',
        from: 'person',
        to: 'person',
      },
      'incoming',
      alex.id,
      5,
    ],
  ])
})

test('binding a graph once keeps the scope local to each caller', async () => {
  const service = new InMemoryGraphService()
  const bound = social.bind(service)
  const target = bound.node('person', 'sam')
  await bound.scope('a').follows.connect(alex, target)
  assert.equal(await bound.scope('b').follows.has(alex, target), false)
  assert.equal(await social.use(service, 'a').follows.has(alex, target), true)
  assert.throws(() => bound.scope(''), /scope/)
})
