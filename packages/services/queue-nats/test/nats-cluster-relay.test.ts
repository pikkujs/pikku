import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { NatsConnection } from '@nats-io/transport-node'
import { NatsClusterRelay } from '../src/nats-cluster-relay.js'

test('NATS broadcasts both namespaces on one concrete subject per node', async () => {
  const listeners = new Set<(data: string) => void>()
  let flushes = 0
  const connection = {
    subscribe(
      subject: string,
      {
        callback,
      }: { callback: (err: null, message: { string(): string }) => void }
    ) {
      assert.equal(subject, 'editor.live')
      const receive = (data: string) => callback(null, { string: () => data })
      listeners.add(receive)
      return {
        unsubscribe() {
          listeners.delete(receive)
        },
      }
    },
    async flush() {
      flushes++
    },
    publish(subject: string, data: string) {
      assert.equal(subject, 'editor.live')
      for (const listener of listeners) listener(data)
    },
  } as unknown as NatsConnection
  assert.throws(
    () => new NatsClusterRelay(connection, { subject: 'editor.>' }),
    /concrete/
  )
  const a = new NatsClusterRelay(connection, { subject: 'editor.live' })
  const b = new NatsClusterRelay(connection, { subject: 'editor.live' })
  const seen: unknown[] = []
  await a.subscribe('rooms', async () => {
    seen.push('echo')
  })
  await b.subscribe('rooms', async (topic, data) => {
    seen.push([topic, data])
  })
  await b.subscribe('subscriptions', async () => {
    seen.push('subscription')
  })
  assert.equal(flushes, 2)
  assert.equal(listeners.size, 2)
  await a.publish('rooms', 'wild.*.>', 'hello')
  await a.publish('subscriptions', 'wild.*.>', 'hello')
  await b.stop()
  await a.publish('rooms', 'late', 'ignored')
  assert.deepEqual(seen, [['wild.*.>', 'hello'], 'subscription'])
  await a.stop()
  assert.equal(listeners.size, 0)
})

test('failed NATS startup releases the subscription so the host can retry', async () => {
  let active = 0
  let fail = true
  const relay = new NatsClusterRelay({
    subscribe() {
      active++
      return {
        unsubscribe() {
          active--
        },
      }
    },
    async flush() {
      if (fail) throw new Error('offline')
    },
  } as unknown as NatsConnection)
  await assert.rejects(
    relay.subscribe('rooms', async () => {}),
    /offline/
  )
  assert.equal(active, 0)
  fail = false
  await relay.subscribe('rooms', async () => {})
  assert.equal(active, 1)
  await relay.stop()
  assert.equal(active, 0)
})
