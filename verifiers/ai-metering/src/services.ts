import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'

export const createConfig = pikkuConfig(async () => ({}))

export const createSingletonServices = pikkuServices(
  async (config, existing) => {
    return {
      config,
      logger: existing.logger,
      variables: existing.variables,
      secrets: existing.secrets,
      agentRunner: existing?.agentRunner,
      agentRunState: existing.agentRunState,
    }
  }
)

export const createWireServices = pikkuWireServices(async () => ({}))
