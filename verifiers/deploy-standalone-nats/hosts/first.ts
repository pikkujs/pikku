import {
  pikkuPlatformServices,
  pikkuServerLifecycle,
} from '@pikku/core/lifecycle'

/** The first of two stacked host modules. */
export const createPlatformServices = pikkuPlatformServices<{
  hostTag: string
  shared: string
}>(() => ({ hostTag: 'first', shared: 'from-first' }))

export const serverLifecycle = pikkuServerLifecycle({
  beforeStart: async () => console.log('HOST_VERIFIER first:beforeStart'),
  afterStart: async () => console.log('HOST_VERIFIER first:afterStart'),
  beforeStop: async () => console.log('HOST_VERIFIER first:beforeStop'),
  afterStop: async () => console.log('HOST_VERIFIER first:afterStop'),
})
