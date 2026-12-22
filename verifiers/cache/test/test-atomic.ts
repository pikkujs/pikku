import { LocalVariablesService } from '@pikku/core/services'
import assert from 'node:assert/strict'
import { createValkeyAtomicStore } from '@pikku/redis'
import { Redis } from 'ioredis'
import { reserveStock } from '../src/stock.atomic.js'
import { atomicFunctions } from '../.pikku/atomic/pikku-atomic.gen.js'

assert.equal(atomicFunctions.length, 1)
assert.equal(atomicFunctions[0].definition, reserveStock)
assert.match(atomicFunctions[0].lua, /store.decrement/)

const url = new LocalVariablesService().get<string>('VALKEY_URL')
if (url) {
  const redis = new Redis(url)
  const prefix = 'test-' + crypto.randomUUID()
  const key = prefix + ':stock'
  const commands: string[] = []
  try {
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
    console.log('Concurrent stock reservation passed')
  } finally {
    await redis.del(key)
    await redis.quit()
  }
}
