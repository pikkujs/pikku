import type { Channel } from './channel-store.js'
import type { CoreServices, CoreUserSession } from '../../types/core.types.js'
import type { JSONValue } from '../../utils.js'
import type {
  CorePikkuChannelMiddleware,
  BinaryData,
  ChannelMessageMeta,
  CoreChannel,
  PikkuChannelHandler,
} from './channel.types.js'
import { pikkuState } from '../../pikku-state.js'
import { runPikkuFunc } from '../../function/function-runner.js'
import { isChannelRPCPending, isChannelRPCResponse } from './channel-rpc.js'
import { handleChannelRPCResponse } from './channel-host-rpc.js'
import type { SessionService } from '../../services/user-session-service.js'
import { createMiddlewareSessionWireProps } from '../../services/user-session-service.js'
import { childTraceWire } from '../../trace.js'
import { reusableWireServices } from './channel-common.js'
import {
  getEventHubDistributor,
  getSubscribeMeta,
  subscribeChannelToTopic,
} from './event-hub/runtime.js'
const getChannelMeta = (channelName: string) => {
  return pikkuState(null, 'channel', 'meta')[channelName]
}

const getRouteMeta = (
  channelName: string,
  routingProperty?: string,
  routerValue?: string
): ChannelMessageMeta => {
  const channelMeta = pikkuState(null, 'channel', 'meta')[channelName]
  if (!channelMeta) {
    throw new Error(`Channel ${channelName} not found`)
  }
  if (!routingProperty) {
    if (!channelMeta.message) {
      throw new Error(`Channel ${channelName} has no default message route`)
    }
    return channelMeta.message
  }
  if (!routerValue) {
    throw new Error(
      `Channel ${channelName} requires a router value for ${routingProperty}`
    )
  }
  const route = channelMeta.messageWirings[routingProperty]?.[routerValue]
  if (!route) {
    throw new Error(
      `Channel ${channelName} has no route for ${routingProperty}:${routerValue}`
    )
  }
  return route
}

const validateAuth = (
  requiresSession: boolean,
  session: CoreUserSession | undefined,
  onMessage: any
) => {
  const auth =
    typeof onMessage === 'function'
      ? requiresSession
      : onMessage.auth === undefined
        ? requiresSession
        : onMessage.auth

  if (auth && !session) {
    return false
  }
  return true
}

export const processMessageHandlers = (
  services: CoreServices,
  channelConfig: CoreChannel<any, any>,
  channelHandler: PikkuChannelHandler,
  userSession?: SessionService<CoreUserSession>,
  wireServices?: Record<string, unknown>,
  onSubscribed?: () => Promise<void>
) => {
  const logger = services.logger
  const requiresSession = channelConfig.auth !== false

  const processMessage = async (
    data: JSONValue,
    onMessage: any,
    routingProperty?: string,
    routerValue?: string,
    expectedTopic?: string
  ): Promise<unknown> => {
    if (
      !validateAuth(
        requiresSession,
        userSession?.get() as CoreUserSession | undefined,
        onMessage
      )
    ) {
      const routeMessage = routingProperty
        ? `route '${routingProperty}:${routerValue}'`
        : 'the default message route'
      logger.error(
        `Channel ${channelConfig.name} with id ${channelHandler.getChannel().channelId} requires a session for ${routeMessage}. No session is attached to this websocket connection. Ensure auth middleware establishes a session during websocket upgrade, and configure sessionStore when the runtime needs persisted sessions.`
      )
      // knowledge: questions/unauthorized-channel-replies-escape-the-declared-out-type.md
      await channelHandler.getChannel().send(`Unauthorized for ${routeMessage}`)
      return
    }

    const routeMeta = getRouteMeta(
      channelConfig.name,
      routingProperty,
      routerValue
    )
    const { packageName, middleware: routeInheritedMiddleware } = routeMeta

    const pikkuFuncId = routeMeta.pikkuFuncId

    // Get wire middleware: channel-level middleware + message-specific middleware
    const channelWireMiddleware = channelConfig.middleware || []

    // knowledge: decisions/internals/channel-message-handlers-accept-three-config-shapes.md
    const isWrapper =
      onMessage &&
      typeof onMessage === 'object' &&
      'func' in onMessage &&
      ((typeof onMessage.func === 'object' && 'func' in onMessage.func) ||
        'middleware' in onMessage)
    const messageWireMiddleware = isWrapper ? onMessage.middleware || [] : []

    // Combine channel middleware with message middleware (actual functions)
    // Channel middleware runs first, then message middleware
    const wireMiddleware = [...channelWireMiddleware, ...messageWireMiddleware]

    // Inherited middleware comes from metadata (tag groups, non-inline wire)
    const inheritedMiddleware = routeInheritedMiddleware || []

    // Create unique cache key that includes routing info to avoid cache collisions
    // when multiple message handlers use the same function
    const cacheKey = routingProperty
      ? `${channelConfig.name}:${routingProperty}:${routerValue}`
      : `${channelConfig.name}:default`

    const channelMeta = getChannelMeta(channelConfig.name)
    const wireChannelMiddleware = channelConfig.channelMiddleware || []

    const subscribe = getSubscribeMeta(pikkuFuncId, packageName)

    const result = await runPikkuFunc('channel', cacheKey, pikkuFuncId, {
      singletonServices: services,
      wireServices: reusableWireServices(
        pikkuFuncId,
        packageName,
        wireServices
      ),
      data: () => data,
      inheritedMiddleware,
      wireMiddleware,
      inheritedChannelMiddleware: channelMeta?.channelMiddleware,
      // knowledge: questions/channel-middleware-accepts-bare-factories-that-nothing-resolves.md
      wireChannelMiddleware:
        wireChannelMiddleware as CorePikkuChannelMiddleware[],
      coerceDataFromSchema: true,
      tags: channelConfig.tags,
      sessionService: userSession,
      wire: {
        channel: channelHandler.getChannel(),
        ...childTraceWire(channelHandler.trace),
        ...(userSession && createMiddlewareSessionWireProps(userSession)),
      },
      packageName,
    })

    if (subscribe) {
      if (expectedTopic !== undefined && result !== expectedTopic) return
      // The function ran the normal path (session, scopes, permissions) and
      // answered with a topic. That is the framework's, not the client's: the
      // channel is subscribed to it and the client is told nothing of it.
      const distributor = getEventHubDistributor()
      if (!distributor) {
        throw new Error(
          `Subscribe function '${pikkuFuncId}' needs an event hub distributor, and none was set by the runtime`
        )
      }
      subscribeChannelToTopic(distributor, channelHandler, result, {
        pikkuFuncId,
        packageName,
        wireType: 'channel',
        wireId: cacheKey,
        routingProperty,
        routerValue,
        input: data,
        session: userSession?.get(),
      })
      if (expectedTopic === undefined) await onSubscribed?.()
      return undefined
    }
    return result
  }

  const onMessage = async (rawData: unknown): Promise<unknown> => {
    let result: unknown
    let processed = false

    let frame: any
    if (typeof rawData === 'string') {
      try {
        frame = JSON.parse(rawData)
      } catch {
        // Most likely a json error.. ignore
      }
    }

    // Taken ahead of routing so every channel gets reverse RPC without
    // declaring a route for replies, and so an answer to a call someone is
    // still awaiting can never be mistaken for a new message.
    if (isChannelRPCResponse(frame) || isChannelRPCPending(frame)) {
      handleChannelRPCResponse(channelHandler.getChannel().channelId, frame)
      return
    }

    // Route-specific handling
    if (typeof rawData === 'string' && channelConfig.onMessageWiring) {
      const messageData: any = frame

      if (messageData) {
        const entries = Object.entries(channelConfig.onMessageWiring)
        for (const [routingProperty, routes] of entries) {
          const routerValue = messageData[routingProperty]
          if (routerValue && routes[routerValue]) {
            const { [routingProperty]: _, ...data } = messageData

            processed = true
            const routeResult = await processMessage(
              data,
              routes[routerValue],
              routingProperty,
              routerValue
            )
            // The routing key is echoed so the client can match the reply.
            // Assigning it to a primitive throws under ESM strict mode, so a
            // primitive result is wrapped rather than mutated.
            result =
              routeResult !== null && typeof routeResult === 'object'
                ? Object.assign(routeResult, { [routingProperty]: routerValue })
                : routeResult === undefined
                  ? { [routingProperty]: routerValue }
                  : { [routingProperty]: routerValue, result: routeResult }
            break
          }
        }

        // Default handler if no routes matched but json data was parsed
        if (!processed && channelConfig.onMessage) {
          processed = true
          result = await processMessage(messageData, channelConfig.onMessage)
        }
      }
    }

    // Default handler if no routes matched and json data wasn't parsed
    if (!processed && channelConfig.onMessage) {
      processed = true
      result = await processMessage(
        rawData as JSONValue,
        channelConfig.onMessage
      )
    }

    if (!processed) {
      logger.error(
        `No handler found for message in channel ${channelConfig.name} for ${JSON.stringify(rawData)}`
      )
      logger.error(`Channel config name: ${channelConfig.name}`)
    }

    return result
  }

  const onBinaryMessage = channelConfig.onBinaryMessage
    ? async (data: BinaryData): Promise<BinaryData | void> => {
        if (
          !validateAuth(
            requiresSession,
            userSession?.get() as CoreUserSession | undefined,
            channelConfig
          )
        ) {
          logger.error(
            `Channel ${channelConfig.name} with id ${channelHandler.getChannel().channelId} requires a session for binary message`
          )
          return
        }
        return channelConfig.onBinaryMessage!(
          services,
          data,
          channelHandler.getChannel()
        )
      }
    : undefined

  const restore = async (
    stored: NonNullable<Channel['subscriptions']>[number]
  ) => {
    const {
      routingProperty,
      routerValue,
      pikkuFuncId,
      packageName,
      expiresAt,
    } = stored
    if (expiresAt !== undefined && expiresAt <= Date.now()) return
    const route = getRouteMeta(channelConfig.name, routingProperty, routerValue)
    if (
      route.pikkuFuncId !== pikkuFuncId ||
      route.packageName !== packageName ||
      !getSubscribeMeta(pikkuFuncId, packageName)
    )
      return
    const handler =
      routingProperty && routerValue
        ? channelConfig.onMessageWiring?.[routingProperty]?.[routerValue]
        : channelConfig.onMessage
    if (handler)
      await processMessage(
        stored.input as JSONValue,
        handler,
        routingProperty,
        routerValue,
        stored.topic
      )
  }
  return { onMessage, onBinaryMessage, restore }
}
