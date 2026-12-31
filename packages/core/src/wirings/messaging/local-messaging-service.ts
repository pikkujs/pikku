import type { MessagingService } from '../../services/messaging-service.js'
import type { MessagingAdapter } from './messaging.types.js'
import { pikkuState, getSingletonServices } from '../../pikku-state.js'
import {
  createListenerMessageHandler,
  resolveMessagingAdapter,
} from './messaging-runner.js'
import { runtimeStatusFor } from '../../services/runtime-status-recorder.js'

// knowledge: decisions/internals/local-trigger-and-messaging-services-assume-a-single-process.md
/**
 * In-process `MessagingService` that starts each messaging listener and closes them on `stop()`.
 * Assumes a single process: running it in several would open each listener more than once.
 */
export class LocalMessagingService implements MessagingService {
  private activeAdapters = new Map<string, MessagingAdapter>()

  async start(): Promise<void> {
    const singletonServices = getSingletonServices()
    const wirings = pikkuState(null, 'messaging', 'wirings')

    for (const [name, config] of wirings) {
      if (config.type !== 'listener') continue
      if (this.activeAdapters.has(name)) continue

      const handleMessage = createListenerMessageHandler(
        name,
        config,
        singletonServices
      )

      const adapter = await resolveMessagingAdapter(config, singletonServices)
      await adapter.init(handleMessage)
      this.activeAdapters.set(name, adapter)
      singletonServices.logger.info(`Started messaging listener: ${name}`)
    }
  }

  async stop(): Promise<void> {
    for (const [name, adapter] of this.activeAdapters) {
      try {
        await adapter.close()
      } catch (e: any) {
        try {
          getSingletonServices().logger.error(
            `Error closing messaging listener '${name}':`,
            e
          )
        } catch {
          // The logger may already be gone during shutdown.
        }
      }
    }
    this.activeAdapters.clear()
    try {
      await runtimeStatusFor(getSingletonServices())?.flush()
    } catch {
      // The services may already be gone during shutdown.
    }
  }
}
