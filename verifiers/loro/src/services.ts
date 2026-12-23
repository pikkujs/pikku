import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'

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
      schema: existingServices.schema,
      workflowService: existingServices?.workflowService,
    }
  }
)

export const createWireServices = pikkuWireServices(async () => ({}))
