// @snippet start platformServices
import { pikkuPlatformServices } from '@pikku/core/lifecycle'
import { LocalVariablesService } from '@pikku/core/services'

export const createPlatformServices = pikkuPlatformServices(
  (env, _services, { requiredServices }) =>
    requiredServices.includes('variables')
      ? { variables: new LocalVariablesService(env) }
      : {}
)
// @snippet end platformServices

// @snippet start composePlatformServices
import { composePlatformServices } from '@pikku/core/lifecycle'

const tagHost = {
  createPlatformServices: pikkuPlatformServices(() => ({ hostTag: 'local' })),
}

export const hostServices = (
  env: Record<string, string | undefined>,
  runtime: Record<string, unknown>
) =>
  composePlatformServices(
    [
      { name: './variables-host', module: { createPlatformServices } },
      { name: './tag-host', module: tagHost },
    ],
    env,
    runtime,
    { requiredServices: ['variables'] }
  )
// @snippet end composePlatformServices

// @snippet start composeServerLifecycles
import {
  composeServerLifecycles,
  pikkuServerLifecycle,
} from '@pikku/core/lifecycle'

const hostLifecycle = pikkuServerLifecycle({
  beforeStart: ({ logger }) => logger.info('the host starts first'),
  afterStop: ({ logger }) => logger.info('and stops last'),
})

export const hostThenApp = composeServerLifecycles([
  hostLifecycle,
  { beforeStart: ({ logger }) => logger.info('the app starts after it') },
])
// @snippet end composeServerLifecycles
