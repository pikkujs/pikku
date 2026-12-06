import { pikkuSessionlessFunc } from '#pikku/function'
import { categoriesCache, ListCategoriesOutput } from './categories-cache.js'

// @snippet start listCategories
export const listCategories = pikkuSessionlessFunc({
  expose: true,
  description: 'List all product categories.',
  output: ListCategoriesOutput,
  func: async ({ cache, kysely }) => {
    const cached = await categoriesCache.get(cache, 'all')
    if (cached) return cached
    const categories = await kysely
      .selectFrom('category')
      .select(['categoryId', 'name', 'slug', 'description'])
      .orderBy('name')
      .execute()
    await categoriesCache.set(cache, 'all', categories)
    return categories
  },
})
// @snippet end listCategories
