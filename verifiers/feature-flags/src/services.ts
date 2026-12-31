import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'
import { InMemoryFeatureFlagStore } from './flag-store.js'
import { UnusedScopeService } from './scope-service.js'
import type { RequiredSingletonServices } from '#pikku/pikku-services.gen.js'

export const featureFlags = new InMemoryFeatureFlagStore({ ttlMs: 0 })

export const createConfig = pikkuConfig(async () => {
  return {}
})

export const createSingletonServices = pikkuServices(
  async (config, existingServices): Promise<RequiredSingletonServices> => {
    const { variables, secrets, logger } = existingServices
    const schema = existingServices.schema

    return {
      config,
      secrets,
      logger,
      variables,
      schema,
      scopeService: new UnusedScopeService(),
      featureFlags,
    }
  }
)

export const createWireServices = pikkuWireServices(async () => {
  return {}
})
