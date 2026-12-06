import {
  ConsoleLogger,
  LocalEmailService,
  LocalSecretService,
  LocalVariablesService,
} from '@pikku/core/services'
import { CFWorkerSchemaService } from '@pikku/schema-cfworker'
import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'
import { reloadingRender } from './lib/built-emails.js'
import { TemplateEmailService } from './lib/email-service.js'

// `pikku dev` passes a logging service: the built emails are read again when the watch build rewrote them.
const emailRenderer = (injected: unknown) =>
  injected instanceof LocalEmailService ? reloadingRender() : undefined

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
