import {
  ConsoleLogger,
  TemplateEmailService,
  LocalSecretService,
  LocalVariablesService,
} from '@pikku/core/services'
import { CFWorkerSchemaService } from '@pikku/schema-cfworker'
import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'
import * as emails from '@pikku/verifiers-emails-package'

export const createConfig = pikkuConfig(async () => ({}))

export const createSingletonServices = pikkuServices(
  async (config, existingServices) => {
    const variables = existingServices?.variables ?? new LocalVariablesService()
    const secrets =
      existingServices?.secrets ?? new LocalSecretService(variables)
    const logger = existingServices?.logger ?? new ConsoleLogger()
    const emailService = new TemplateEmailService({
      emails,
      delegate: existingServices?.emailService,
    })
    return {
      config,
      variables,
      secrets,
      logger,
      schema: existingServices?.schema ?? new CFWorkerSchemaService(logger),
      emailService,
    }
  }
)

export const createWireServices = pikkuWireServices(async () => ({}))
