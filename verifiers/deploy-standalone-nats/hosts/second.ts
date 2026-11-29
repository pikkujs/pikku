import {
  pikkuPlatformServices,
  pikkuServerLifecycle,
} from '@pikku/core/lifecycle'

/** The second host module: it sees what the first returned, and replaces `shared`. */
export const createPlatformServices = pikkuPlatformServices<{
  hostTag: string
  shared: string
  sawFirst: string
}>((_env, services) => ({
  shared: 'from-second',
  sawFirst: services.hostTag ?? 'missing',
}))

export const serverLifecycle = pikkuServerLifecycle({
  beforeStart: async () => console.log('HOST_VERIFIER second:beforeStart'),
  afterStart: async () => console.log('HOST_VERIFIER second:afterStart'),
  beforeStop: async () => console.log('HOST_VERIFIER second:beforeStop'),
  afterStop: async () => console.log('HOST_VERIFIER second:afterStop'),
})
