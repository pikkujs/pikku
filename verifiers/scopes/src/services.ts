import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'
import { InMemoryScopeService } from './scope-service.js'
import type { RequiredSingletonServices } from '#pikku/pikku-services.gen.js'

export const createConfig = pikkuConfig(async () => {
  return {}
})

export const createSingletonServices = pikkuServices(
  async (config, existingServices): Promise<RequiredSingletonServices> => {
    const { variables, secrets, logger } = existingServices
    const schema = existingServices.schema
    const scopeService = new InMemoryScopeService()

    return {
      config,
      secrets,
      logger,
      variables,
      schema,
      scopeService,
    }
  }
)

export const createWireServices = pikkuWireServices(async () => {
  return {}
})
