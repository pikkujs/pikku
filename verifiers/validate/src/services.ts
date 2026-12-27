import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'
import { TypedVariablesService } from '@pikku/core/services'

export const createConfig = pikkuConfig(async () => {
  return {}
})

export const createSingletonServices = pikkuServices(
  async (config, existingServices) => ({
    config,
    variables: new TypedVariablesService(existingServices.variables, {}),
  })
)

export const createWireServices = pikkuWireServices(async () => ({}))
