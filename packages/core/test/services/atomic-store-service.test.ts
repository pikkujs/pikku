import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { StandardSchemaV1 } from '@standard-schema/spec'
import {
  createAtomicStore,
  pikkuAtomicFunc,
} from '../../src/services/atomic-store-service.js'

const schema: StandardSchemaV1<{ quantity: number }, { quantity: number }> = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate: (input) => {
      const quantity = (input as { quantity?: unknown })?.quantity
      return typeof quantity === 'number' && quantity > 0
        ? { value: { quantity } }
        : { issues: [{ message: 'invalid quantity' }] }
    },
  },
}

test('atomic execution validates both schemas and never runs the JS body', async () => {
  const operation = pikkuAtomicFunc({
    name: 'Stock',
    description: 'Test',
    input: schema,
    output: schema,
    func: async () => {
      throw new Error('unreachable')
    },
  })
  let calls = 0
  const store = createAtomicStore(async (op, data) => {
    calls++
    assert.equal(op, operation)
    return data
  })
  await assert.rejects(
    store.run(operation, { quantity: 0 }),
    /Invalid atomic input/
  )
  assert.equal(calls, 0)
  assert.deepEqual(await store.run(operation, { quantity: 2 }), { quantity: 2 })
  assert.equal(calls, 1)
  await assert.rejects(
    createAtomicStore(async () => null).run(operation, { quantity: 2 }),
    /Invalid atomic output/
  )
})
