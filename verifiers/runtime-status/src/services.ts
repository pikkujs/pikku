import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'

export const createConfig = pikkuConfig(async () => ({}))

export const createSingletonServices = pikkuServices(
  async (config, existingServices) => ({
    variables: existingServices.variables,
    config,
    logger: existingServices.logger,
    secrets: existingServices.secrets,
    triggerSourceStore: existingServices.triggerSourceStore,
  })
)

export const createWireServices = pikkuWireServices(async () => ({}) as any)
