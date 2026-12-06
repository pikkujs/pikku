import { defineCache } from '@pikku/core/cache'
import { z } from 'zod'

export const ListCategoriesOutput = z.array(
  z.object({
    categoryId: z.string(),
    name: z.string(),
    slug: z.string(),
    description: z.string().nullable(),
  })
)

// @snippet start cache
defineCache({
  prefix: 'categories',
  schema: ListCategoriesOutput,
  ttl: '5min',
})
// A function destructures `cache` and names the prefix:
//   const cached = await cache.get('categories', 'all')
//   if (cached) return cached
//   ...load, then: await cache.set('categories', 'all', rows)
// @snippet end cache
