import { InMemoryLeaseService } from '../../../../src/services/in-memory-lease-service.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { createEventHubDistributor } from '../../../../src/wirings/channel/event-hub/event-hub-distributor.js'
import { createLocalDeliveryBackend } from '../../../../src/wirings/channel/event-hub/local-delivery-backend.js'
import { createSubscriptionSweeper } from '../../../../src/wirings/channel/event-hub/subscription-sweeper.js'
import { PikkuLocalChannelHandler } from '../../../../src/wirings/channel/local/local-channel-handler.js'
import { InMemoryCacheService } from '../../../../src/cache/in-memory-cache-service.js'
import {
  subscriptionFor,
  topicFor,
  joinRoom,
  ROOM_FRAME,
} from '../../../../src/wirings/channel/local/room-subscriptions.js'

const input = { roomId: 'sheet', instanceId: 'abc' }
const session = { userId: 'alice' }

function setup() {
  let now = 0
  const app = createEventHubDistributor({
    topics: () => ['${string}'],
    now: () => now,
    maxSubscriptionLifetime: 100,
  })
  const hub = app.createLocalHub()
  const cache = new InMemoryCacheService()
  const backend = createLocalDeliveryBackend()
  app.registerDelivery(backend)
  const attach = (channelId: string) => {
    const owner = new PikkuLocalChannelHandler(channelId, 'editor', {})
    const replies: string[] = []
    owner.registerOnSend((frame) =>
      replies.push(JSON.parse(String(frame).slice(ROOM_FRAME.length)).type)
    )
    app.attach(owner, backend, session)
    return { owner, replies }
  }
  const sweeper = createSubscriptionSweeper({
    distributor: app,
    recheckIntervalMs: 0,
  })
  return {
    app,
    hub,
    cache,
    attach,
    advance: (ms: number) => {
      now += ms
    },
    sweep: (time: number) => {
      now = time
      return sweeper.sweep()
    },
  }
}

test('the initial room snapshot excludes expired memberships without waiting for a sweep', async () => {
  const { hub, cache, attach, advance } = setup()
  const a = attach('a')
  await joinRoom(hub, cache, a.owner, input, session, async () => true)
  advance(100)
  const b = attach('b')
  let members: string[] | undefined
  b.owner.registerOnSend((data) => {
    const message = JSON.parse(String(data).slice(ROOM_FRAME.length))
    if (message.type === 'joined') {
      members = message.members.map(
        (member: { channelId: string }) => member.channelId
      )
    }
  })
  await joinRoom(
    hub,
    cache,
    b.owner,
    input,
    { userId: 'bob' },
    async () => true
  )
  assert.deepEqual(members, ['b'])
})

test('the subscription sweeper rechecks grants and expires fixed sessions', async () => {
  const { hub, cache, attach, sweep } = setup()
  const a = attach('a')
  const b = attach('b')
  let allowed = true
  await joinRoom(hub, cache, a.owner, input, session, async () => true)
  await joinRoom(
    hub,
    cache,
    b.owner,
    input,
    { ...session, scopesResolvedAt: 0 },
    async () => allowed
  )
  await sweep(100)
  assert.deepEqual(
    hub.subscriptions().map((s) => s.channelId),
    ['b']
  )
  allowed = false
  await sweep(101)
  await setImmediate()
  assert.equal(hub.subscriptionCount(), 0)
  assert.deepEqual(a.replies, ['joined', 'change', 'denied'])
  assert.deepEqual(b.replies, ['joined', 'change', 'denied'])
})

test('old expiry callbacks cannot reach a replacement attachment', async () => {
  const { app, hub, cache, attach } = setup()
  const old = attach('a')
  await joinRoom(hub, cache, old.owner, input, session, async () => true)
  hub.detach('a', true)
  const current = attach('a')
  await joinRoom(hub, cache, current.owner, input, session, async () => true)
  hub.detach('a', false, old.owner)
  await setImmediate()
  assert.deepEqual(old.replies, ['joined'])
  assert.deepEqual(current.replies, ['joined'])
  assert.equal(await app.dropSession('alice'), 1)
  await setImmediate()
  assert.deepEqual(current.replies, ['joined', 'denied'])
  assert.equal(hub.subscriptionCount(), 0)
})

test('an application wildcard cannot reach a room even with its exact topic', async () => {
  const { app, hub, cache, attach } = setup()
  const { owner, replies } = attach('a')
  const forwarded: string[] = []
  await app.connectRelay(
    {
      async subscribe() {
        return () => {}
      },
      async publish(_namespace, topic) {
        forwarded.push(topic)
      },
      async stop() {},
    },
    'subscriptions'
  )
  await joinRoom(hub, cache, owner, input, session, async () => true)
  await setImmediate()
  const topic = topicFor(input)
  assert.equal(app.subscriptionCount(), 0)
  assert.equal(hub.subscriptionCount(), 1)
  assert.deepEqual(forwarded, [])
  await app.publisher().publish(topic, 'spoof')
  assert.deepEqual(forwarded, [topic])
  assert.deepEqual(replies, ['joined'])
  app.detach('a')
  assert.equal(hub.subscriptionCount(), 0)
})

test('a subscription ending on a shared socket leaves its room active', async () => {
  const { app, hub, cache, attach } = setup()
  const { owner, replies } = attach('a')
  await joinRoom(hub, cache, owner, input, session, async () => true)
  const topic = topicFor(input)
  app.addSubscription('a', topic, {
    pikkuFuncId: 'watch',
    wireType: 'channel',
    wireId: 'editor',
    input: {},
    session,
  })
  await app.dropSubscription('a', topic)
  assert.equal(app.subscriptionCount(), 0)
  assert.equal(hub.channelHandler('a'), owner)
  const peer = attach('b')
  await joinRoom(
    hub,
    cache,
    peer.owner,
    input,
    { userId: 'bob' },
    async () => true
  )
  assert.deepEqual(replies, ['joined', 'change'])
  app.detach('a')
  app.detach('b')
})

test('suspended memberships share the subscription index and expire independently of cached values', async () => {
  const { hub, cache, attach } = setup()
  const { owner } = attach('member')
  await joinRoom(hub, cache, owner, input, session, async () => true)
  const [{ topic }] = hub.subscriptions()
  const key = topic + '/member'
  assert.deepEqual(await cache.get(key), {
    channelId: 'member',
    userId: 'alice',
    status: 'connected',
  })
  assert.deepEqual(hub.resumableSubscriptions('member'), [])
  hub.detach('member', true, owner)
  assert.equal(hub.subscriptionCount(), 1)
  assert.deepEqual(await cache.get(key), {
    channelId: 'member',
    userId: 'alice',
    status: 'disconnected',
  })
  hub.detach('member', false, owner)
  assert.equal(hub.subscriptionCount(), 0)
  assert.equal(await cache.get(key), undefined)
})

test('an old heartbeat expiring during the new join settles the request without reviving state', async () => {
  const { hub, cache, attach } = setup()
  const service = new InMemoryLeaseService()
  const old = attach('a')
  const join = (owner: typeof old.owner) =>
    joinRoom(hub, cache, owner, input, session, async () => true, true, service)
  await join(old.owner)
  const topic = topicFor(input)
  const sub = subscriptionFor(hub, topic, 'a')
  assert.ok(sub?.locks)
  await sub.update({ locations: { selection: 'A2' } })
  assert.ok(await sub.locks.acquire('A2'))
  hub.detach('a', true, old.owner)
  const current = attach('a')
  const resuming = join(current.owner)
  hub.detach('a', false, old.owner)
  await resuming
  assert.deepEqual(current.replies, ['denied'])
  assert.equal(hub.subscriptionCount(), 0)
  assert.equal(await cache.get(topic + '/a'), undefined)
  await join(current.owner)
  const fresh = subscriptionFor(hub, topic, 'a')
  assert.equal(fresh?.presence.locations, undefined)
  assert.deepEqual(fresh?.locks?.snapshot(), [])
  assert.deepEqual(current.replies, ['denied', 'joined'])
  hub.detach('a')
})
