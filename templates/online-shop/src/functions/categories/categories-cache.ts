import { defineCache } from '@pikku/core/cache'
import { ListCategoriesOutput } from './list-categories.function.js'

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
