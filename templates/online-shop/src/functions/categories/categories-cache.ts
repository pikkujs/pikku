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
export const categoriesCache = defineCache({
  prefix: 'categories',
  schema: ListCategoriesOutput,
  ttl: '5min',
})
// A function destructures `cache` and reads through the handle:
//   const cached = await categoriesCache.get(cache, 'all')
//   if (cached) return cached
//   ...load, then: await categoriesCache.set(cache, 'all', rows)
// @snippet end cache
