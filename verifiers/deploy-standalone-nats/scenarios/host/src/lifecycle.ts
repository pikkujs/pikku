import { pikkuServerLifecycle } from '#pikku/setup'

export const serverLifecycle = pikkuServerLifecycle({
  beforeStart: async () => console.log('HOST_VERIFIER app:beforeStart'),
  afterStart: async () => console.log('HOST_VERIFIER app:afterStart'),
  beforeStop: async () => console.log('HOST_VERIFIER app:beforeStop'),
  afterStop: async () => console.log('HOST_VERIFIER app:afterStop'),
})
