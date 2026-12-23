import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  createEventHubDistributor,
  createLocalDeliveryBackend,
} from '@pikku/core/internal/event-hub'
import {
  PG_NOTIFY_MAX_BYTES,
  PgClusterRelay,
  type PgNotifyClient,
} from '../src/pg-cluster-relay.js'

/** A stand-in for one Postgres database: every client listening on a channel hears every notify, the notifier included, as Postgres does. */
const createBus = () => {
  const listeners: Array<(payload: string) => void> = []
  const notified: string[] = []
  const client = (): PgNotifyClient => ({
    listen: async (_channel, onNotify) => {
      listeners.push(onNotify)
      return {
        async unlisten() {
          listeners.splice(listeners.indexOf(onNotify), 1)
        },
      }
    },
    notify: async (_channel, payload) => {
      notified.push(payload)
      for (const listener of listeners) listener(payload)
    },
  })
  return { client, notified, listeners }
}

const instance = async (
  bus: ReturnType<typeof createBus>,
  instanceId: string,
  declared: readonly string[] = ['order:${string}']
) => {
  const errors: unknown[] = []
  const distributor = createEventHubDistributor({
    topics: () => declared,
    onError: (error) => errors.push(error),
  })
  distributor.registerDelivery(createLocalDeliveryBackend())
  const relay = new PgClusterRelay(bus.client(), { instanceId })
  await distributor.connectRelay(relay, 'subscriptions')
  const received: Array<{ data: unknown; isBinary?: boolean }> = []
  const handler = {
    getChannel: () => ({ channelId: `ch-${instanceId}` }) as any,
    send: (data: unknown, isBinary?: boolean) => {
      received.push({ data, isBinary })
    },
    sendBinary: (data: unknown) => {
      received.push({ data, isBinary: true })
    },
  } as any
  distributor.attach(handler, distributor.deliveryFor('local')!, undefined)
  distributor.addSubscription(`ch-${instanceId}`, 'order:7', {
    pikkuFuncId: 'orderEvents',
    wireType: 'http',
    wireId: 'GET:/orders/events',
    input: {},
    session: undefined,
  })
  return { distributor, received, errors }
}

describe('PgClusterRelay', () => {
  test('an event published on one instance reaches the other once, and the first once', async () => {
    const bus = createBus()
    const a = await instance(bus, 'a')
    const b = await instance(bus, 'b')

    await a.distributor.publish('order:7', { paid: true })

    assert.equal(
      a.received.length,
      1,
      'its own notification is not delivered again'
    )
    assert.equal(b.received.length, 1)
    assert.equal(b.received[0]!.data, '{"paid":true}')
    assert.equal(b.errors.length, 0)
  })

  test('an inbound event is never relayed again', async () => {
    const bus = createBus()
    const a = await instance(bus, 'a')
    const b = await instance(bus, 'b')

    await a.distributor.publish('order:7', { n: 1 })

    assert.equal(bus.notified.length, 1)
  })

  test('a payload over 8 kB is refused with the topic named, and the local delivery still happens', async () => {
    const bus = createBus()
    const a = await instance(bus, 'a')
    const b = await instance(bus, 'b')

    await a.distributor.publish('order:7', {
      blob: 'x'.repeat(PG_NOTIFY_MAX_BYTES),
    })

    assert.equal(a.received.length, 1)
    assert.equal(b.received.length, 0)
    assert.equal(bus.notified.length, 0, 'nothing was sent to Postgres')
    assert.equal(a.errors.length, 1)
    assert.match((a.errors[0] as Error).message, /"order:7".*limit is 7999/)
  })

  test('a binary payload keeps isBinary across instances', async () => {
    const bus = createBus()
    const a = await instance(bus, 'a')
    const b = await instance(bus, 'b')

    await a.distributor.publish('order:7', Buffer.from([1, 2, 3]), {
      isBinary: true,
    })

    assert.equal(b.received.length, 1)
    assert.equal(b.received[0]!.isBinary, true)
    assert.deepEqual([...(b.received[0]!.data as Uint8Array)], [1, 2, 3])
  })

  test('an undeclared inbound topic is dropped', async () => {
    const bus = createBus()
    const b = await instance(bus, 'b')
    const inject = (topic: string) =>
      bus.listeners.forEach((listener) =>
        listener(
          JSON.stringify({
            instanceId: 'rogue',
            namespace: 'subscriptions',
            topic,
            isBinary: false,
            data: '{}',
          })
        )
      )

    inject('invoice:1')
    inject('order:7')

    assert.equal(b.received.length, 1, 'only the declared topic arrived')
    assert.equal(b.errors.length, 1)
    assert.match((b.errors[0] as Error).message, /invoice:1/)
  })

  test('garbage on the channel is ignored', async () => {
    const bus = createBus()
    const b = await instance(bus, 'b')
    for (const raw of [
      'not json',
      'null',
      '{}',
      JSON.stringify({
        instanceId: 'other',
        namespace: 'subscriptions',
        topic: 'order:7',
        isBinary: true,
        data: '%%%',
      }),
    ]) {
      bus.listeners.forEach((listener) => listener(raw))
    }
    assert.equal(b.received.length, 0)
    assert.equal(b.errors.length, 0)
  })

  test('two namespaces share a listener per node and remote deliveries never echo', async () => {
    const bus = createBus()
    const first = new PgClusterRelay(bus.client(), { instanceId: 'first' })
    const second = new PgClusterRelay(bus.client(), { instanceId: 'second' })
    const seen: unknown[] = []
    const topic = 'rooms/a:b'
    await first.subscribe('rooms', async () => {
      seen.push('echo')
    })
    const [unsubscribe] = await Promise.all([
      second.subscribe('rooms', async (key, data) => {
        seen.push(['rooms', key, data])
      }),
      second.subscribe('subscriptions', async (key, data) => {
        seen.push(['subscriptions', key, data])
      }),
    ])
    await assert.rejects(
      second.subscribe('rooms', async () => {}),
      /already has a listener/
    )
    assert.equal(bus.listeners.length, 2)
    await first.publish('rooms', topic, 'change')
    await first.publish('subscriptions', topic, new Uint8Array([0, 1]))
    unsubscribe()
    await first.publish('rooms', topic, 'late')
    assert.deepEqual(seen, [
      ['rooms', topic, 'change'],
      ['subscriptions', topic, new Uint8Array([0, 1])],
    ])
    await Promise.all([first.stop(), second.stop()])
    assert.equal(bus.listeners.length, 0)
  })
})
