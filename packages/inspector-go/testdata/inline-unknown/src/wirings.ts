import { pikkuSessionlessFunc, wireHTTP, wireQueueWorker } from './core.js'

// Whatever the provider sent: the input says unknown itself, as the routes
// Pikku generates for a webhook source do.
wireHTTP({
  method: 'post',
  route: '/hooks/bank',
  auth: false,
  func: pikkuSessionlessFunc({
    func: async (_services, _data: Record<string, unknown>) => undefined,
  }),
})

// A job whose payload is unknown by design, as the incoming-webhooks worker's.
wireQueueWorker({
  name: 'incoming',
  func: pikkuSessionlessFunc({
    func: async (
      _services,
      _data: { source: string; event: { name: string; data: unknown } }
    ) => ({ meta: {} as unknown }),
  }),
})

// An element that admits nothing was not written as unknown: still a PKU492.
wireHTTP({
  method: 'get',
  route: '/gone',
  func: pikkuSessionlessFunc({
    func: async (_services, _data: { id: string }) => ({ tags: [] as never[] }),
  }),
})
