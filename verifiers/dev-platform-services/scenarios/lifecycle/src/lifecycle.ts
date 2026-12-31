import { pikkuServerLifecycle } from '#pikku/setup'
import { LocalVariablesService } from '@pikku/core/services'
import { log } from './hook-log.js'
import { tellEverybody } from './tell.function.js'

// `hostTag` reaches the app only when the platform services were loaded before
// createSingletonServices.
export const lifecycle = pikkuServerLifecycle({
  beforeStart: (services) =>
    log(
      `app:beforeStart hostTag=${(services as any).hostTag?.tag ?? 'missing'}`
    ),
  afterStart: async (services) => {
    await log('app:afterStart')
    if (!new LocalVariablesService().get<string>('PIKKU_APP_SENDS')) return
    const told = await tellEverybody.func(services as any, undefined, {} as any)
    await log(`app told ${told}`)
  },
  beforeStop: () => log('app:beforeStop'),
  afterStop: () => log('app:afterStop'),
})
