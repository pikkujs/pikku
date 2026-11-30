/**
 * @module @pikku/queue-nats/platform-services
 *
 * A host platform services module: a host names it with
 * `pikku deploy plan --platformServices @pikku/queue-nats/platform-services`
 * (or `pikku ci`), and a build whose app has no NATS code of its own runs its
 * queue and scheduler on the stage's NATS stream.
 */
import {
  pikkuPlatformServices,
  pikkuServerLifecycle,
} from '@pikku/core/lifecycle'
import type { CoreSingletonServices } from '@pikku/core/types'
import { connectNats, type NatsLifecycle } from './nats-service.js'

type NatsHostServices = CoreSingletonServices & {
  natsLifecycle?: NatsLifecycle
}

/**
 * With `NATS_URL` in the environment, connects to the stage's stream as
 * {@link connectNats} does and returns its `queueService`, `schedulerService`
 * and `natsLifecycle`; a missing user, password, project or stage refuses to
 * start. Without `NATS_URL` it returns nothing, so the build keeps the
 * in-memory services it already has and the same artifact runs anywhere.
 */
export const createPlatformServices = pikkuPlatformServices<NatsHostServices>(
  async (env, services) =>
    env.NATS_URL ? await connectNats(services.logger, env) : {}
)

/**
 * Starts the queue workers in `afterStart`: after the singletons exist and
 * after the app's own `beforeStart`, so a job already waiting on the stream
 * never runs before the app's start-up work. Drains the workers and the
 * recurring fires (up to 10s) before the app's services stop. Does nothing when NATS was
 * not connected.
 */
export const serverLifecycle = pikkuServerLifecycle<NatsHostServices>({
  afterStart: async ({ natsLifecycle, logger }) => {
    await natsLifecycle?.registerQueues(logger)
  },
  beforeStop: async ({ natsLifecycle }) => {
    await natsLifecycle?.drain?.()
  },
})
