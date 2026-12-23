import { LocalResumption } from './resumption.js'
import {
  localResumptions,
  resumeTiming,
  type Subscription,
} from './resume-store.js'
import { openChannel } from '../channel-runner.js'
import { createHTTPWire } from '../../http/http-runner.js'
import { closeWireServices } from '../../../utils.js'
import { processMessageHandlers } from '../channel-handler.js'
import type {
  CoreChannel,
  CorePikkuChannelMiddleware,
  RunChannelOptions,
} from '../channel.types.js'
import {
  combineChannelMiddleware,
  wrapChannelWithMiddleware,
} from '../../../channel-middleware-runner.js'
import { PikkuLocalChannelHandler } from './local-channel-handler.js'
import type {
  PikkuRawWire,
  PikkuWire,
  WireServices,
} from '../../../types/core.types.js'
import { isProduction } from '../../../env.js'
import { getErrorResponse } from '../../../errors/error-handler.js'
import { handleHTTPError } from '../../../handle-error.js'
import {
  PikkuSessionService,
  createMiddlewareSessionWireProps,
} from '../../../services/user-session-service.js'
import { combineMiddleware, runMiddleware } from '../../../middleware-runner.js'
import type {
  PikkuHTTP,
  PikkuHTTPRequest,
  PikkuHTTPResponse,
} from '../../http/http.types.js'
import { runChannelLifecycleWithMiddleware } from '../channel-common.js'
import {
  getSingletonServices,
  getCreateWireServices,
  pikkuState,
} from '../../../pikku-state.js'
import { childTraceWire, createTrace, tracedLogger } from '../../../trace.js'

const runUpgradeMiddleware = async (
  singletonServices: ReturnType<typeof getSingletonServices>,
  request: PikkuHTTPRequest,
  response: PikkuHTTPResponse | undefined,
  userSession: PikkuSessionService<any>
) => {
  const http = createHTTPWire(request, response)
  const httpGroups = pikkuState(null, 'middleware', 'httpGroup')
  const wireInheritedMiddleware = httpGroups['*']
    ? [{ type: 'http' as const, route: '*' }]
    : undefined
  const middleware = combineMiddleware('channel', 'upgrade', {
    wireInheritedMiddleware,
  })

  if (middleware.length > 0) {
    await runMiddleware(
      singletonServices,
      {
        http,
        ...createMiddlewareSessionWireProps(userSession),
      } as unknown as PikkuWire,
      middleware
    )
  }

  return http
}

/**
 * Opens a channel connection in-process and returns the handler the runtime drives the socket through.
 *
 * For an HTTP upgrade, the HTTP middleware registered for `'*'` and the
 * channel's upgrade middleware run first, then the opening data is validated.
 * Lookup and validation failures are written to `response` as an HTTP error
 * rather than thrown, and resolve `undefined`.
 *
 * @param params.channelId - A unique id for the connection.
 * @param params.request - The upgrade request; its path selects the channel.
 * @param params.route - The path to match when there is no request.
 * @returns The handler, or `undefined` when the channel could not be opened.
 */
export const runLocalChannel = async ({
  channelId,
  request,
  response,
  route,
  skipUserSession = false,
  respondWith404 = true,
  coerceDataFromSchema = true,
  logWarningsForStatusCodes = [],
  bubbleErrors = false,
}: Partial<Pick<CoreChannel<unknown, any>, 'route'>> &
  RunChannelOptions & {
    channelId: string
    request?: PikkuHTTPRequest
    response?: PikkuHTTPResponse
  }): Promise<PikkuLocalChannelHandler | void> => {
  const singletonServices = getSingletonServices()
  const createWireServices = getCreateWireServices()
  let wireServices: WireServices<typeof singletonServices> | undefined
  let closedWireServices = false

  const userSession = new PikkuSessionService(singletonServices.sessionStore)

  let http: PikkuHTTP | undefined
  let openingData, channelConfig, meta
  try {
    if (request) {
      http = await runUpgradeMiddleware(
        singletonServices,
        request,
        response,
        userSession
      )
      route = request.path()
    }

    ;({ openingData, channelConfig, meta } = await openChannel({
      channelId,
      respondWith404,
      request,
      response,
      route,
      skipUserSession,
      coerceDataFromSchema,
      userSession,
    }))
  } catch (e) {
    handleHTTPError(
      e,
      http,
      channelId,
      singletonServices.logger,
      logWarningsForStatusCodes,
      respondWith404,
      bubbleErrors
    )
    return
  }

  const channelHandler = new PikkuLocalChannelHandler(
    channelId,
    channelConfig.name,
    openingData,
    singletonServices.logger
  )
  let restore: ((subscription: Subscription) => Promise<void>) | undefined
  let resumption: LocalResumption | undefined
  let failed = false
  const main = async () => {
    try {
      // knowledge: decisions/internals/a-channel-connection-is-one-trace.md
      channelHandler.trace = createTrace()
      const { traceId } = channelHandler.trace
      const logger = tracedLogger(singletonServices.logger, traceId)
      const channel = channelHandler.getChannel()
      const wire: PikkuRawWire = {
        channel,
        ...childTraceWire(channelHandler.trace),
        ...createMiddlewareSessionWireProps(userSession),
      }

      if (createWireServices) {
        wireServices = await createWireServices(singletonServices, wire)
      }

      const closeServices = async () => {
        if (!wireServices || closedWireServices) {
          return
        }
        closedWireServices = true
        await closeWireServices(singletonServices.logger, wireServices)
      }

      const services = { ...singletonServices, ...wireServices }

      // Explicit sends already use the function runner's wrapped channel.
      // Values returned by a handler are sent here, after the runner exits.
      const replies = wrapChannelWithMiddleware(
        wire,
        services,
        combineChannelMiddleware('channel', channelConfig.name + ':replies', {
          wireInheritedChannelMiddleware: meta.channelMiddleware,
          wireChannelMiddleware:
            channelConfig.channelMiddleware as CorePikkuChannelMiddleware[],
        })
      ).channel!

      const connect = async () => {
        if (channelConfig.onConnect && meta.connect) {
          try {
            const result = await runChannelLifecycleWithMiddleware({
              channelConfig,
              meta: meta.connect,
              lifecycleConfig: channelConfig.onConnect,
              lifecycleType: 'connect',
              services,
              channel,
              data: openingData,
              channelMiddlewareMeta: meta.channelMiddleware,
              userSession,
              wireServices,
              trace: channelHandler?.trace,
            })
            if (result !== undefined) {
              await replies.send(result)
            }
          } catch (e: any) {
            if (resumption) throw e
            logger.error(`Error handling onConnect: ${e}`)
            const errorResponse = getErrorResponse(e)
            await channel.send({
              error:
                errorResponse?.message ??
                (isProduction() ? 'Internal server error' : e.message),
              errorId: traceId,
              ...(!isProduction() && { errorName: e.constructor?.name }),
            })
          }
        }
      }
      channelHandler.registerOnOpen(connect)

      channelHandler.registerOnClose(async () => {
        if (
          (!resumption || resumption.finalOwner) &&
          channelConfig.onDisconnect &&
          meta.disconnect
        ) {
          try {
            await runChannelLifecycleWithMiddleware({
              channelConfig,
              meta: meta.disconnect,
              lifecycleConfig: channelConfig.onDisconnect,
              lifecycleType: 'disconnect',
              services,
              channel,
              channelMiddlewareMeta: meta.channelMiddleware,
              userSession,
              wireServices,
              trace: channelHandler?.trace,
            })
          } catch (e: any) {
            logger.error(`Error handling onDisconnect: ${e}`)
            const errorResponse = getErrorResponse(e)
            await channel.send({
              error:
                errorResponse?.message ??
                (isProduction() ? 'Internal server error' : e.message),
              errorId: traceId,
              ...(!isProduction() && { errorName: e.constructor?.name }),
            })
          }
        }

        await closeServices()
      })

      const handlers = processMessageHandlers(
        services,
        channelConfig,
        channelHandler,
        userSession,
        wireServices,
        resumption?.subscriptionsChanged
      )
      const { onMessage, onBinaryMessage } = handlers
      restore = handlers.restore
      channelHandler.registerOnMessage(async (data) => {
        try {
          const result = await onMessage(data)
          // Guarded exactly as the connect path above is. A handler with nothing
          // to say is normal — a messaging websocket's generated message handler
          // always returns undefined — and sending that raised `send requires a
          // non-empty message`, which surfaced as a channel that accepted a
          // connection and then silently delivered nothing.
          if (result !== undefined) {
            await replies.send(result)
          }
        } catch (e: any) {
          logger.error(e)
          const errorResponse = getErrorResponse(e)
          await channel.send({
            error:
              errorResponse?.message ??
              (isProduction() ? 'Internal server error' : e.message),
            errorId: traceId,
            ...(!isProduction() && { errorName: e.constructor?.name }),
          })
          setTimeout(() => {
            Promise.resolve(channel.close()).catch((closeError) =>
              logger.error(closeError)
            )
          }, 200)
        }
      })
      if (onBinaryMessage) {
        channelHandler.registerOnBinaryMessage(async (data) => {
          try {
            const result = await onBinaryMessage(data)
            if (result) {
              await channel.sendBinary(result)
            }
          } catch (e) {
            logger.error(`Error handling binary message: ${e.message}`)
          }
        })
      }
      if (resumption) await connect()
    } catch (e: any) {
      failed = true
      if (resumption) throw e
      handleHTTPError(
        e,
        http,
        channelId,
        singletonServices.logger,
        logWarningsForStatusCodes,
        respondWith404,
        bubbleErrors
      )
    } finally {
      if (failed && wireServices && !closedWireServices) {
        closedWireServices = true
        await closeWireServices(singletonServices.logger, wireServices)
      }
    }
  }

  const identity = () => {
    const session = userSession.get()
    return (
      session?.userId &&
      JSON.stringify([
        session.userId,
        session.orgId,
        'sessionId' in session ? session.sessionId : undefined,
        session.serviceAccount,
        session.impersonated,
        session.virtualUser,
      ])
    )
  }
  const owner = channelConfig.resume && identity()
  if (owner) {
    resumption = new LocalResumption(channelHandler, {
      ...resumeTiming(channelConfig.resume),
      store:
        singletonServices.channelStore?.resumption ??
        localResumptions(singletonServices),
      binding: JSON.stringify([owner, channelConfig.name, route, openingData]),
      authorized: () => identity() === owner,
      initialize: main,
      restore: async (sub) => {
        await restore?.(sub)
      },
      onError: (error) =>
        singletonServices.logger.error('Channel resumption failed', error),
    })
  } else {
    await main()
    if (failed) return
  }
  return channelHandler
}
