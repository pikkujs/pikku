import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'
import { InMemoryWorkflowService } from '@pikku/core/services/in-memory-workflow'

import '../.pikku/pikku-bootstrap.gen.js'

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
      workflowService: new InMemoryWorkflowService(),
    }
  }
)

export const createWireServices = pikkuWireServices(async () => {
  return {} as any
})
