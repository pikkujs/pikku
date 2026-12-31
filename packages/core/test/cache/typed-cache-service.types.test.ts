import { test } from 'node:test'
import { TypedCacheService } from '../../src/services/typed-cache-service.js'
import { InMemoryCacheService } from '../../src/cache/in-memory-cache-service.js'

type Map = { dates: { input: string; output: Date } }

const cache = new TypedCacheService<Map>(new InMemoryCacheService(), {})

const typed = async (): Promise<void> => {
  await cache.set('dates', 'd', '2026-01-02')
  // @ts-expect-error set takes the schema's input side, a string
  await cache.set('dates', 'd', new Date())
  const read: Date | undefined = await cache.get('dates', 'd')
  // @ts-expect-error get returns the output side, a Date
  const wrong: string | undefined = await cache.get('dates', 'd')
  // @ts-expect-error 'other' is not a declared prefix
  await cache.del('other', 'd')
  void read
  void wrong
}

test('typed', () => {
  void typed
})
