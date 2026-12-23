import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { createEventHubDistributor } from '../../../../src/wirings/channel/event-hub/event-hub-distributor.js'
import { createLocalDeliveryBackend } from '../../../../src/wirings/channel/event-hub/local-delivery-backend.js'
import { createSubscriptionSweeper } from '../../../../src/wirings/channel/event-hub/subscription-sweeper.js'
import { PikkuLocalChannelHandler } from '../../../../src/wirings/channel/local/local-channel-handler.js'
import { ROOM_FRAME } from '../../../../src/wirings/channel/local/room-subscriptions.js'

const input = { roomId: 'sheet', instanceId: 'abc' }
const session = { userId: 'alice' }

function setup() {
  let now = 0
  const hub = createEventHubDistributor({
    topics: () => ['${string}'],
    now: () => now,
    maxSubscriptionLifetime: 100,
  })
  const backend = createLocalDeliveryBackend()
  hub.registerDelivery(backend)
  const attach = (channelId: string) => {
    const owner = new PikkuLocalChannelHandler(channelId, 'editor', {})
    const replies: string[] = []
    owner.registerOnSend((frame) =>
      replies.push(JSON.parse(String(frame).slice(ROOM_FRAME.length)).type)
    )
    hub.attach(owner, backend, session)
    return { owner, replies }
  }
  const sweeper = createSubscriptionSweeper({
    distributor: hub,
    recheckIntervalMs: 0,
  })
  return {
    hub,
    attach,
    sweep: (time: number) => {
      now = time
      return sweeper.sweep()
    },
  }
}

test('the subscription sweeper rechecks grants and expires fixed sessions', async () => {
  const { hub, attach, sweep } = setup()
  const a = attach('a')
  const b = attach('b')
  let allowed = true
  hub.rooms.join(a.owner, input, session, async () => true)
  hub.rooms.join(
    b.owner,
    input,
    { ...session, scopesResolvedAt: 0 },
    async () => allowed
  )
  await sweep(100)
  assert.equal(hub.rooms.has('a'), false)
  assert.equal(hub.rooms.has('b'), true)
  allowed = false
  await sweep(101)
  await setImmediate()
  assert.equal(hub.rooms.has('b'), false)
  assert.deepEqual(a.replies, ['joined', 'change', 'denied'])
  assert.deepEqual(b.replies, ['joined', 'change', 'denied'])
})

test('queued replies and old expiry callbacks cannot reach a replacement attachment', async () => {
  const { hub, attach } = setup()
  const old = attach('a')
  hub.rooms.join(old.owner, input, session, async () => true)
  hub.detach('a', true)
  const current = attach('a')
  hub.rooms.join(current.owner, input, session, async () => true)
  hub.rooms.detach(old.owner)
  await setImmediate()
  assert.deepEqual(old.replies, [])
  assert.deepEqual(current.replies, ['joined'])
  assert.equal(await hub.dropSession('alice'), 1)
  await setImmediate()
  assert.deepEqual(current.replies, ['joined', 'denied'])
  assert.equal(hub.rooms.has('a'), false)
})

test('ordinary publishes and relays cannot address private room membership', async () => {
  const { hub, attach } = setup()
  const { owner, replies } = attach('a')
  const forwarded: string[] = []
  hub.registry().add(
    {
      name: 'remote',
      forward(message) {
        forwarded.push(message.topic)
      },
    },
    { topics: ['${string}'] }
  )
  hub.rooms.join(owner, input, session, async () => true)
  const topic = JSON.stringify([null, input.roomId, input.instanceId])
  await hub.publish(topic, 'spoof')
  await setImmediate()
  assert.deepEqual(replies, ['joined'])
  assert.deepEqual(forwarded, [topic])
})
