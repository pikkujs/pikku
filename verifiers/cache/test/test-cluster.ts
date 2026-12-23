import { LocalVariablesService } from '@pikku/core/services'
import assert from 'node:assert/strict'
import { redisAIGatewayPlatformServices } from '@pikku/redis'
import { Cluster } from 'ioredis'
import { inventorySnapshot, labelItem } from '../src/inventory.atomic.js'
import { reserveStock } from '../src/stock.atomic.js'
import { atomicFunctions } from '../.pikku/atomic/pikku-atomic.gen.js'

const urls = new LocalVariablesService()
  .get<string>('VALKEY_CLUSTER_URLS')
  ?.split(',')
if (urls) {
  const cluster = new Cluster(
    urls.map((url) => ({
      host: new URL(url).hostname,
      port: Number(new URL(url).port),
    }))
  )
  const prefix = 'test-' + crypto.randomUUID()
  const key = (name: string) => `{${prefix}}:${name}`
  const open = (connection: string[]) =>
    redisAIGatewayPlatformServices(
      {
        prefix,
        atomicFunctions,
        connection: async () => ({ url: connection }),
      },
      {},
      { requiredServices: ['aiGateway'] }
    )
  const opened = await Promise.all([
    open(urls),
    open(['redis://127.0.0.1:1', ...urls]),
  ])
  try {
    const [first, second] = opened.map((services) => services.aiGatewayCache!)
    await cluster.hset(key('stock'), 'mug', 3)
    const replies = await Promise.all(
      [first!, second!].map((cache) =>
        cache.atomicStore.run(reserveStock, { sku: 'mug', units: 2 })
      )
    )
    assert.equal(replies.filter((reply) => reply.accepted).length, 1)
    assert.equal(await cluster.hget(key('stock'), 'mug'), '1')

    await Promise.all(
      cluster.nodes('master').map((node) => node.call('FUNCTION', 'FLUSH'))
    )
    await first!.atomicStore.run(labelItem, {
      sku: 'mug',
      version: 0,
      label: 'blue',
      stream: 'history',
    })
    assert.equal(
      (await second!.atomicStore.run(inventorySnapshot, { limit: 10 })).stock
        .mug,
      1
    )
    for (const node of cluster.nodes('master')) {
      const libraries = (await node.call('FUNCTION', 'LIST')) as unknown[]
      assert.equal(libraries.length, 1)
    }

    const cached = opened[0]!.assignmentCache!
    await cached.set('version', 1, { ttl: 60 })
    assert.equal(await opened[1]!.assignmentCache!.get('version'), 1)
    assert.equal(await first!.durability(), 'strict')
    const [node] = cluster.nodes('master')
    await node!.config('SET', 'appendfsync', 'everysec')
    assert.equal(await first!.durability(), 'standard')
    await node!.config('SET', 'appendfsync', 'always')
  } finally {
    for (const { aiGatewayCache } of opened) aiGatewayCache?.stop?.()
    const keys = await Promise.all(
      cluster.nodes('master').map((node) => node.keys(key('*')))
    )
    if (keys.flat().length) await cluster.del(...keys.flat())
    cluster.disconnect()
  }
  console.log('Valkey cluster checks passed')
}
