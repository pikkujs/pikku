import { bindChannelState } from '../channel-state.js'
import type {
  CoreUserSession,
  CoreSingletonServices,
  PikkuRawWire,
  WireServices,
} from '../../../types/core.types.js'
import { closeWireServices } from '../../../utils.js'
import { isProduction } from '../../../env.js'
import { getErrorResponse } from '../../../errors/error-handler.js'
import { processMessageHandlers } from '../channel-handler.js'
import { openChannel } from '../channel-runner.js'
import type {
  CoreChannel,
  RunChannelOptions,
  RunChannelParams,
  PikkuChannelHandlerFactory,
} from '../channel.types.js'
import { createHTTPWire } from '../../http/http-runner.js'
import type { Channel, ChannelStore } from '../channel-store.js'
import { handleHTTPError } from '../../../handle-error.js'
import {
  PikkuSessionService,
  createMiddlewareSessionWireProps,
} from '../../../services/user-session-service.js'
import {
  getSingletonServices,
  getCreateWireServices,
  pikkuState,
} from '../../../pikku-state.js'
import type { Logger } from '../../../services/logger.js'
import { defaultPikkuUserIdResolver } from '../../../services/pikku-user-id.js'
import {
  runChannelLifecycleWithMiddleware,
  runUpgradeMiddleware,
} from '../channel-common.js'
import {
  createTrace,
  formatTraceparent,
  parseTraceparent,
  tracedLogger,
  type TraceContext,
} from '../../../trace.js'

/** Parameters for the serverless channel runners: the connection, the {@link ChannelStore} that persists it, and the factory that builds a handler able to send through the platform. */
export interface RunServerlessChannelParams<
  ChannelData,
> extends RunChannelParams<ChannelData> {
  channelStore: ChannelStore
  channelHandlerFactory: PikkuChannelHandlerFactory
  channelObject?: unknown
}

const getVariablesForChannel = ({
  channelId,
  channelName,
  channelHandlerFactory,
  openingData,
}: {
  channelId: string
  channelName: string
  channelHandlerFactory: PikkuChannelHandlerFactory
  openingData?: unknown
}) => {
  const channels = pikkuState(null, 'channel', 'channels')
  const channelConfig = channels.get(channelName)
  const channelsMeta = pikkuState(null, 'channel', 'meta')
  const meta = channelsMeta[channelName]
  if (!channelConfig) {
    throw new Error(`Channel not found: ${channelName}`)
  }
  if (!meta) {
    throw new Error(`Channel meta not found: ${channelName}`)
  }
  const channelHandler = channelHandlerFactory(
    channelId,
    channelConfig.name,
    openingData
  )
  return {
    channelConfig,
    channelHandler,
    channel: channelHandler.getChannel(),
    meta,
  }
}

/**
 * The connection's trace as connect stored it. A frame is a span in it, so this
 * is the connection's own span and not a new one.
 */
// knowledge: decisions/internals/a-channel-connection-is-one-trace.md
const storedTrace = (traceparent: string | undefined): TraceContext => {
  const stored = parseTraceparent(traceparent)
  return stored
    ? {
        traceId: stored.traceId,
        spanId: stored.parentSpanId,
        sampled: stored.sampled,
      }
    : createTrace()
}

/**
 * Handles a serverless connect event: opens the channel, stores it, and runs `onConnect`.
 *
 * The opening data is validated against the channel's input schema. If
 * `onConnect` (or its middleware) established a session, its `pikkuUserId` is
 * stored with the channel, and later messages and the disconnect reload the
 * session from `sessionStore` by that id. The provider handles the successful upgrade,
 * as a Fetch response cannot represent a 101 status.
 *
 * Errors from `onConnect` are written to `response` as an HTTP error unless
 * `bubbleErrors` is set.
 *
 * @throws {NotFoundError} When no channel is wired at `route`.
 * @throws When the opening data fails validation.
 */
export const runChannelConnect = async ({
  channelId,
  channelObject,
  request,
  response,
  route,
  channelStore,
  channelHandlerFactory,
  coerceDataFromSchema = true,
  logWarningsForStatusCodes = [],
  respondWith404 = true,
  bubbleErrors = false,
}: Pick<CoreChannel<unknown, any>, 'route'> &
  RunChannelOptions &
  RunServerlessChannelParams<unknown>) => {
  const singletonServices = getSingletonServices()
  const createWireServices = getCreateWireServices()
  let wireServices: WireServices | undefined

  let registered = false
  const userSession = new PikkuSessionService(singletonServices.sessionStore)

  const http = createHTTPWire(request, response)
  const rejectConnect = (error: unknown) =>
    handleHTTPError(
      error,
      http,
      channelId,
      singletonServices.logger,
      logWarningsForStatusCodes,
      respondWith404,
      bubbleErrors
    )
  if (request && http) {
    try {
      const proceed = await runUpgradeMiddleware(
        singletonServices,
        http,
        userSession,
        bubbleErrors
      )
      if (!proceed) return
    } catch (error) {
      return rejectConnect(error)
    }
  }

  const { channelConfig, openingData, meta } = await openChannel({
    channelId,
    request,
    route,
    coerceDataFromSchema,
    userSession,
  })

  const trace = createTrace()

  try {
    await channelStore.addChannel({
      channelId,
      channelName: channelConfig.name,
      openingData,
      channelObject,
      traceparent: formatTraceparent(trace),
    })
    registered = true
    const { channel, channelHandler } = getVariablesForChannel({
      channelId,
      openingData,
      channelHandlerFactory,
      channelName: channelConfig.name,
    })
    channelHandler.trace = trace
    bindChannelState(channel, channelStore)

    const wire: PikkuRawWire = {
      channel,
      ...createMiddlewareSessionWireProps(userSession),
    }

    if (createWireServices) {
      wireServices = await createWireServices(singletonServices, wire)
    }

    const services = {
      ...singletonServices,
      ...wireServices,
    }

    if (channelConfig.onConnect && meta.connect) {
      await runChannelLifecycleWithMiddleware({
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
        trace: channelHandler.trace,
      })
    }

    // A hookless channel has no function call to resolve the upgrade session.
    const session = userSession.get()
    const pikkuUserId =
      session &&
      (userSession.getPikkuUserId() ?? defaultPikkuUserIdResolver({ session }))
    if (
      pikkuUserId &&
      (await canReloadSession(pikkuUserId, session!, singletonServices))
    ) {
      await channelStore.setPikkuUserId(channelId, pikkuUserId)
    }
  } catch (e) {
    // A duplicate add can fail while a different connection still owns the id.
    if (registered) {
      await cleanupFailedChannel(
        channelStore,
        channelId,
        singletonServices.logger
      )
    }
    rejectConnect(e)
  } finally {
    if (wireServices) {
      await closeWireServices(singletonServices.logger, wireServices)
    }
  }
}

/** A session as comparable text. Key order and scope order carry no rights. */
const sessionFingerprint = (session: CoreUserSession): string =>
  JSON.stringify(
    {
      ...session,
      scopes: session.scopes && [...session.scopes].sort(),
      // When the scopes were read differs per request. That they may be
      // refreshed does not.
      scopesResolvedAt: session.scopesResolvedAt !== undefined || undefined,
    },
    (_key, value) => {
      // JSON writes every Set and Map as {} and every non-finite number as null.
      if (value instanceof Set || value instanceof Map) return [...value]
      if (typeof value === 'number' && !Number.isFinite(value)) {
        return String(value)
      }
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return value
      }
      return Object.fromEntries(
        Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))
      )
    }
  )

/**
 * Later frames run with the session stored for the user, not the one that
 * opened the socket. Only allow that when the two are the same session. An app
 * can keep rights in any field, so a partial match proves nothing.
 */
// knowledge: decisions/internals/channel-user-id-is-persisted-after-onconnect-middleware-runs.md
const canReloadSession = async (
  pikkuUserId: string,
  session: CoreUserSession,
  { sessionStore, logger }: CoreSingletonServices
): Promise<boolean> => {
  if (!sessionStore) return true
  const stored = await sessionStore.get(pikkuUserId)
  if (stored && sessionFingerprint(stored) === sessionFingerprint(session)) {
    return true
  }
  logger.warn(
    'The session that opened this channel is not the stored one, so its messages run without a session'
  )
  return false
}

// Keep the original setup failure visible even if the store also fails.
const cleanupFailedChannel = async (
  store: ChannelStore,
  channelId: string,
  logger: Logger
) => {
  try {
    await store.removeChannels([channelId])
  } catch (error) {
    logger.error(
      `Failed to remove channel ${channelId} after setup failed`,
      error
    )
  }
}

const restoreChannel = async (
  {
    channelId,
    channelHandlerFactory,
    channelStore,
  }: RunServerlessChannelParams<unknown>,
  { openingData, channelName, pikkuUserId, traceparent }: Channel,
  singletonServices: CoreSingletonServices
) => {
  const { channel, channelHandler, channelConfig, meta } =
    getVariablesForChannel({
      channelId,
      channelHandlerFactory,
      openingData,
      channelName,
    })
  const trace = storedTrace(traceparent)
  channelHandler.trace = trace
  bindChannelState(channel, channelStore)

  const userSession = new PikkuSessionService<CoreUserSession>(
    singletonServices.sessionStore
  )
  if (pikkuUserId) {
    userSession.setPikkuUserId(pikkuUserId)
    const session = await singletonServices.sessionStore?.get(pikkuUserId)
    if (session) {
      userSession.setInitial(session)
    }
  }

  const wire: PikkuRawWire = {
    channel,
    ...createMiddlewareSessionWireProps(userSession),
  }

  const wireServices = await getCreateWireServices()?.(singletonServices, wire)

  const services = {
    ...singletonServices,
    ...wireServices,
  }

  return {
    trace,
    channel,
    channelHandler,
    channelConfig,
    meta,
    userSession,
    wireServices,
    services,
  }
}

/**
 * Handles a serverless disconnect event: runs `onDisconnect` with the stored session, then removes the channel from the store.
 *
 * A channel already missing from the store is logged and ignored, and an error
 * from `onDisconnect` is logged rather than thrown, so the channel is always
 * removed.
 */
export const runChannelDisconnect = async (
  params: RunServerlessChannelParams<unknown>
): Promise<void> => {
  const { channelId, channelStore } = params
  const singletonServices = getSingletonServices()
  let channelData
  try {
    channelData = await channelStore.getChannel(channelId)
  } catch {
    singletonServices.logger.info(
      `Channel ${channelId} not found during disconnect - already cleaned up`
    )
    return
  }

  let restored
  try {
    restored = await restoreChannel(params, channelData, singletonServices)
  } catch (error) {
    await cleanupFailedChannel(
      channelStore,
      channelId,
      singletonServices.logger
    )
    throw error
  }

  const {
    channel,
    trace,
    channelConfig,
    meta,
    userSession,
    wireServices,
    services,
  } = restored
  try {
    if (channelConfig.onDisconnect && meta.disconnect) {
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
        trace,
      })
    }
  } catch (error) {
    singletonServices.logger.error(
      `Error handling onDisconnect: ${error instanceof Error ? error.message : String(error)}`
    )
  } finally {
    try {
      await channelStore.removeChannels([channelId])
    } finally {
      if (wireServices) {
        await closeWireServices(singletonServices.logger, wireServices)
      }
    }
  }
}

/**
 * Handles one message on a serverless channel, with the session reloaded from `sessionStore` by the `pikkuUserId` stored on connect.
 *
 * @param params - The connection and its store.
 * @param data - The message as received.
 * @returns The handler's reply. When the handler throws, the error is logged and
 *   `{ error, errorId }` is returned for the runtime to send to the client, as
 *   the local runner does: a registered error's message is sent, and any other
 *   error's message and name are sent only outside production.
 * @throws Whatever the store throws for a channel it does not hold.
 */
export const runChannelMessage = async (
  params: RunServerlessChannelParams<unknown>,
  data: unknown
): Promise<unknown> => {
  const singletonServices = getSingletonServices()
  const channelData = await params.channelStore.getChannel(params.channelId)
  const {
    trace,
    channelHandler,
    channelConfig,
    userSession,
    wireServices,
    services,
  } = await restoreChannel(params, channelData, singletonServices)
  let response: unknown
  try {
    const { onMessage } = processMessageHandlers(
      services,
      channelConfig,
      channelHandler,
      userSession,
      wireServices
    )
    response = await onMessage(data)
  } catch (e: any) {
    tracedLogger(singletonServices.logger, trace.traceId).error(
      `Error processing message: ${e.message || e}`
    )
    const errorResponse = getErrorResponse(e)
    return {
      error:
        errorResponse?.message ??
        (isProduction()
          ? 'Internal server error'
          : e.message || 'Unknown error'),
      ...(!isProduction() && { errorName: e.constructor?.name }),
      errorId: trace.traceId,
    }
  } finally {
    if (wireServices) {
      await closeWireServices(singletonServices.logger, wireServices)
    }
  }
  return response
}
