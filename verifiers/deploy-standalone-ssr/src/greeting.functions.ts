import { pikkuSessionlessFunc } from '#pikku/function'

export const getGreeting = pikkuSessionlessFunc<
  { name: string },
  { message: string; visitor: string }
>({
  expose: true,
  auth: false,
  func: async (_services, { name }, { http }) => ({
    message: `Hello ${name} from the pikku API`,
    visitor: http?.request?.cookie('visitor') ?? 'anonymous',
  }),
})

export const explode = pikkuSessionlessFunc<void, void>({
  expose: true,
  auth: false,
  func: async () => {
    throw new Error('internal-detail-7f3a')
  },
})
