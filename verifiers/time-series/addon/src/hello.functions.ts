import { pikkuSessionlessFunc } from '#pikku/addon/function'

// Uses no named service, so an app without one can still call it.
export const hello = pikkuSessionlessFunc<void, { hi: string }>({
  expose: true,
  func: async () => ({ hi: 'there' }),
})
