import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'

import '../.pikku/pikku-bootstrap.gen.js'

export const createConfig = pikkuConfig(async () => ({}))

export const createSingletonServices = pikkuServices(
  async (config, existingServices) => ({ ...existingServices, config })
)

export const createWireServices = pikkuWireServices(async () => ({}))
