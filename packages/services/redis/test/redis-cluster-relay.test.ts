import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import type { Redis } from 'ioredis'
import { RedisClusterRelay } from '../src/redis-cluster-relay.js'

test('Redis shares one subscriber per node and keeps the host publisher open', async () => {
  const subscribers = new Set<EventEmitter>()
  const redis = {
    duplicate() {
      const events = new EventEmitter()
      return Object.assign(events, {
        async subscribe(channel: string) {
          assert.equal(channel, 'editor')
          subscribers.add(events)
        },
        disconnect() {
          subscribers.delete(events)
        },
      })
    },
    async publish(channel: string, payload: string) {
      for (const node of subscribers) node.emit('message', channel, payload)
    },
  } as unknown as Redis
  const a = new RedisClusterRelay(redis, { channel: 'editor' })
  const b = new RedisClusterRelay(redis, { channel: 'editor' })
  const seen: unknown[] = []
  await a.subscribe('rooms', async () => {
    seen.push('echo')
  })
  await b.subscribe('rooms', async (topic, data) => {
    seen.push([topic, data])
  })
  await b.subscribe('subscriptions', async () => {
    seen.push('wrong namespace')
  })
  assert.equal(subscribers.size, 2)
  await a.publish('rooms', 'a:b', new Uint8Array([255, 0]))
  await b.stop()
  assert.equal(subscribers.size, 1)
  await a.publish('rooms', 'a:b', 'late')
  assert.deepEqual(seen, [['a:b', new Uint8Array([255, 0])]])
  await a.stop()
  assert.equal(subscribers.size, 0)
})
