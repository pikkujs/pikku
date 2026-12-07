import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'
import {
  ConsoleLogger,
  InMemoryAgentRunStateService,
  LocalSecretService,
  LocalVariablesService,
} from '@pikku/core/services'

export const createConfig = pikkuConfig(async () => ({}))

export const createSingletonServices = pikkuServices(
  async (config, existing) => {
    const variables = new LocalVariablesService()
    return {
      config,
      logger: new ConsoleLogger(),
      variables,
      secrets: new LocalSecretService(variables),
      agentRunner: existing?.agentRunner,
      agentRunState: new InMemoryAgentRunStateService(),
    }
  }
)

export const createWireServices = pikkuWireServices(async () => ({}))
