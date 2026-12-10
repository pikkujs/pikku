import { pikkuConfig, pikkuServices } from '#pikku/setup'

export const createConfig = pikkuConfig(async () => {
  return {}
})

export const createSingletonServices = pikkuServices(
  async (config, existingServices) => {
    const { variables, secrets, logger, schema } = existingServices

    return {
      config,
      secrets,
      logger,
      variables,
      schema,
    }
  }
)
