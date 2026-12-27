import { pikkuListFunc, wireHTTP } from './list-helper.js'

// The route is public but the list function never said it is.
export const guardedItems = pikkuListFunc<{}, { id: string }>({
  func: async () => ({ rows: [], nextCursor: null }),
})
wireHTTP({ method: 'get', route: '/guarded', func: guardedItems, auth: false })
