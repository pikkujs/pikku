import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'
import { InMemoryCacheService } from '@pikku/core/services'
import type { RequiredSingletonServices } from '#pikku/pikku-services.gen.js'
import { TypedCacheService } from '#pikku/caches/pikku-caches.gen.js'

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
      cache: new TypedCacheService(
        existingServices?.cache ??
          new InMemoryCacheService({ maxEntries: config.cache?.maxEntries })
      ),
    }
  }
)

export const createWireServices = pikkuWireServices(async () => {
  return {}
})
