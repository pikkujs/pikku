import { pikkuListFunc, wireHTTP, wireQueueWorker } from './list-helper.js'

// A list function needs a session, like a pikkuFunc.
export const ownItems = pikkuListFunc<{}, { id: string }>({
  expose: true,
  func: async () => ({ rows: [], nextCursor: null }),
})

export const signedInItems = pikkuListFunc<{}, { id: string }>({
  auth: true,
  func: async () => ({ rows: [], nextCursor: null }),
})

// Only its own `auth: false` makes it public.
export const publicItems = pikkuListFunc<{}, { id: string }>({
  auth: false,
  func: async () => ({ rows: [], nextCursor: null }),
})
wireHTTP({ method: 'get', route: '/public', func: publicItems, auth: false })

// The handler cannot be read, so only `auth` says who may call it.
const makeHandler = () => async () => ({ rows: [], nextCursor: null })
export const builtItems = pikkuListFunc<{}, { id: string }>({
  func: makeHandler(),
})
export const builtPublicItems = pikkuListFunc<{}, { id: string }>({
  auth: false,
  func: makeHandler(),
})

// Written inline in its wiring, it is still a list function.
wireQueueWorker({
  name: 'inline',
  func: pikkuListFunc<{}, { id: string }, 'id'>({
    func: async () => ({ rows: [], nextCursor: null }),
  }),
})
wireQueueWorker({
  name: 'inline-public',
  func: pikkuListFunc<{}, { id: string }, 'id'>({
    auth: false,
    func: async () => ({ rows: [], nextCursor: null }),
  }),
})
