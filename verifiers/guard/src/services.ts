import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'
import { InMemoryAgentRunStateService } from '@pikku/core/services'

export const createConfig = pikkuConfig(async () => ({}))

export const createSingletonServices = pikkuServices(
  async (config, existing) => {
    return {
      config,
      logger: existing.logger,
      variables: existing.variables,
      secrets: existing.secrets,
      agentRunner: existing?.agentRunner,
      agentRunState: new InMemoryAgentRunStateService(),
    }
  }
)

export const createWireServices = pikkuWireServices(async () => ({}))
