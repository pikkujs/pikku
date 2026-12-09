import { pikkuSessionlessFunc } from '#pikku/function'
import { wireHTTP } from '#pikku/http'

export const greet = pikkuSessionlessFunc<
  { name: string },
  { greeting: string }
>({
  remote: true,
  func: async (_services, { name }) => ({ greeting: `Hello ${name}` }),
})

export const relay = pikkuSessionlessFunc<
  { name: string },
  { greeting: string }
>({
  func: async (_services, data, { rpc }) => await rpc!.invoke('greet', data),
})

wireHTTP({ route: '/relay', method: 'post', auth: false, func: relay })
