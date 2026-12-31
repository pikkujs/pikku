import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Redis } from 'ioredis'
import type { AtomicFunction } from '@pikku/core/services'
import { createValkeyAtomicStore } from '../src/valkey-atomic-store.js'

const schema = {
  '~standard': {
    version: 1 as const,
    vendor: 'test',
    validate: (value: unknown) => ({ value }),
  },
}
const definition: AtomicFunction = {
  name: 'Example',
  description: 'Compile a store call',
  input: schema,
  output: schema,
}

test(
  'a stream kept until delivery cannot be given an expiry',
  { skip: !process.env.REDIS_URL ? 'REDIS_URL not set' : undefined },
  async () => {
    const redis = new Redis(process.env.REDIS_URL!)
    const prefix = `test-${crypto.randomUUID()}`
    try {
      const store = await createValkeyAtomicStore(
        (command, args) => redis.call(command, ...args),
        [
          {
            definition,
            keys: [{ input: 'stream' }],
            lua: 'store.append(keys[1], "f", "v")\nstore.expire(keys[1], 60000)\nreturn true',
          },
        ],
        prefix,
        'receipts'
      )
      await assert.rejects(
        store.run(definition, { stream: 'receipts' }),
        /cannot expire a protected stream/
      )
      assert.equal(await redis.exists(`${prefix}:receipts`), 0)
      assert.equal(await store.run(definition, { stream: 'other' }), true)
    } finally {
      await redis.del(`${prefix}:receipts`, `${prefix}:other`)
      await redis.quit()
    }
  }
)
