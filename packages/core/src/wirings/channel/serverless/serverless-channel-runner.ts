import type {
  CoreUserSession,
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
import type { ChannelStore } from '../channel-store.js'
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
import { PikkuFetchHTTPRequest } from '../../http/pikku-fetch-http-request.js'
import type { PikkuHTTP } from '../../http/http.types.js'
import { runChannelLifecycleWithMiddleware } from '../channel-common.js'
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
 * session from `sessionStore` by that id. On success the response status is 101.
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

  let http: PikkuHTTP | undefined
  if (request instanceof Request) {
    http = createHTTPWire(new PikkuFetchHTTPRequest(request), response)
  }

  const userSession = new PikkuSessionService(singletonServices.sessionStore)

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
    const { channel, channelHandler } = getVariablesForChannel({
      channelId,
      channelHandlerFactory,
      channelName: channelConfig.name,
    })
    channelHandler.trace = trace
    channel.setState = (state) => channelStore.setState(channelId, state)
    // knowledge: decisions/internals/channel-state-accessors-are-unsound-generics-that-every-implementation-asserts.md
    channel.getState = () => channelStore.getState(channelId) as never
    channel.clearState = () => channelStore.clearState(channelId)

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

    const pikkuUserId = userSession.getPikkuUserId()
    if (pikkuUserId) {
      await channelStore.setPikkuUserId(channelId, pikkuUserId)
    }

    http?.response?.status(101)
  } catch (e: any) {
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
    if (wireServices) {
      await closeWireServices(singletonServices.logger, wireServices)
    }
  }
}

/**
 * Handles a serverless disconnect event: runs `onDisconnect` with the stored session, then removes the channel from the store.
 *
 * A channel already missing from the store is logged and ignored, and an error
 * from `onDisconnect` is logged rather than thrown, so the channel is always
 * removed.
 */
export const runChannelDisconnect = async ({
  channelId,
  channelStore,
  channelHandlerFactory,
}: RunServerlessChannelParams<unknown>): Promise<void> => {
  const singletonServices = getSingletonServices()
  const createWireServices = getCreateWireServices()
  let wireServices: WireServices | undefined

  let channelData
  try {
    channelData = await channelStore.getChannel(channelId)
  } catch {
    singletonServices.logger.info(
      `Channel ${channelId} not found during disconnect - already cleaned up`
    )
    return
  }

  const { openingData, channelName, pikkuUserId, traceparent } = channelData
  const { channel, channelConfig, meta } = getVariablesForChannel({
    channelId,
    channelHandlerFactory,
    openingData,
    channelName,
  })
  channel.setState = (state) => channelStore.setState(channelId, state)
  // knowledge: decisions/internals/channel-state-accessors-are-unsound-generics-that-every-implementation-asserts.md
  channel.getState = () => channelStore.getState(channelId) as never
  channel.clearState = () => channelStore.clearState(channelId)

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

  if (createWireServices) {
    wireServices = await createWireServices(singletonServices, wire)
  }

  const services = {
    ...singletonServices,
    ...wireServices,
  }

  if (channelConfig.onDisconnect && meta.disconnect) {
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
        trace: storedTrace(traceparent),
      })
    } catch (e: any) {
      singletonServices.logger.error(
        `Error handling onDisconnect: ${e.message || e}`
      )
    }
  }
  await channelStore.removeChannels([channel.channelId])
  if (wireServices) {
    await closeWireServices(singletonServices.logger, wireServices)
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
  {
    channelId,
    channelStore,
    channelHandlerFactory,
  }: RunServerlessChannelParams<unknown>,
  data: unknown
): Promise<unknown> => {
  const singletonServices = getSingletonServices()
  const createWireServices = getCreateWireServices()
  let wireServices: WireServices | undefined
  const { openingData, channelName, pikkuUserId, traceparent } =
    await channelStore.getChannel(channelId)

  const { channel, channelHandler, channelConfig } = getVariablesForChannel({
    channelId,
    channelHandlerFactory,
    openingData,
    channelName,
  })
  channelHandler.trace = storedTrace(traceparent)
  channel.setState = (state) => channelStore.setState(channelId, state)
  // knowledge: decisions/internals/channel-state-accessors-are-unsound-generics-that-every-implementation-asserts.md
  channel.getState = () => channelStore.getState(channelId) as never
  channel.clearState = () => channelStore.clearState(channelId)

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

  if (createWireServices) {
    wireServices = await createWireServices(singletonServices, wire)
  }

  const services = {
    ...singletonServices,
    ...wireServices,
  }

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
    tracedLogger(singletonServices.logger, channelHandler.trace.traceId).error(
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
      errorId: channelHandler.trace.traceId,
    }
  } finally {
    if (wireServices) {
      await closeWireServices(singletonServices.logger, wireServices)
    }
  }
  return response
}
