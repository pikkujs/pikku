import test from 'node:test'
import assert from 'node:assert/strict'
import { redisAIGatewayPlatformServices } from '../src/ai-gateway-platform-services.js'
import { RedisAIGatewayCacheService } from '../src/redis-ai-gateway-cache-service.js'

const options = {
  atomicFunctions: [],
  connection: async (): Promise<never> => {
    throw new Error('unexpected connection')
  },
}
const requiredServices = ['aiGateway']

test('unused or injected caches skip connection lookup', async () => {
  assert.deepEqual(
    await redisAIGatewayPlatformServices(options, {}, { requiredServices: [] }),
    {}
  )
  const cache = await RedisAIGatewayCacheService.create(
    async () => [],
    [],
    'test'
  )
  assert.deepEqual(
    await redisAIGatewayPlatformServices(
      options,
      { aiGatewayCache: cache },
      { requiredServices }
    ),
    {}
  )
  cache.stop()
  assert.deepEqual(await cache.receipts(1), [])
})

test('gateway cache requires a namespace before opening a connection', async () => {
  await assert.rejects(
    async () =>
      redisAIGatewayPlatformServices(options, {}, { requiredServices }),
    /AI_GATEWAY_PREFIX/
  )
})
