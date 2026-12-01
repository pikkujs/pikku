import { pikkuSessionlessFunc } from '#pikku/function'

export const greet = pikkuSessionlessFunc<{ name: string }, { text: string }>({
  expose: true,
  auth: false,
  func: async (_services, { name }) => ({ text: `Hello ${name}` }),
})
