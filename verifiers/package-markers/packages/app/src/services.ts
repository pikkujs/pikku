import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'

export const createConfig = pikkuConfig(async () => ({}))

export const createSingletonServices = pikkuServices(
  async (config, existingServices) => ({
    config,
    logger: existingServices.logger,
    stamper: { stamp: (text: string) => `[stamped] ${text}` },
  })
)

export const createWireServices = pikkuWireServices(async () => ({}))
