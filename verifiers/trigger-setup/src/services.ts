import { pikkuConfig, pikkuServices, pikkuWireServices } from '#pikku/setup'
import {
  IncomingWebhookService,
  LocalCredentialService,
  QueueWebhookService,
} from '@pikku/core/services'
import { InMemoryQueueService } from '@pikku/core/services/in-memory-queue'
import type { RequiredSingletonServices } from '#pikku/pikku-services.gen.js'

export const createConfig = pikkuConfig(async () => {
  return {}
})

export const createSingletonServices = pikkuServices(
  async (config, existingServices): Promise<RequiredSingletonServices> => {
    const { variables, secrets, logger } = existingServices
    const schema = existingServices.schema!
    const queueService =
      existingServices?.queueService || new InMemoryQueueService()
    return {
      config,
      secrets,
      logger,
      variables,
      schema,
      queueService,
      webhookService:
        existingServices?.webhookService ||
        new QueueWebhookService(queueService),
      credentialService:
        existingServices?.credentialService || new LocalCredentialService(),
      incomingWebhookService:
        existingServices?.incomingWebhookService ||
        new IncomingWebhookService(queueService, 1),
    }
  }
)

export const createWireServices = pikkuWireServices(async () => {
  return {}
})
