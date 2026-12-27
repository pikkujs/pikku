import type * as uWS from 'uWebSockets.js'
import { logChannels } from '@pikku/core/channel'
import type { PikkuLocalChannelHandler } from '@pikku/core/channel/local'
import { runLocalChannel } from '@pikku/core/channel/local'
import { compileAllSchemas } from '@pikku/core/schema'

import { uwsToRequest } from './uws-request-convertor.js'
import type { PikkuuWSHandlerOptions } from './pikku-uws-http-handler.js'
import { getEventHubDistributor } from '@pikku/core/internal/event-hub'
import { PikkuFetchHTTPRequest, PikkuFetchHTTPResponse } from '@pikku/core/http'

const isSerializable = (data: any): boolean => {
  return !(
    typeof data === 'string' ||
    data instanceof ArrayBuffer ||
    data instanceof Uint8Array ||
    data instanceof Int8Array ||
    data instanceof Uint16Array ||
    data instanceof Int16Array ||
    data instanceof Uint32Array ||
    data instanceof Int32Array ||
    data instanceof Float32Array ||
    data instanceof Float64Array
  )
}

/**
 * Creates a uWebSockets handler for handling requests using the `@pikku/core` framework.
 *
 * @param options - The options to configure the handler.
 * @returns The request handler function.
 */
export const pikkuWebsocketHandler = ({
  logger,
  loadSchemas,
  logRoutes,
}: PikkuuWSHandlerOptions) => {
  if (logRoutes && logger) {
    logChannels(logger)
  }
  if (loadSchemas && logger) {
    compileAllSchemas(logger)
  }

  const decoder = new TextDecoder('utf-8')

  return {
    sendPingsAutomatically: false,
    idleTimeout: 0,
    pong: (ws) => ws.getUserData().channelHandler.pong(),
    upgrade: async (res, req, context) => {
      const upgradeAborted = { aborted: false }

      res.onAborted(() => {
        upgradeAborted.aborted = true
      })

      try {
        const url = req.getUrl()
        const secWebSocketKey = req.getHeader('sec-websocket-key')
        const secWebSocketProtocol = req.getHeader('sec-websocket-protocol')
        const secWebSocketExtensions = req.getHeader('sec-websocket-extensions')

        const request = new PikkuFetchHTTPRequest(await uwsToRequest(req, res))
        const response = new PikkuFetchHTTPResponse()

        const channelHandler = await runLocalChannel({
          channelId: crypto.randomUUID().toString(),
          request,
          response,
          route: url,
        })

        if (upgradeAborted.aborted) {
          return
        }

        if (!channelHandler) {
          // Not authenticated / channel setup didn't go through
          return
        }

        res.cork(() => {
          res.upgrade(
            { url, channelHandler },
            secWebSocketKey,
            secWebSocketProtocol,
            secWebSocketExtensions,
            context
          )
        })
      } catch {
        // Error should have already been handled by fetch
      }
    },
    open: (ws) => {
      const { channelHandler } = ws.getUserData()
      channelHandler.registerOnSend((data) => {
        if (isSerializable(data)) {
          ws.send(JSON.stringify(data))
        } else {
          ws.send(data as any)
        }
      })
      channelHandler.registerOnSendBinary((data) => {
        ws.send(data, true)
      })
      channelHandler.registerPing(() => ws.ping())
      channelHandler.registerTransportClose((code) => {
        ws.end(code)
      })
      // Attached to the process's event hub, so a function's publish reaches
      // this socket once a subscribe function has subscribed it.
      const distributor = getEventHubDistributor()
      const backend = distributor?.deliveryFor('local')
      if (distributor && backend) {
        distributor.attach(channelHandler, backend, undefined)
      }
      Promise.resolve(channelHandler.open()).catch((error: unknown) => {
        logger?.error(`Error opening websocket channel: ${error}`)
      })
    },
    message: async (ws, message, isBinary) => {
      const { channelHandler } = ws.getUserData()
      if (isBinary) {
        const copied = new Uint8Array((message as ArrayBuffer).slice(0))
        const result = await channelHandler.binaryMessage(copied)
        if (result) {
          await channelHandler.sendBinary(result)
        }
      } else {
        const data = decoder.decode(message)
        const result = await channelHandler.message(data)
        if (result) {
          ws.send(JSON.stringify(result))
        }
      }
    },
    close: (ws, code) => {
      const { channelHandler } = ws.getUserData()
      Promise.resolve(channelHandler.transportClosed(code)).catch(
        (error: unknown) => {
          logger?.error(`Error closing websocket channel: ${error}`)
        }
      )
    },
  } as uWS.WebSocketBehavior<{ channelHandler: PikkuLocalChannelHandler }>
}
