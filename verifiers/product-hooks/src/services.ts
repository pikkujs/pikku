import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'
import type { RequiredSingletonServices } from '#pikku/pikku-services.gen.js'

export const createConfig = pikkuConfig(async () => {
  return {}
})

export const createSingletonServices = pikkuServices(
  async (config, existingServices): Promise<RequiredSingletonServices> => {
    const { variables, secrets, logger, schema } = existingServices
    return {
      config,
      secrets,
      logger,
      variables,
      schema,
    } as unknown as RequiredSingletonServices
  }
)

export const createWireServices = pikkuWireServices(async () => {
  return {}
})
