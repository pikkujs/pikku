import { pikkuSessionlessFunc, wireHTTP } from './core.js'

const route = <Out>(func: () => Promise<Out>) =>
  pikkuSessionlessFunc<{ id: string }, Out>({ func: async () => func() })

// Both outputs are unresolved at the same place: each route is reported.
wireHTTP({
  method: 'get',
  route: '/first',
  func: route(async () => ({ value: {} as Missing })),
})

wireHTTP({
  method: 'get',
  route: '/second',
  func: route(async () => ({ value: {} as Missing })),
})
