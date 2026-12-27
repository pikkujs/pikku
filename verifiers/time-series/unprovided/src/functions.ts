import { pikkuSessionlessFunc } from '#pikku/function'
import { wireAddon } from '#pikku/addon'

wireAddon({ name: 'clinic', package: '@pikku/verifier-time-series-addon' })

export const relay = pikkuSessionlessFunc<void, { hi: string }>({
  expose: true,
  func: async (_services, _data, { rpc }) => rpc.invoke('clinic:hello'),
})
