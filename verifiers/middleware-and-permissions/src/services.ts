import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'
import { LogLevel } from '@pikku/core/services'
import { CustomLogger } from './services/custom-logger.service.js'

export const createConfig = pikkuConfig(async () => {
  return {
    logLevel: LogLevel.debug,
  }
})

export const createSingletonServices = pikkuServices(
  async (config, existingServices) => {
    const logger = new CustomLogger()

    return {
      variables: existingServices.variables,
      config,
      logger,
      secrets: existingServices.secrets,
      greetingStore: { greet: (name: string) => `Hello from store, ${name}!` },
      auditSink: { record: () => {} },
    }
  }
)

export const createWireServices = pikkuWireServices(
  async (_services, _session) => {
    return {} as any
  }
)
