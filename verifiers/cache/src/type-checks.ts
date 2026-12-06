import type { TypedCacheService } from '../.pikku/caches/pikku-caches.gen.js'

/** Never called: it only has to type-check, and the wrong shape must not. */
export const wrongShape = (cache: TypedCacheService) =>
  // @ts-expect-error `names` is a list of strings
  cache.set('items', 'all', { names: 'a' })

/** Never called: a prefix nobody declared is not a cache. */
export const undeclared = (cache: TypedCacheService) =>
  // @ts-expect-error `other` is not declared with defineCache
  cache.get('other', 'all')
