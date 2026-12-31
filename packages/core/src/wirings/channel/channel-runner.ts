import { heartbeatTiming } from './local/channel-heartbeat.js'
import { NotFoundError } from '../../errors/errors.js'
import { addFunction } from '../../function/function-runner.js'
import type { CorePikkuFunctionConfig } from '../../function/functions.types.js'
import { pikkuState, getSingletonServices } from '../../pikku-state.js'
import {
  coerceTopLevelDataFromSchema,
  validateSchema,
} from '../../schema/index.js'
import type { SessionService } from '../../services/user-session-service.js'
import { httpRouter } from '../http/routers/http-router.js'
import type {
  ChannelMeta,
  CoreChannel,
  RunChannelOptions,
  RunChannelParams,
} from './channel.types.js'

type HandlerConfig = CorePikkuFunctionConfig<any, any>

/**
 * The config to register for a channel handler: the handler itself when it is a
 * direct function config, or its inner `func` when it is a wrapper.
 *
 * knowledge: decisions/internals/channel-message-handlers-accept-three-config-shapes.md
 */
const registeredHandler = (handler: unknown): HandlerConfig => {
  const candidate = handler as { func?: unknown }
  return typeof candidate.func === 'function'
    ? (handler as HandlerConfig)
    : (candidate.func as HandlerConfig)
}

/**
 * Wires a realtime channel (a WebSocket, or a serverless equivalent) to a route.
 *
 * `onConnect` runs once when a client connects, `onDisconnect` once when it
 * leaves, and each message goes to the `onMessageWiring` handler its routing key
 * selects, or to `onMessage` when none matches. A channel requires a session
 * unless it sets `auth: false`. HTTP middleware registered for `'*'` runs on
 * upgrade and can establish the session before `onConnect`. Channel `middleware`
 * runs on incoming messages. Use `channelMiddleware` for outgoing sends and replies.
 *
 * Registration needs the metadata `pikku` generates for the channel. When none is
 * found the wiring is skipped with a warning rather than throwing.
 *
 * @param channel - The channel's name, route, lifecycle and message handlers, and middleware.
 *
 * @example snippet: wireChannel
 */
export const wireChannel = <
  In,
  Channel extends string,
  ChannelConnect,
  ChannelDisconnect,
  ChannelFunctionMessage,
>(
  channel: CoreChannel<
    In,
    Channel,
    ChannelConnect,
    ChannelDisconnect,
    ChannelFunctionMessage
  >
) => {
  if (channel.resume && channel.heartbeat === false)
    throw new Error('Channel resumption requires heartbeat expiry')
  if (channel.heartbeat) heartbeatTiming(channel.heartbeat)
  if (channel.rooms) {
    const ids = new Set<string>()
    for (const room of channel.rooms) {
      if (ids.has(room.id))
        throw new Error(
          `Duplicate room '${room.id}' on channel '${channel.name}'`
        )
      ids.add(room.id)
    }
  }
  const channelsMeta = pikkuState(null, 'channel', 'meta')
  const channelMeta = channelsMeta[channel.name]
  if (!channelMeta) {
    console.warn(
      `[pikku] Skipping channel '${channel.name}' — metadata not found. Consider moving this wiring to its own file.`
    )
    return
  }

  if (channel.onConnect && channelMeta.connect) {
    addFunction(
      channelMeta.connect.pikkuFuncId,
      registeredHandler(channel.onConnect)
    )
  }

  if (channel.onDisconnect && channelMeta.disconnect) {
    addFunction(
      channelMeta.disconnect.pikkuFuncId,
      registeredHandler(channel.onDisconnect)
    )
  }

  if (channel.onMessage && channelMeta.message?.pikkuFuncId) {
    addFunction(
      channelMeta.message.pikkuFuncId,
      registeredHandler(channel.onMessage)
    )
  }

  if (channel.onMessageWiring && channelMeta.messageWirings) {
    Object.entries(channel.onMessageWiring).forEach(([channelKey, wirings]) => {
      const channelWirings = channelMeta.messageWirings[channelKey]
      if (!channelWirings) return

      Object.entries(wirings).forEach(([wiringKey, handler]) => {
        const wiringMeta = channelWirings[wiringKey]
        if (!wiringMeta) return

        addFunction(wiringMeta.pikkuFuncId, registeredHandler(handler))
      })
    })
  }

  pikkuState(null, 'channel', 'channels').set(channel.name, channel)
}

const getMatchingChannelConfig = (path: string) => {
  const matchedPath = httpRouter.match('get', path)
  if (!matchedPath) {
    return null
  }

  const meta = pikkuState(null, 'channel', 'meta')
  const channelMeta = Object.values(meta).find(
    (channelConfig) => channelConfig.route === matchedPath.route
  )
  if (!channelMeta) {
    return null
  }

  const channels = pikkuState(null, 'channel', 'channels')
  const channelConfig = channels.get(channelMeta.name)
  if (!channelConfig) {
    return null
  }

  return {
    matchedPath,
    params: matchedPath.params,
    channelConfig,
    schemaName: channelMeta.input,
    meta: channelMeta,
  }
}

/**
 * Matches a route to a wired channel and validates its opening data against the channel's input schema.
 * @throws {NotFoundError} When no channel is wired at `route`.
 * @internal
 */
export const openChannel = async ({
  route,
  coerceDataFromSchema = true,
  request,
}: Pick<CoreChannel<unknown, string>, 'route'> &
  RunChannelParams<unknown> & {
    userSession: SessionService<any>
  } & RunChannelOptions): Promise<{
  openingData: unknown
  channelConfig: CoreChannel<unknown, any>
  meta: ChannelMeta
}> => {
  const singletonServices = getSingletonServices()
  const matchingChannel = getMatchingChannelConfig(route)
  if (!matchingChannel) {
    singletonServices.logger.info(`Channel not found: ${route}`)
    throw new NotFoundError(`Channel not found: ${route}`)
  }

  const { params, channelConfig, schemaName, meta } = matchingChannel

  const requiresSession = channelConfig.auth !== false
  request?.setParams(params)

  singletonServices.logger.info(
    `Matched channel: ${channelConfig.name} | route: ${channelConfig.route} | auth: ${requiresSession.toString()}`
  )

  let openingData: any | undefined
  if (request) {
    openingData = await request.data()
    if (coerceDataFromSchema && schemaName) {
      coerceTopLevelDataFromSchema(schemaName, openingData)
    }
    await validateSchema(
      singletonServices.logger,
      singletonServices.schema,
      schemaName,
      openingData
    )
  }

  return { openingData, channelConfig, meta }
}
