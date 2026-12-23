import type {
  ClusterListener,
  ClusterRelay,
} from '../../../../src/services/cluster-relay.js'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { installEventHubDistributor } from '../../../../src/wirings/channel/event-hub/host.js'
import {
  getEventHubDistributor,
  getRoomEventHub,
  setEventHubDistributor,
} from '../../../../src/wirings/channel/event-hub/runtime.js'

describe('installEventHubDistributor', () => {
  test('holds the distributor in package state and out of services', () => {
    const { distributor, services } = installEventHubDistributor({
      topics: () => ['news'],
    })
    assert.equal(getEventHubDistributor(), distributor)
    assert.equal(Object.values(services).includes(distributor as never), false)
    setEventHubDistributor(undefined)
  })

  test('the host keeps rooms separate from application topics and services', async () => {
    const { distributor, services } = installEventHubDistributor({
      topics: () => [],
      subscriptionRecheckMs: 0,
    })
    const rooms = getRoomEventHub()
    assert.ok(rooms)
    assert.notEqual(rooms, distributor)
    assert.equal('registry' in rooms, false)
    assert.equal(Object.values(services).includes(rooms as never), false)
    await rooms.publish('sheet/123', 'membership')
    await assert.rejects(
      services.eventHub.publish('sheet/123', 'application'),
      /not a declared event hub topic/
    )
    setEventHubDistributor(distributor)
    assert.equal(getRoomEventHub(), rooms)
    setEventHubDistributor(undefined)
    assert.equal(getRoomEventHub(), undefined)
  })

  test('one host relay carries both hubs independently without echoing inbound events', async () => {
    const errors: unknown[] = []
    const { services, connectClusterRelay, distributor } =
      installEventHubDistributor({
        subscriptionRecheckMs: 0,
        topics: () => ['shared'],
        onError: (error) => errors.push(error),
      })
    const rooms = getRoomEventHub()!
    const handlers = new Map<string, ClusterListener>()
    const sent: string[] = []
    const relay: ClusterRelay = {
      async subscribe(namespace, receive) {
        handlers.set(namespace, receive)
        return () => {
          handlers.delete(namespace)
        }
      },
      async publish(namespace, topic, data) {
        sent.push([namespace, topic, data].join(':'))
      },
      async stop() {
        handlers.clear()
      },
    }
    await connectClusterRelay(undefined)
    await connectClusterRelay(relay)
    assert.throws(
      () =>
        services.eventHubRegistry.add(
          { name: 'legacy', forward() {} },
          { topics: ['shared'] }
        ),
      /overlap/
    )
    const received: string[] = []
    const member = {
      getChannel: () => ({ channelId: 'a' }),
      send: (data: string) => received.push(data),
    } as never
    distributor.attach(member, distributor.deliveryFor('local')!, undefined)
    rooms.addSubscription('a', 'shared', {
      session: {},
      lifecycle: {
        owner: member,
        recheck: async () => true,
        onRemove: async () => {},
      },
    })
    await services.eventHub.publish('shared', 'application')
    await rooms.publish('shared', 'membership')
    await handlers.get('subscriptions')!('shared', 'other application')
    await handlers.get('subscriptions')!('undeclared', 'bad')
    await handlers.get('rooms')!('shared', 'other membership')
    assert.deepEqual(received, ['membership', 'other membership'])
    assert.deepEqual(sent, [
      'subscriptions:shared:application',
      'rooms:shared:membership',
    ])
    assert.match(String(errors[0]), /not a declared event hub topic/)
    await distributor.close()
    assert.equal(handlers.size, 0)
    setEventHubDistributor(undefined)
  })

  test('failed room setup releases the application listener', async () => {
    const host = installEventHubDistributor({ subscriptionRecheckMs: 0 })
    const active = new Set<string>()
    await assert.rejects(
      host.connectClusterRelay({
        async subscribe(namespace) {
          if (namespace === 'rooms') throw new Error('listener unavailable')
          active.add(namespace)
          return () => {
            active.delete(namespace)
          }
        },
        async publish() {},
        async stop() {},
      }),
      /listener unavailable/
    )
    assert.equal(active.size, 0)
    setEventHubDistributor(undefined)
  })

  test('services.eventHub has no subscribe at runtime', () => {
    const { services } = installEventHubDistributor()
    assert.equal('subscribe' in services.eventHub, false)
    assert.equal('unsubscribe' in services.eventHub, false)
    assert.equal('attach' in services.eventHub, false)
    assert.equal('addSubscription' in services.eventHub, false)
    assert.deepEqual(Object.keys(services.eventHubRegistry), ['add'])
    setEventHubDistributor(undefined)
  })

  test('registers the in-process delivery backend', () => {
    const { distributor } = installEventHubDistributor()
    assert.equal(distributor.deliveryFor('local')?.name, 'local')
    setEventHubDistributor(undefined)
  })

  test('registry.add refuses a map that names no topics', () => {
    const { services } = installEventHubDistributor()
    assert.throws(
      () =>
        services.eventHubRegistry.add(
          { name: 'r', forward: () => {} },
          { topics: [] }
        ),
      /needs a map/
    )
    setEventHubDistributor(undefined)
  })

  const attachAndSubscribe = (
    distributor: ReturnType<typeof installEventHubDistributor>['distributor']
  ) => {
    const handler = {
      getChannel: () => ({ channelId: 'a', close() {} }) as any,
      send() {},
      sendBinary() {},
    } as any
    distributor.attach(handler, distributor.deliveryFor('local')!, undefined)
    distributor.addSubscription('a', 'news', {
      pikkuFuncId: 'news',
      wireType: 'http',
      wireId: 'GET:/news',
      input: {},
      session: undefined,
    })
  }

  test('starts the sweeper: an open subscription whose re-run fails is dropped', async () => {
    const { distributor, sweeper } = installEventHubDistributor({
      topics: () => ['news'],
      subscriptionRecheckMs: 10,
    })
    attachAndSubscribe(distributor)
    await new Promise((resolve) => setTimeout(resolve, 80))
    sweeper.stop()
    assert.equal(distributor.subscriptionCount(), 0)
    setEventHubDistributor(undefined)
  })

  test('a recheck interval of 0 leaves the sweeper off', async () => {
    const { distributor, sweeper } = installEventHubDistributor({
      topics: () => ['news'],
      subscriptionRecheckMs: 0,
    })
    attachAndSubscribe(distributor)
    await new Promise((resolve) => setTimeout(resolve, 40))
    sweeper.stop()
    assert.equal(distributor.subscriptionCount(), 1)
    setEventHubDistributor(undefined)
  })
})
