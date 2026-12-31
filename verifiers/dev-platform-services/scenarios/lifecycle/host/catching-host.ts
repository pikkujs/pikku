import { pikkuPlatformServices, type CatchMessage } from '@pikku/core/lifecycle'
import { LocalEmailService } from '@pikku/core/services'
import { log } from '../src/hook-log.js'

export const createPlatformServices = pikkuPlatformServices(async () => ({
  messaging: { email: new LocalEmailService() },
}))

/** A host that keeps every message the app sends. */
export const createMessageCatcher = (
  env: Record<string, string | undefined>
): CatchMessage | undefined =>
  env.PIKKU_HOST_CATCH
    ? async (message) => {
        await log(`caught ${JSON.stringify(message)}`)
        return { reference: 'kept' }
      }
    : undefined
