import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pikkuAtomicFunc } from '@pikku/core/services'
import { z } from 'zod'
import { RedisAIGatewayCacheService } from '../src/redis-ai-gateway-cache-service.js'

test('gateway cache scopes reads and acknowledgements to the host namespace', async () => {
  const calls: string[][] = []
  const payload = JSON.stringify({ id: 'job' })
  const cache = await RedisAIGatewayCacheService.create(
    async (cmd, args) => {
      calls.push([cmd, ...args])
      if (cmd === 'HMGET') return [null, payload]
      if (cmd === 'XRANGE') return [['12-1', ['receipt', payload]]]
      return 1
    },
    [],
    'test'
  )
  assert.deepEqual(await cache.pending([]), [])
  assert.deepEqual(await cache.pending(['missing', 'job']), [{ id: 'job' }])
  assert.deepEqual(await cache.receipts(4), [
    { id: 'job', payload, cursor: '12-1' },
  ])
  await cache.acknowledge([])
  await cache.acknowledge(['12-1'])
  assert.deepEqual(calls, [
    ['HMGET', 'test:pending', 'missing', 'job'],
    ['XRANGE', 'test:receipts', '-', '+', 'COUNT', '4'],
    ['XDEL', 'test:receipts', '12-1'],
  ])
})

test('gateway storage fails closed for eviction or an unrelated pending record', async () => {
  const cache = await RedisAIGatewayCacheService.create(
    async (cmd) =>
      cmd === 'CONFIG'
        ? ['maxmemory-policy', 'allkeys-lru']
        : ['{"id":"other"}'],
    [],
    'test'
  )
  await assert.rejects(cache.durability(), /noeviction/)
  await assert.rejects(cache.pending(['job']), /Invalid pending attempt/)
})

test('gateway cache requires a host namespace before accessing Valkey', async () => {
  for (const prefix of ['', ' ', 'gateway:other', undefined]) {
    await assert.rejects(
      RedisAIGatewayCacheService.create(
        async () => assert.fail('unexpected command'),
        [],
        prefix!
      ),
      /gateway prefix/i
    )
  }
})

test('functions missing from a replaced server are installed again', async () => {
  const definition = pikkuAtomicFunc({
    name: 'noop',
    input: z.object({}),
    output: z.boolean(),
    func: async () => true,
  })
  let libraries: unknown[] = []
  const calls: string[] = []
  const cache = await RedisAIGatewayCacheService.create(
    async (command, args) => {
      calls.push(command === 'FUNCTION' ? args[0]! : command)
      if (args[0] === 'LIST') return libraries
      if (args[0] === 'LOAD') return (libraries = ['library'])
      if (!libraries.length) throw new Error('ERR Function not found')
      return 'true'
    },
    [{ definition, keys: [], lua: 'return true' }],
    'test'
  )
  libraries = []
  assert.equal(await cache.atomicStore.run(definition, {}), true)
  assert.deepEqual(calls, ['LIST', 'LOAD', 'FCALL', 'LIST', 'LOAD', 'FCALL'])
})
