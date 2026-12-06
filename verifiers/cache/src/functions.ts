import { z } from 'zod'
import { defineCache } from '@pikku/core/cache'
import { pikkuSessionlessFunc } from '#pikku/function'

export const ItemsSchema = z.object({ names: z.array(z.string()) })

defineCache({ prefix: 'items', schema: ItemsSchema, ttl: '5min' })

/** How many times the "database" was asked, which a cache hit must not raise. */
let loads = 0
export const loadCount = (): number => loads

/** Reads through the cache; the load stands in for a database query. */
export const readItems = pikkuSessionlessFunc<
  void,
  { names: string[]; fromCache: boolean }
>({
  func: async ({ cache }) => {
    const cached = await cache.get('items', 'all')
    if (cached) return { ...cached, fromCache: true }
    loads++
    const names = ['a', 'b']
    await cache.set('items', 'all', { names })
    return { names, fromCache: false }
  },
})

/** Drops the cached list, as a write to it would. */
export const clearItems = pikkuSessionlessFunc<void, { cleared: true }>({
  func: async ({ cache }) => {
    await cache.del('items', 'all')
    return { cleared: true }
  },
})
