import { pikkuListFunc } from './list-helper.js'

type Private<T> = T & { readonly __classification__?: 'private' }
declare const email: Private<string>

// Private fields are for callers with a session.
export const ownPrivate = pikkuListFunc<{}, { email: string }, 'email'>({
  func: async () => ({ rows: [{ email }], nextCursor: null }),
})
export const publicPrivate = pikkuListFunc<{}, { email: string }, 'email'>({
  auth: false,
  func: async () => ({ rows: [{ email }], nextCursor: null }),
})
