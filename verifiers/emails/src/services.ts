import {
  ConsoleLogger,
  LocalEmailService,
  LocalSecretService,
  LocalVariablesService,
} from '@pikku/core/services'
import { CFWorkerSchemaService } from '@pikku/schema-cfworker'
import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'
import { TemplateEmailService, type EmailRender } from './lib/email-service.js'

const emailRenderer = async (injected: unknown) => {
  if (!(injected instanceof LocalEmailService)) return undefined
  const dev = '@pikku/verifiers-emails-package/dev'
  return (await import(dev)).renderEmail as EmailRender
}

export const createConfig = pikkuConfig(async () => ({}))

export const createSingletonServices = pikkuServices(
  async (config, existingServices) => {
    const variables = existingServices?.variables ?? new LocalVariablesService()
    const secrets =
      existingServices?.secrets ?? new LocalSecretService(variables)
    const logger = existingServices?.logger ?? new ConsoleLogger()
    const emailService = new TemplateEmailService({
      delegate: existingServices?.emailService ?? new LocalEmailService(),
      render: await emailRenderer(existingServices?.emailService),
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
