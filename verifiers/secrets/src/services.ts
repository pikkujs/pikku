import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'
import { LocalCredentialService } from '@pikku/core/services'
import type { RequiredSingletonServices } from '#pikku/pikku-services.gen.js'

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
      credentialService: new LocalCredentialService(),
    }
  }
)

export const createWireServices = pikkuWireServices(async () => {
  return {}
})
