import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'
import '../../.pikku/pikku-bootstrap.gen.js'

export const createConfig = pikkuConfig(async () => {
  return {}
})

export const createSingletonServices = pikkuServices(
  async (config, existingServices) => {
    return {
      config,
      logger: existingServices.logger,
      variables: existingServices.variables,
      secrets: existingServices.secrets,
    }
  }
)

export const createWireServices = pikkuWireServices(async ({ logger }) => {
  return {} as any
})
