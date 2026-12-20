import { TemplateEmailService } from '@pikku/core/services'
import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'
import * as emails from '@pikku/verifiers-emails-package'

export const createConfig = pikkuConfig(async () => ({}))

export const createSingletonServices = pikkuServices(
  async (config, existingServices) => {
    const { variables, secrets, logger, schema } = existingServices
    const emailService = new TemplateEmailService({
      emails,
      delegate: existingServices?.messaging?.email,
    })
    return {
      config,
      variables,
      secrets,
      logger,
      schema,
      messaging: Object.assign({}, existingServices?.messaging, {
        email: emailService,
      }),
    }
  }
)

export const createWireServices = pikkuWireServices(async () => ({}))
