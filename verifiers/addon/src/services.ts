import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'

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
      greetingStore: { greet: (name: string) => `Hello from store, ${name}!` },
      auditSink: { record: () => {} },
    }
  }
)

export const createWireServices = pikkuWireServices(async ({ logger }) => {
  return {} as any
})
