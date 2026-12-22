import { checkId, type OutboundAdapter } from './registry.js'
import { pikkuState } from '../../pikku-state.js'
import { NotFoundError, UnauthorizedError } from '../../errors/errors.js'
import { addFunction, runPikkuFunc } from '../../function/function-runner.js'
import { runMiddleware } from '../../middleware-runner.js'
import { httpRouter } from '../http/routers/http-router.js'
import type { CoreHTTPFunctionWiring } from '../http/http.types.js'
import type {
  InboundMessagingWiring,
  MessagingWiring,
  OutboundMessagingWiring,
  MessagingAdapter,
  OutboundMessage,
  PikkuMessaging,
} from './messaging.types.js'

const resolvedAdapters = new WeakMap<
  InboundMessagingWiring,
  Promise<MessagingAdapter>
>()

const refusalReason = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

/**
 * Runs one inbound request and records how it ended: a refusal (a 401 or 403,
 * from the registration's middleware or the function gate) as `rejected`, anything
 * else as a message the handler accepted. The error is rethrown unchanged.
 */
const recordingOutcome = async <T>(
  services: CoreSingletonServices,
  name: string,
  run: () => Promise<T>
): Promise<T> => {
  const status = runtimeStatusFor(services)
  if (!status) return run()
  try {
    const result = await run()
    status.messageReceived(name)
    return result
  } catch (error) {
    const httpStatus = getErrorResponse(error as Error)?.status
    if (httpStatus === 401 || httpStatus === 403) {
      status.messagingRejected(name, refusalReason(error))
    } else {
      status.messageReceived(name)
    }
    throw error
  }
}

const messagingHandlerFuncId = (name: string) => `messaging__${name}__handler`

// knowledge: decisions/security/messaging-middleware-sessions-must-be-bridged-onto-the-wire.md
const bridgeMiddlewareSession = async (wire: PikkuRawWire): Promise<void> => {
  if (wire.session || !wire.getSession) return
  const session = await wire.getSession()
  if (session) {
    wire.session = session
  }
}

/**
 * Metadata the inspector recorded for the registered messaging handler.
 * The bootstrap loads every meta file before any wiring file, so this is
 * already populated by the time a handler registers. A handler wired by
 * hand rather than through codegen has no entry, and falls back to the
 * sessionless default below.
 */
const declaredHandlerMeta = (config: InboundMessagingWiring) => {
  const declaredFuncId = pikkuState(null, 'messaging', 'meta')[config.name]
    ?.pikkuFuncId
  return declaredFuncId
    ? pikkuState(null, 'function', 'meta')[declaredFuncId]
    : undefined
}

// knowledge: decisions/security/messaging-handlers-run-through-the-function-runner-gate.md
const registerMessagingHandler = (config: InboundMessagingWiring): string => {
  const funcId = messagingHandlerFuncId(config.name)
  const funcMeta = pikkuState(null, 'function', 'meta')
  const declared = declaredHandlerMeta(config)
  funcMeta[funcId] = {
    ...declared,
    pikkuFuncId: funcId,
    inputSchemaName: declared?.inputSchemaName ?? null,
    outputSchemaName: declared?.outputSchemaName ?? null,
    sessionless: declared?.sessionless ?? true,
  }
  addFunction(funcId, config.func)
  return funcId
}

/**
 * Tag middleware the inspector resolved for this registration. It is keyed by
 * messaging name rather than reachable from `config`, because `tags` is a
 * compile-time input everywhere — nothing at runtime maps a tag to its
 * middleware group.
 */
const messagingInheritedMiddleware = (config: InboundMessagingWiring) =>
  pikkuState(null, 'messaging', 'meta')[config.name]?.middleware

/**
 * Resolves a messaging registration's adapter, calling a factory adapter with the singleton services once and
 * caching the promise per registration.
 * @internal
 */
export const resolveMessagingAdapter = (
  config: InboundMessagingWiring,
  services: CoreSingletonServices
): Promise<MessagingAdapter> => {
  let resolved = resolvedAdapters.get(config)
  if (!resolved) {
    resolved =
      typeof config.adapter === 'function'
        ? Promise.resolve(config.adapter(services))
        : Promise.resolve(config.adapter)
    resolvedAdapters.set(config, resolved)
  }
  return resolved
}
import type {
  PikkuWire,
  PikkuRawWire,
  CoreSingletonServices,
} from '../../types/core.types.js'
import type { CorePikkuMiddleware } from '../../middleware/middleware.types.js'
import { childTraceWire, traceWire } from '../../trace.js'
import { getErrorResponse } from '../../errors/error-handler.js'
import { runtimeStatusFor } from '../../services/runtime-status-recorder.js'

// A transport already owns the incoming span. Give the nested handler its
// own span so the run stitcher can retain both, including the declared ID.
const invokeMessagingHandler = async (
  wire: PikkuRawWire,
  config: InboundMessagingWiring,
  handlerFuncId: string,
  singletonServices: CoreSingletonServices,
  parsed: unknown,
  inheritedMiddleware: ReturnType<typeof messagingInheritedMiddleware>
) => {
  await bridgeMiddlewareSession(wire)
  const parent = wire.trace
  if (parent && config.type !== 'listener')
    wire.trace = childTraceWire(parent).trace
  try {
    return await runPikkuFunc('messaging', config.name, handlerFuncId, {
      singletonServices,
      data: () => parsed,
      auth: config.auth,
      inheritedMiddleware,
      spanFunctionId: pikkuState(null, 'messaging', 'meta')[config.name]
        ?.pikkuFuncId,
      wire,
    })
  } finally {
    wire.trace = parent
  }
}

/**
 * Registers an outbound provider for direct and managed sends when only name and
 * adapter are given. Set provider alongside the inbound wiring to support both.
 *
 * For inbound messages, the adapter normalizes each event before calling `func`.
 *
 * - `webhook` registers `POST <route>` (and `GET <route>` for adapters with `verifyWebhook`,
 *   answering the platform's challenge; a failed challenge is a 401).
 * - `websocket` registers a channel at `route`; replies go back over the socket.
 * - `listener` registers no route; `MessagingService.start()` opens the adapter outward.
 *
 * The routes themselves are unauthenticated, so verify the platform's signature in the registration's
 * `middleware`. That middleware runs before the function gate and may establish the session the
 * handler's `auth` then checks. A non-empty `text`, `richContent` or `attachments` return value is
 * sent back to the sender through the adapter.
 *
 * @param config - The registration name, adapter and optional inbound configuration.
 * @throws Error when `type` is unknown, or `route` is missing for `webhook`/`websocket`.
 * @example snippet: messagingWebsocket
 */
export function wireMessaging<P extends OutboundAdapter>(
  config: OutboundMessagingWiring & { adapter: P }
): P
export function wireMessaging<P extends OutboundAdapter>(
  config: InboundMessagingWiring & { provider: P }
): P
export function wireMessaging(config: MessagingWiring): void
export function wireMessaging(config: MessagingWiring): OutboundAdapter | void {
  const provider = config.type === undefined ? config.adapter : config.provider
  const providers = pikkuState(null, 'messaging', 'providers')
  const wirings = pikkuState(null, 'messaging', 'wirings')
  if (providers.has(config.name) || wirings.has(config.name))
    throw new Error(`Duplicate messaging wiring '${config.name}'`)
  if (provider) checkId(config.name)
  if (config.type === undefined) {
    providers.set(config.name, config.adapter)
    return config.adapter
  }

  const { type, name } = config
  switch (type) {
    case 'webhook':
      wireWebhookMessaging(config)
      break
    case 'websocket':
      wireWebsocketMessaging(config)
      break
    case 'listener':
      break
    default:
      throw new Error(
        `Unknown messaging transport '${String(type)}' for '${name}'`
      )
  }
  wirings.set(name, config)
  if (provider) providers.set(name, provider)
  return provider
}

const wireWebhookMessaging = (config: InboundMessagingWiring): void => {
  const { name, route, adapter } = config
  if (!route) {
    throw new Error(`Messaging webhook '${name}' requires a route`)
  }

  const postFuncId = `messaging__${name}__post`
  const routes = pikkuState(null, 'http', 'routes')

  const postHandler = {
    auth: false,
    func: createWebhookPostHandler(config),
  }

  addFunction(postFuncId, postHandler)

  if (!routes.has('post')) {
    routes.set('post', new Map())
  }
  routes.get('post')!.set(route, {
    method: 'post',
    route,
    func: postHandler,
    auth: false,
    // A messaging handler takes (services, data, wire) rather than a pikku
    // function's shape, so it never matches CorePikkuFunctionConfig. It is only
    // ever invoked through runPikkuFunc, which is what makes that safe.
  } as unknown as CoreHTTPFunctionWiring<unknown, unknown, string>)

  // knowledge: decisions/internals/messaging-adapters-resolve-lazily-and-are-promise-cached.md
  if (typeof adapter === 'function' || adapter.verifyWebhook) {
    const verifyFuncId = `messaging__${name}__verify`

    const verifyHandler = {
      auth: false,
      func: createWebhookVerifyHandler(config),
    }

    addFunction(verifyFuncId, verifyHandler)

    if (!routes.has('get')) {
      routes.set('get', new Map())
    }
    routes.get('get')!.set(route, {
      method: 'get',
      route,
      func: verifyHandler,
      auth: false,
      // knowledge: decisions/internals/messaging-webhook-challenges-echo-bytes-not-json.md
      returnsJSON: false,
    } as unknown as CoreHTTPFunctionWiring<unknown, unknown, string>)
  }

  httpRouter.reset()
}

const createWebhookPostHandler = (config: InboundMessagingWiring) => {
  const { name, middleware: userMiddleware } = config
  const handlerFuncId = registerMessagingHandler(config)
  const inheritedMiddleware = messagingInheritedMiddleware(config)

  return async (
    services: CoreSingletonServices,
    data: unknown,
    wire: PikkuWire
  ) => {
    const adapter = await resolveMessagingAdapter(config, services)

    if (adapter.verifyWebhook) {
      const status = runtimeStatusFor(services)
      let verifyResult
      try {
        verifyResult = await adapter.verifyWebhook(data, wire.http?.request)
      } catch (error) {
        // An adapter that checks signatures in here (Slack) refuses by throwing.
        status?.messagingRejected(name, refusalReason(error))
        throw error
      }
      // Returning at all means the adapter did not refuse the request: a handshake
      // (`verified: true`) or a request that passed its signature check.
      status?.messagingVerified(name)
      if (verifyResult.verified) {
        return verifyResult.response
      }
    }

    const parsed = adapter.parse(data)
    if (!parsed) {
      return { ok: true }
    }

    const messaging: PikkuMessaging = {
      name,
      senderId: parsed.senderId,
      platform: adapter.name,
      reply: (msg: OutboundMessage) =>
        adapter.send(parsed.senderId, msg, parsed),
    }
    wire.messaging = messaging

    // Messaging middleware runs outside the gate so it can establish the session the gate checks.
    const invoke = () =>
      invokeMessagingHandler(
        wire,
        config,
        handlerFuncId,
        services,
        parsed,
        inheritedMiddleware
      )

    const messagingMiddleware = userMiddleware as
      CorePikkuMiddleware[] | undefined
    const result: any = await recordingOutcome(services, name, () =>
      messagingMiddleware?.length
        ? runMiddleware(services, wire, messagingMiddleware, invoke)
        : invoke()
    )

    if (result && (result.text || result.richContent || result.attachments)) {
      await messaging.reply(result as OutboundMessage)
    }
    return { ok: true }
  }
}

const createWebhookVerifyHandler = (config: InboundMessagingWiring) => {
  return async (
    services: CoreSingletonServices,
    _data: unknown,
    wire: PikkuWire
  ) => {
    const adapter = await resolveMessagingAdapter(config, services)
    if (!adapter.verifyWebhook) {
      throw new NotFoundError(
        `Messaging '${config.name}' does not support webhook verification`
      )
    }

    const query = wire.http?.request?.query()
    // A GET with no parameters is an uptime probe, not a handshake attempt.
    const attempt = Object.keys(query ?? {}).length > 0
    const status = attempt ? runtimeStatusFor(services) : undefined
    let result
    try {
      result = await adapter.verifyWebhook(query, wire.http?.request)
    } catch (error) {
      status?.messagingRejected(config.name, refusalReason(error))
      throw error
    }
    if (!result.verified) {
      status?.messagingRejected(config.name, 'Webhook verification failed')
      throw new UnauthorizedError('Webhook verification failed')
    }
    status?.messagingVerified(config.name)
    // knowledge: decisions/internals/messaging-webhook-challenges-echo-bytes-not-json.md
    const response = result.response
    if (typeof response === 'string' || typeof response === 'number') {
      return String(response)
    }
    wire.http?.response?.header('content-type', 'application/json')
    return JSON.stringify(response)
  }
}

const wireWebsocketMessaging = (config: InboundMessagingWiring): void => {
  const { name, route } = config
  if (!route) {
    throw new Error(`Messaging WebSocket '${name}' requires a route`)
  }

  const channelsMeta = pikkuState(null, 'channel', 'meta')
  const channels = pikkuState(null, 'channel', 'channels')

  const messageFuncId = `messaging__${name}__message`
  const connectFuncId = `messaging__${name}__connect`

  const funcMeta = pikkuState(null, 'function', 'meta')
  funcMeta[messageFuncId] = {
    pikkuFuncId: messageFuncId,
    inputSchemaName: null,
    outputSchemaName: null,
    sessionless: true,
  }
  funcMeta[connectFuncId] = {
    pikkuFuncId: connectFuncId,
    inputSchemaName: null,
    outputSchemaName: null,
    sessionless: true,
  }

  channelsMeta[name] = {
    name,
    route,
    messaging: true,
    input: null,
    connect: { pikkuFuncId: connectFuncId },
    disconnect: null,
    message: { pikkuFuncId: messageFuncId },
    messageWirings: {},
  }

  const userMiddleware = config.middleware as CorePikkuMiddleware[] | undefined
  const handlerFuncId = registerMessagingHandler(config)
  const inheritedMiddleware = messagingInheritedMiddleware(config)

  addFunction(connectFuncId, {
    auth: false,
    func: async (services: any, _data: unknown, wire: PikkuWire) => {
      const adapter = await resolveMessagingAdapter(config, services)
      wire.messaging = {
        name,
        senderId: '',
        platform: adapter.name,
        reply: async (msg: OutboundMessage) => {
          await wire.channel?.send(msg)
        },
      } satisfies PikkuMessaging
    },
  })

  addFunction(messageFuncId, {
    auth: false,
    func: async (services: any, data: unknown, wire: PikkuWire) => {
      const adapter = await resolveMessagingAdapter(config, services)
      const parsed = adapter.parse(data)
      if (!parsed) return

      const messaging: PikkuMessaging = {
        name,
        senderId: parsed.senderId,
        platform: adapter.name,
        reply: async (msg: OutboundMessage) => {
          await wire.channel?.send(msg)
        },
      }
      wire.messaging = messaging

      const invoke = () =>
        invokeMessagingHandler(
          wire,
          config,
          handlerFuncId,
          services,
          parsed,
          inheritedMiddleware
        )

      const messagingMiddleware = userMiddleware as
        CorePikkuMiddleware[] | undefined
      const result: any = await recordingOutcome(services, name, () =>
        messagingMiddleware?.length
          ? runMiddleware(services, wire, messagingMiddleware, invoke)
          : invoke()
      )

      if (result && (result.text || result.richContent || result.attachments)) {
        await messaging.reply(result)
      }
    },
  })

  // knowledge: decisions/internals/messaging-wiring-is-a-meta-wiring-over-http-and-channels.md
  channels.set(name, {
    name,
    route,
    auth: false,
    onConnect: { func: async () => {} },
    onMessage: { func: async () => {} },
  })

  httpRouter.reset()
}

/** The returned callback is what a MessagingService passes to `adapter.init()`. */
export const createListenerMessageHandler = (
  name: string,
  config: InboundMessagingWiring,
  singletonServices: CoreSingletonServices
): ((rawData: unknown) => Promise<void>) => {
  const userMiddleware = config.middleware as CorePikkuMiddleware[] | undefined
  const handlerFuncId = registerMessagingHandler(config)
  const inheritedMiddleware = messagingInheritedMiddleware(config)

  return async (rawData: unknown): Promise<void> => {
    const adapter = await resolveMessagingAdapter(config, singletonServices)
    const parsed = adapter.parse(rawData)
    if (!parsed) return

    // Here rather than left to the function runner: middleware runs first.
    const wire: PikkuRawWire = traceWire()
    const messaging: PikkuMessaging = {
      name,
      senderId: parsed.senderId,
      platform: adapter.name,
      reply: (msg: OutboundMessage) =>
        adapter.send(parsed.senderId, msg, parsed),
    }
    wire.messaging = messaging

    const invoke = () =>
      invokeMessagingHandler(
        wire,
        config,
        handlerFuncId,
        singletonServices,
        parsed,
        inheritedMiddleware
      )

    // knowledge: decisions/internals/messaging-listener-middleware-runs-without-an-rpc-on-the-wire.md
    const result: any = await recordingOutcome(singletonServices, name, () =>
      userMiddleware?.length
        ? runMiddleware(
            singletonServices,
            wire as PikkuWire,
            userMiddleware,
            invoke
          )
        : invoke()
    )

    if (result && (result.text || result.richContent || result.attachments)) {
      await messaging.reply(result as OutboundMessage)
    }
  }
}
