import { itemsCache } from './functions.js'

/** Never called: it only has to type-check, and the wrong shape must not. */
export const wrongShape = () =>
  // @ts-expect-error `names` is a list of strings
  itemsCache.set(undefined, 'all', { names: 'a' })
