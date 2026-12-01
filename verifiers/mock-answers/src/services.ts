import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'
import {
  ConsoleLogger,
  LocalVariablesService,
  LocalSecretService,
} from '@pikku/core/services'
import { CFWorkerSchemaService } from '@pikku/schema-cfworker'

export const createConfig = pikkuConfig(async () => {
  return {}
})

export const createSingletonServices = pikkuServices(async (config) => {
  const variables = new LocalVariablesService()
  const logger = new ConsoleLogger()

  return {
    config,
    logger,
    variables,
    secrets: new LocalSecretService(variables),
    schema: new CFWorkerSchemaService(logger),
  }
})

export const createWireServices = pikkuWireServices(async () => ({}))
