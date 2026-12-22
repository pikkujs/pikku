import { test } from 'node:test'
import assert from 'node:assert/strict'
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
