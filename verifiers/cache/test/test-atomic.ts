import { LocalVariablesService } from '@pikku/core/services'
import assert from 'node:assert/strict'
import {
  createValkeyAtomicStore,
  redisAIGatewayPlatformServices,
  RedisAIGatewayCacheService,
} from '@pikku/redis'
import { Redis } from 'ioredis'
import {
  countExpired,
  inventorySnapshot,
  labelItem,
  reserveItems,
} from '../src/inventory.atomic.js'
import { reserveStock } from '../src/stock.atomic.js'
import { atomicFunctions } from '../.pikku/atomic/pikku-atomic.gen.js'

assert.equal(atomicFunctions.length, 5)
const reserve = atomicFunctions.find((op) => op.definition === reserveStock)
assert.match(reserve!.lua, /store.decrement/)

const url = new LocalVariablesService().get<string>('VALKEY_URL')
if (url) {
  const redis = new Redis(url)
  const prefix = 'test-' + crypto.randomUUID()
  const key = prefix + ':stock'
  const commands: string[] = []
  try {
    const platform = await redisAIGatewayPlatformServices(
      { prefix, atomicFunctions, connection: async () => ({ url }) },
      {},
      { requiredServices: ['aiGateway'] }
    )
    const { aiGatewayCache, assignmentCache } = platform
    assert.ok(aiGatewayCache && assignmentCache)
    try {
      await assignmentCache.set('version', 1, { ttl: 60 })
      assert.equal(await assignmentCache.get('version'), 1)
      await assignmentCache.del('version')
      await redis.hset(key, 'mug', 2)
      const reservation = await aiGatewayCache.atomicStore.run(reserveStock, {
        sku: 'mug',
        units: 1,
      })
      assert.equal(reservation.remaining, 1)
    } finally {
      aiGatewayCache.stop?.()
    }
    await assert.rejects(assignmentCache.get('version'))
    assert.equal(await redis.hget(key, 'mug'), '1')

    const send = (command: string, args: string[]) => {
      commands.push(command)
      return redis.call(command, ...args)
    }
    const stores = await Promise.all(
      [0, 1].map(() => createValkeyAtomicStore(send, atomicFunctions, prefix))
    )
    const sku = 'mug'
    await redis.hset(key, sku, 3)
    commands.length = 0
    await assert.rejects(
      stores[0]!.run(reserveStock, { sku, units: 0 }),
      /Invalid atomic input/
    )
    const replies = await Promise.all(
      stores.map((store) => store.run(reserveStock, { sku, units: 2 }))
    )
    assert.equal(replies.filter((result) => result.accepted).length, 1)
    assert.deepEqual(commands, ['FCALL', 'FCALL'])
    assert.equal(await redis.hget(key, sku), '1')
    const max = Number.MAX_SAFE_INTEGER
    await redis.hset(key, sku, String(max))
    const { remaining } = await stores[0]!.run(reserveStock, { sku, units: 1 })
    assert.equal(remaining, max - 1)
    assert.equal(await redis.hget(key, sku), String(max - 1))
    commands.length = 0
    const store = stores[0]!
    const snapshot = (limit: number) => store.run(inventorySnapshot, { limit })
    assert.deepEqual(await snapshot(1), {
      expired: [],
      stock: { mug: max - 1 },
      pending: 0,
      events: 0,
    })
    const count = () => store.run(countExpired, { limit: 2 })
    assert.equal(await count(), false)
    assert.equal(await redis.exists(prefix + ':metrics'), 0)
    await redis.zadd(prefix + ':holds', 0, 'a', 1, 'b', max, 'later')
    assert.equal(await count(), true)
    assert.equal(await redis.hget(prefix + ':metrics', 'expired'), '2')
    await redis.hset(key, 'other', 5)
    await assert.rejects(snapshot(1), /counter limit/)
    await assert.rejects(snapshot(0), /limit/)
    await assert.rejects(snapshot(1001), /limit/)
    await redis.hdel(key, 'other')
    assert.deepEqual((await snapshot(1)).expired, ['a'])
    const label = (version: number, value: string | null) =>
      store.run(labelItem, { sku, version, label: value, stream: 'history' })
    assert.ok(commands.every((command) => command === 'FCALL'))
    const gateway = await RedisAIGatewayCacheService.create(
      send,
      atomicFunctions,
      prefix
    )
    await redis.xadd(prefix + ':receipts', '*', 'receipt', '{"id":"keep"}')
    const restricted = new URL(url)
    restricted.username = 'no-info'
    restricted.password = 'secret'
    await redis.acl(
      'SETUSER',
      'no-info',
      'on',
      '>secret',
      '~*',
      '+@all',
      '-info'
    )
    const denied = await RedisAIGatewayCacheService.connect(
      restricted.href,
      atomicFunctions,
      prefix
    )
    denied.aiGatewayCache.stop()
    await redis.acl('DELUSER', 'no-info')
    const receipts = await gateway.receipts(2)
    await assert.rejects(
      gateway.atomicStore.run(labelItem, {
        sku,
        version: 0,
        label: 'lost',
        stream: 'receipts',
      }),
      /Gateway cache unavailable/
    )
    assert.deepEqual(await gateway.receipts(2), receipts)
    assert.equal(await redis.exists(prefix + ':versions'), 0)
    commands.length = 0
    assert.equal(await label(0, 'first'), true)
    assert.equal(await label(0, 'stale'), false)
    assert.deepEqual(await snapshot(10), {
      expired: ['a', 'b'],
      stock: { mug: max - 1 },
      pending: 1,
      events: 1,
    })
    assert.equal(await label(1, null), true)
    assert.equal(await redis.hget(prefix + ':labels', sku), null)
    await redis.set(prefix + ':labels', 'wrong type')
    await assert.rejects(label(2, 'lost'), /incompatible key type/)
    assert.equal(await redis.hget(prefix + ':versions', sku), '2')
    assert.equal(await redis.xlen(prefix + ':history'), 2)
    assert.ok(commands.every((command) => command === 'FCALL'))
    await redis.hset(prefix + ':versions', sku, String(max - 1))
    await redis.del(prefix + ':labels')
    assert.equal(await label(max - 1, 'last'), true)
    const [event] = await redis.xrevrange(
      prefix + ':history',
      '+',
      '-',
      'COUNT',
      1
    )
    assert.ok(event)
    const [, fields] = event
    assert.equal(fields[fields.indexOf('version') + 1], String(max))
    await assert.rejects(label(max, 'overflow'))
    assert.equal(await redis.hget(prefix + ':labels', sku), 'last')
    assert.equal(await redis.xlen(prefix + ':history'), 3)
    // Keep the measurements and operation in one transaction so another
    // client's commands cannot affect the deltas.
    const measured = await createValkeyAtomicStore(
      async (command, args) => {
        if (command !== 'FCALL') return send(command, args)
        const records = await redis
          .multi()
          .info('commandstats')
          .call(command, ...args)
          .info('commandstats')
          .exec()
        assert.ok(records)
        for (const [error] of records) if (error) throw error
        const calls = (index: number, cmd: string) =>
          Number(
            String(records[index]![1]).match(
              new RegExp('cmdstat_' + cmd + ':calls=(\\d+)')
            )?.[1] ?? 0
          )
        assert.equal(
          calls(2, 'hget') - calls(0, 'hget'),
          2,
          'one read per item'
        )
        assert.equal(
          calls(2, 'hset') - calls(0, 'hset'),
          1,
          'one write for the order'
        )
        return records[1]![1]
      },
      atomicFunctions,
      prefix
    )
    const items = [
      { sku, units: 1 },
      { sku: 'bowl', units: 3 },
    ]
    await redis.hset(key, sku, 3, 'bowl', 5)
    assert.equal(await measured.run(reserveItems, { items }), true)
    assert.deepEqual(await redis.hgetall(key), { mug: '2', bowl: '2' })
    assert.equal(await store.run(reserveItems, { items }), false)
    await assert.rejects(
      store.run(reserveItems, { items: [items[0]!, items[0]!] }),
      /duplicate field write/
    )
    await assert.rejects(
      store.run(reserveItems, { items: Array(65).fill(items[0]) }),
      /at most 64 items/
    )
    assert.deepEqual(await redis.hgetall(key), { mug: '2', bowl: '2' })
    console.log('Concurrent stock reservation and bounded snapshot passed')
  } finally {
    await redis.del(
      key,
      ...['receipts', 'metrics', 'holds', 'labels', 'history', 'versions'].map(
        (suffix) => prefix + ':' + suffix
      )
    )
    await redis.quit()
  }
}
