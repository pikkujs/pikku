import { pikkuPlatformServices } from '@pikku/core/lifecycle'
import {
  LocalEmailService,
  type MessageDeliveryService,
} from '@pikku/core/services'
import { log } from '../src/hook-log.js'

const keeps: MessageDeliveryService = {
  deliver: async (message) => {
    await log(`kept ${JSON.stringify(message)}`)
    return { reference: 'kept' }
  },
}

/** A host that keeps every message the app sends, when it is told to. */
export const createPlatformServices = pikkuPlatformServices(async (env) => ({
  messaging: { email: new LocalEmailService() },
  ...(env.PIKKU_HOST_KEEPS ? { messageDeliveryService: keeps } : {}),
}))
