import type { IncomingMessage, Server } from 'http'
import type { Duplex } from 'stream'
import type { WebSocket, WebSocketServer } from 'ws'
import { logChannels } from '@pikku/core/channel'
import type { PikkuLocalChannelHandler } from '@pikku/core/channel/local'
import { runLocalChannel } from '@pikku/core/channel/local'
import { getEventHubDistributor } from '@pikku/core/internal/event-hub'
import { compileAllSchemas } from '@pikku/core/schema'
import type { RunHTTPWiringOptions } from '@pikku/core/http'
import { PikkuFetchHTTPRequest } from '@pikku/core/http'
import type { Logger } from '@pikku/core/services'

import { PikkuDuplexResponse } from './pikku-duplex-response.js'
import crypto from 'crypto'
import { incomingMessageToRequestConvertor } from './incoming-message-to-request-convertor.js'

/**
 * Frame-size ceiling every Pikku-owned `WebSocketServer` is constructed with.
 *
 * `ws` defaults to 100MB, which lets one unauthenticated upgrade buffer a frame
 * far larger than any Pikku message needs. A server that accepts a bigger frame
 * than this should say so explicitly at its construction site.
 */
export const DEFAULT_WS_MAX_PAYLOAD = 1024 * 1024

/**
 * Options for configuring the `pikkuHandler`.
 */
export type PikkuWSHandlerOptions = {
  server: Server
  wss: WebSocketServer
  logger: Logger
  logRoutes?: boolean
  loadSchemas?: boolean
} & RunHTTPWiringOptions

const isSerializable = (data: any): boolean => {
  // Check if the data is any kind of Buffer-like object
  if (
    typeof data === 'string' ||
    data instanceof ArrayBuffer ||
    data instanceof Uint8Array ||
    data instanceof Int8Array ||
    data instanceof Uint16Array ||
    data instanceof Int16Array ||
    data instanceof Uint32Array ||
    data instanceof Int32Array ||
    data instanceof Float32Array ||
    data instanceof Float64Array ||
    data instanceof DataView ||
    data instanceof SharedArrayBuffer ||
    (Array.isArray(data) && data.some((item) => item instanceof Buffer))
  ) {
    return false // Not serializable (binary or buffer-like)
  }

  // Allow primitive objects and objects that are not binary-like
  return true
}

/**
 * Creates a WebSocket handler for handling requests using the `@pikku/core` framework.
 *
 * @param options - The options to configure the handler.
 * @returns The WebSocket request handler function.
 */
export const pikkuWebsocketHandler = ({
  server,
  wss,
  logger,
  loadSchemas,
  logRoutes,
}: PikkuWSHandlerOptions) => {
  if (logRoutes) {
    logChannels(logger)
  }
  if (loadSchemas) {
    compileAllSchemas(logger)
  }

  wss.on(
    'connection',
    (ws: WebSocket, channelHandler: PikkuLocalChannelHandler) => {
      // Attached to the process's event hub so a subscribe function can
      // subscribe this socket; the hub is the host's, never one made here.
      const distributor = getEventHubDistributor()
      const backend = distributor?.deliveryFor('local')
      if (distributor && backend) {
        distributor.attach(channelHandler, backend, undefined)
      }

      channelHandler.registerOnSend((data) => {
        if (isSerializable(data)) {
          ws.send(JSON.stringify(data))
        } else {
          ws.send(data as any)
        }
      })

      channelHandler.registerOnSendBinary((data) => {
        ws.send(data)
      })

      const handleMessage = async (
        message: Buffer | ArrayBuffer | Buffer[],
        isBinary: boolean
      ) => {
        if (isBinary) {
          const result = await channelHandler.binaryMessage(
            new Uint8Array(
              message instanceof ArrayBuffer
                ? message
                : (message as Buffer).buffer.slice(
                    (message as Buffer).byteOffset,
                    (message as Buffer).byteOffset +
                      (message as Buffer).byteLength
                  )
            )
          )
          if (result) {
            await channelHandler.sendBinary(result)
          }
        } else {
          const result = await channelHandler.message(message.toString())
          if (result) {
            await channelHandler.send(result)
          }
        }
      }

      // ws does not handle rejections from listeners, so catch inside
      ws.on('message', (message, isBinary) => {
        handleMessage(message, isBinary).catch((error: unknown) => {
          logger.error(`Error handling websocket message: ${error}`)
        })
      })

      channelHandler.registerPing(() => ws.ping())
      ws.on('pong', () => channelHandler.pong())
      channelHandler.registerTransportClose((code) => {
        ws.close(code)
      })
      ws.on('close', (code) => {
        Promise.resolve(channelHandler.transportClosed(code)).catch(
          (error: unknown) => {
            logger.error(`Error closing websocket channel: ${error}`)
          }
        )
      })

      Promise.resolve(channelHandler.open()).catch((error: unknown) => {
        logger.error(`Error opening websocket channel: ${error}`)
      })
    }
  )

  const handleUpgrade = async (
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer
  ) => {
    // Opening the channel is async, so a client can reset before the handshake
    // completes. Until `ws` takes the socket over nothing listens for its
    // errors, and an unhandled 'error' on a raw socket kills the process.
    socket.on('error', (error) => {
      logger.debug(`Websocket upgrade socket error: ${error.message}`)
    })

    // Handle WebSocket connection upgrade
    const request = new PikkuFetchHTTPRequest(
      incomingMessageToRequestConvertor(req)
    )
    const response = new PikkuDuplexResponse(socket)

    // Initialize the channel handler
    const channelHandler = await runLocalChannel({
      channelId: crypto.randomUUID().toString(),
      request,
      response,
    })

    if (!channelHandler) {
      socket.destroy()
      return
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, channelHandler)
    })
  }

  server.on('upgrade', (req, socket, head) => {
    handleUpgrade(req, socket, head).catch((error: unknown) => {
      logger.error(`Websocket upgrade failed: ${error}`)
      socket.destroy()
    })
  })
}
