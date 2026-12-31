/**
 * What serves `pikku dev` and `pikku serve`: `@pikku/bun-server`, injected from
 * `services.ts` so the commands can be tested with another one.
 */
import type { SignedContentVerifier } from '@pikku/core/services/local-content'

import type { Logger } from '@pikku/core/services'
import type { PikkuBunServer } from '@pikku/bun-server'

export interface DevServerInstance {
  init(): Promise<void>
  start(): Promise<void>
  /** Full teardown — closes the server and any owned WebSocket server. */
  stop(): Promise<void>
  /**
   * The port the server actually bound, readable once `start()` has resolved.
   *
   * Diverges from the requested port whenever that was `0`, which is the only
   * race-free way for a parent process to hand the server a port: anything the
   * parent picks can be taken between its check and the server's bind. The
   * ready line is built from this, so a parent learns the port by reading it.
   */
  readonly port: number
}

/** Core config plus host, port, content and static mounts. */
export type DevServerConfig = ConstructorParameters<typeof PikkuBunServer>[0]

export type StaticMount = NonNullable<DevServerConfig['staticMounts']>[number]

export type DevServerOptions = {
  /**
   * The content service the dev server built. The transport asks it to verify
   * the URLs it signed.
   */
  localContent?: SignedContentVerifier
  /**
   * The generated MCP manifest. Handed straight to the transport, which mounts
   * the MCP endpoint only when it is present — so a runner that forgets to
   * forward this serves a 404 with no error anywhere.
   */
  mcpJson?: {
    tools?: unknown[]
    resources?: unknown[]
    prompts?: unknown[]
  }
  /**
   * The further MCP endpoints this project serves, one per surface, each with
   * the path it answers on. Forwarded the same way and with the same
   * consequence for forgetting: the surface 404s with no error anywhere.
   */
  mcpSurfaces?: Array<{
    mcpJson: {
      tools?: unknown[]
      resources?: unknown[]
      prompts?: unknown[]
    }
    mcpPath: string
  }>
}

export interface DevServerRunner {
  /**
   * Load the transport module. Must be called once
   * before `createServer`. Channels it serves attach to the process's event hub
   * distributor, which the host creates and holds in package state.
   */
  prepare(): Promise<void>
  /** Create the dev HTTP/WS server. Must be called after `prepare`. */
  createServer(
    config: DevServerConfig,
    logger: Logger,
    options?: DevServerOptions
  ): DevServerInstance
}
