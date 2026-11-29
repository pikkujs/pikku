import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'
import {
  ConsoleLogger,
  LocalSecretService,
  LocalVariablesService,
} from '@pikku/core/services'
import { CFWorkerSchemaService } from '@pikku/schema-cfworker'
import type { RequiredSingletonServices } from '#pikku/pikku-services.gen.js'

export const createConfig = pikkuConfig(async () => {
  return {}
})

/**
 * Something of the app's own that a job uses, built after whatever the host
 * provides and so stopped before it: a job still draining when it closes fails.
 */
export class AppResource {
  private stopped = false
  use(what: string): string {
    if (this.stopped) throw new Error(`app resource used after stop by ${what}`)
    return what
  }
  async stop(): Promise<void> {
    console.log('HOST_VERIFIER appResource:stop')
    this.stopped = true
  }
}

// No queue code: the queue is whatever the entry or a host module provides.
export const createSingletonServices = pikkuServices(
  async (config, existingServices): Promise<RequiredSingletonServices> => {
    const variables = existingServices?.variables || new LocalVariablesService()
    const secrets =
      existingServices?.secrets || new LocalSecretService(variables)
    const logger = existingServices?.logger ?? new ConsoleLogger()
    const schema = new CFWorkerSchemaService(logger)
    return {
      config,
      secrets,
      logger,
      variables,
      schema,
      appResource: new AppResource(),
    } as unknown as RequiredSingletonServices
  }
)

export const createWireServices = pikkuWireServices(async () => {
  return {}
})
