import type { GatewayService } from '../../services/gateway-service.js'
import type { MessagingAdapter } from './gateway.types.js'
import { pikkuState, getSingletonServices } from '../../pikku-state.js'
import {
  createListenerMessageHandler,
  resolveGatewayAdapter,
} from './gateway-runner.js'
import { runtimeStatusFor } from '../../services/runtime-status-recorder.js'

// knowledge: decisions/internals/local-trigger-and-gateway-services-assume-a-single-process.md
/**
 * In-process `GatewayService` that starts every `listener` gateway's adapter and closes them on `stop()`.
 * Assumes a single process: running it in several would open each listener more than once.
 */
export class LocalGatewayService implements GatewayService {
  private activeAdapters = new Map<string, MessagingAdapter>()

  async start(): Promise<void> {
    const singletonServices = getSingletonServices()
    const gateways = pikkuState(null, 'gateway', 'gateways')

    for (const [name, config] of gateways) {
      if (config.type !== 'listener') continue
      if (this.activeAdapters.has(name)) continue

      const handleMessage = createListenerMessageHandler(
        name,
        config,
        singletonServices
      )

      const adapter = await resolveGatewayAdapter(config, singletonServices)
      await adapter.init(handleMessage)
      this.activeAdapters.set(name, adapter)
      singletonServices.logger.info(`Started listener gateway: ${name}`)
    }
  }

  async stop(): Promise<void> {
    for (const [name, adapter] of this.activeAdapters) {
      try {
        await adapter.close()
      } catch (e: any) {
        try {
          getSingletonServices().logger.error(
            `Error closing listener gateway '${name}':`,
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
