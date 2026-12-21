/**
 * Serves with `@pikku/bun-server` (native `Bun.serve` WebSockets). The module is
 * imported in `prepare` so a command that serves nothing never loads it.
 */

import type { Logger } from '@pikku/core/services'
import type * as BunServer from '@pikku/bun-server'

import type {
  DevServerRunner,
  DevServerInstance,
  DevServerConfig,
  DevServerOptions,
} from './dev-server-runner.interface.js'

export class BunServerRunner implements DevServerRunner {
  private mod?: typeof BunServer

  async prepare(): Promise<void> {
    this.mod = await import('@pikku/bun-server')
  }

  createServer(
    config: DevServerConfig,
    logger: Logger,
    options: DevServerOptions = {}
  ): DevServerInstance {
    if (!this.mod) {
      throw new Error('prepare() must be called before createServer()')
    }
    return new this.mod.PikkuBunServer(config, logger, {
      // Dropped here until now, which silently disabled signed asset reads for
      // every Bun project: `config.content` arrived, but the service that
      // verifies its signatures did not.
      localContent: options.localContent,
      // Read off this options object by the transport, not off `config` — so it
      // has to be forwarded here explicitly, exactly like the JWT above.
      mcpJson: options.mcpJson,
      mcpSurfaces: options.mcpSurfaces,
    })
  }
}
