import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'

export const createConfig = pikkuConfig(async () => ({}))

export const createSingletonServices = pikkuServices(
  async (config, existingServices) => {
    const { variables, secrets, logger, schema } = existingServices
    if (!existingServices.messaging?.email) {
      throw new Error('The host did not pass messaging.email')
    }
    return {
      config,
      variables,
      secrets,
      logger,
      schema,
      messaging: {
        ...existingServices.messaging,
        email: existingServices.messaging.email,
      },
    }
  }
)

export const createWireServices = pikkuWireServices(async () => ({}))
