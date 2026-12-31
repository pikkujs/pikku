import type {
  CoreHTTPFunctionWiring,
  RunHTTPWiringOptions,
  PikkuHTTP,
  PikkuHTTPRequest,
  PikkuHTTPResponse,
  HTTPWiringMeta,
  HTTPMethod,
} from './http.types.js'
import type {
  CorePikkuFunction,
  CorePikkuFunctionSessionless,
  CorePikkuPermission,
} from '../../function/functions.types.js'
import type {
  CoreUserSession,
  PikkuRawWire,
  PikkuWire,
} from '../../types/core.types.js'
import type {
  CorePikkuMiddleware,
  CorePikkuMiddlewareGroup,
} from '../../middleware/middleware.types.js'
import { NotFoundError } from '../../errors/errors.js'
import { createWeakUID, isSerializable } from '../../utils.js'
import {
  isValidTraceId,
  resolveHTTPTrace,
  type TraceContext,
} from '../../trace.js'
import {
  getSingletonServices,
  getCreateWireServices,
} from '../../pikku-state.js'
import {
  PikkuSessionService,
  createMiddlewareSessionWireProps,
} from '../../services/user-session-service.js'
import { getErrorResponse } from '../../errors/error-handler.js'
import { handleHTTPError } from '../../handle-error.js'
import { isProduction } from '../../env.js'
import { pikkuState } from '../../pikku-state.js'
import { streamErrorFrames } from './http-stream-protocol.js'
import { PikkuFetchHTTPResponse } from './pikku-fetch-http-response.js'
import { PikkuFetchHTTPRequest } from './pikku-fetch-http-request.js'
import type {
  BinaryData,
  PikkuChannel,
  PikkuChannelHandler,
} from '../channel/channel.types.js'
// The leaf module, not the channel-rpc barrel: http needs one refusal
// function, and the barrel drags in 4,932 lines of channel RPC runtime.
import { unsupportedChannelRemote } from '../channel/channel-rpc.types.js'
import {
  addFunction,
  findFunctionConfig,
  runPikkuFunc,
} from '../../function/function-runner.js'
import { enforceRateLimit } from '../../rate-limit/rate-limit-runner.js'
import { applyWebResponse } from './web-request.js'
import { httpRouter } from './routers/http-router.js'
import {
  getEventHubDistributor,
  getSubscribeMeta,
  subscribeChannelToTopic,
} from '../channel/event-hub/runtime.js'
import { DEFAULT_SSE_HEARTBEAT_MS } from '../channel/event-hub/event-hub-distributor.js'
import { validateSchema } from '../../schema/index.js'
import { runMiddleware } from '../../middleware-runner.js'

function extractHeadersFromRequest(
  request: PikkuHTTPRequest,
  headerKeys: string[]
): Record<string, string | string[] | undefined> {
  const headers: Record<string, string | string[] | undefined> = {}
  for (const headerName of headerKeys) {
    const value = request.header(headerName)
    if (value !== null) {
      headers[headerName] = value
    }
  }
  return headers
}

/**
 * Adds middleware that runs before every HTTP route whose path matches `pattern`.
 *
 * `'*'` matches every route, and is also what an unmatched `OPTIONS` request
 * runs, so CORS middleware belongs there. Calling it again for the same pattern
 * appends rather than replaces. Group middleware runs before a route's own
 * `middleware` and before the permissions on its function.
 *
 * @param pattern - `'*'`, or a route prefix such as `'/orders'`.
 * @param middleware - The middleware to add, in the order it should run.
 * @param packageName - The addon package that owns the group; `null` for the app.
 * @returns The `middleware` passed in, so a group can be declared and exported in one statement.
 *
 * @example snippet: httpMiddleware
 */
export const addHTTPMiddleware = <PikkuMiddleware extends CorePikkuMiddleware>(
  pattern: string,
  middleware: CorePikkuMiddlewareGroup,
  packageName: string | null = null
): CorePikkuMiddlewareGroup => {
  const httpGroups = pikkuState(packageName, 'middleware', 'httpGroup')
  const existing = httpGroups[pattern] as CorePikkuMiddleware[] | undefined
  httpGroups[pattern] = existing
    ? [...existing, ...(middleware as CorePikkuMiddleware[])]
    : middleware
  return middleware
}

/**
 * Wires a pikku function to one HTTP method and route.
 *
 * A route requires a session unless it sets `auth: false`, and an open route
 * can only point at a sessionless function. Every `:param` in `route` must be a
 * key of the function's input, which is checked at compile time. On a request
 * the route's `headers` schema is validated first, then middleware, then the
 * function's permissions, then the function itself; its return value is sent as
 * JSON unless `returnsJSON` is `false` or it returns a `Response`.
 *
 * Registration needs the metadata `pikku` generates for the route. When none is
 * found the wiring is skipped with a warning rather than throwing.
 *
 * @param httpWiring - The method, route, function and options for this route.
 *
 * @example snippet: httpSingleRoute
 */
export const wireHTTP = <
  In,
  Out,
  Route extends string,
  PikkuFunction extends CorePikkuFunction<In, Out> = CorePikkuFunction<In, Out>,
  PikkuFunctionSessionless extends CorePikkuFunctionSessionless<In, Out> =
    CorePikkuFunctionSessionless<In, Out>,
  PikkuPermissionGroup extends CorePikkuPermission<In> =
    CorePikkuPermission<In>,
  PikkuMiddleware extends CorePikkuMiddleware = CorePikkuMiddleware,
>(
  httpWiring: CoreHTTPFunctionWiring<
    In,
    Out,
    Route,
    PikkuFunction,
    PikkuFunctionSessionless,
    PikkuPermissionGroup,
    PikkuMiddleware
  >
) => {
  const httpMeta = pikkuState(null, 'http', 'meta')
  const routeMeta = httpMeta[httpWiring.method][httpWiring.route]
  if (!routeMeta) {
    console.warn(
      `[pikku] Skipping HTTP route '${httpWiring.method.toUpperCase()} ${httpWiring.route}' — metadata not found. Consider moving this wiring to its own file.`
    )
    return
  }
  if (httpWiring.func) {
    addFunction(
      routeMeta.pikkuFuncId,
      httpWiring.func,
      routeMeta.packageName ?? null
    )
  }
  const routes = pikkuState(null, 'http', 'routes')
  if (!routes.has(httpWiring.method)) {
    routes.set(httpWiring.method, new Map())
  }
  pikkuState(null, 'http', 'routes')
    .get(httpWiring.method)
    // knowledge: decisions/internals/wiring-registries-erase-the-generics-their-wire-functions-capture.md
    ?.set(httpWiring.route, httpWiring as CoreHTTPFunctionWiring<any, any, any>)
}

const getMatchingRoute = (requestType: HTTPMethod, requestPath: string) => {
  const method = requestType.toLowerCase() as HTTPMethod
  const matchedPath = httpRouter.match(method, requestPath)

  if (matchedPath) {
    const route = pikkuState(null, 'http', 'routes')
      .get(method)!
      .get(matchedPath.route)!
    const meta = pikkuState(null, 'http', 'meta')[method][route.route]

    return {
      matchedPath,
      params: matchedPath.params,
      route,
      meta: meta!,
    }
  }
}

/**
 * Bundles a request and response into the `http` part of a wire, or `undefined` when neither is given.
 * @internal
 */
export const createHTTPWire = (
  request: PikkuHTTPRequest | undefined,
  response: PikkuHTTPResponse | undefined
): PikkuHTTP | undefined => {
  let http: PikkuHTTP | undefined = undefined

  if (request || response) {
    http = {}
    if (request) {
      http.request = request
    }
    if (response) {
      http.response = response
    }
  }

  return http
}

/** The generated function behind `POST /rpc/:rpcName`. */
const PUBLIC_RPC_FUNCTION = 'rpcCaller'

const executeRoute = async (
  services: {
    singletonServices: any
    createWireServices?: any
    skipUserSession: boolean
    trace: TraceContext
  },
  matchedRoute: {
    matchedPath: any
    params: any
    route: CoreHTTPFunctionWiring<any, any, any>
    meta: HTTPWiringMeta
  },
  http: PikkuHTTP,
  options: {
    coerceDataFromSchema: boolean
  }
) => {
  const { params, route, meta } = matchedRoute
  const { singletonServices, createWireServices, skipUserSession, trace } =
    services
  const userSession = new PikkuSessionService<CoreUserSession>(
    singletonServices.sessionStore
  )

  http?.request?.setParams(params)

  // The public RPC route dispatches to whichever function its `rpcName` names,
  // so that function's own limit is the one that applies, counted per function.
  const rpcTarget =
    meta.pikkuFuncId === PUBLIC_RPC_FUNCTION &&
    typeof params?.rpcName === 'string'
      ? findFunctionConfig(params.rpcName, meta.packageName ?? null)
      : undefined
  const limited =
    rpcTarget ?? findFunctionConfig(meta.pikkuFuncId, meta.packageName ?? null)

  await enforceRateLimit({
    wire: 'http',
    scope: rpcTarget
      ? `${meta.method}:${meta.route}:${params.rpcName}`
      : `${meta.method}:${meta.route}`,
    override: route.rateLimit ?? limited?.rateLimit,
    header: (name) => http?.request?.header(name),
    singletonServices,
    packageName: meta.packageName ?? null,
    setRetryAfter: (seconds) =>
      http?.response?.header('Retry-After', String(seconds)),
  })

  if (meta.headersSchemaName && http.request && singletonServices.schema) {
    const headerKeys = singletonServices.schema.getSchemaKeys(
      meta.headersSchemaName
    )
    const rawHeaders = extractHeadersFromRequest(http.request, headerKeys)
    await validateSchema(
      singletonServices.logger,
      singletonServices.schema,
      meta.headersSchemaName,
      rawHeaders
    )
  }

  const requiresSession = route.auth !== false
  let result: any

  singletonServices.logger.debug?.(
    `Matched route: ${route.route} | method: ${route.method.toUpperCase()} | auth: ${requiresSession.toString()}`
  )

  if (skipUserSession && requiresSession) {
    throw new Error("Can't skip trying to get user session if auth is required")
  }

  let cachedData: unknown | undefined
  const data = async () => {
    if (cachedData === undefined) {
      cachedData = await http.request!.data()
    }
    return cachedData
  }
  let channel: PikkuChannel<unknown, unknown> | undefined

  // A subscribe function decides what the stream receives, so it runs before
  // the stream opens: a refusal is then an honest 401/403 rather than a 200
  // carrying an error frame.
  const subscribe = matchedRoute.route.sse
    ? getSubscribeMeta(meta.pikkuFuncId, meta.packageName)
    : undefined
  let openStream = () => {}

  if (matchedRoute.route.sse) {
    const response = http?.response
    if (!response) {
      throw new Error('SSE requires a valid HTTP response object')
    }
    if (!response.setMode) {
      throw new Error('Response object does not support SSE mode')
    }
    openStream = () => {
      response.setMode!('stream')
      response.header('Content-Type', 'text/event-stream')
      response.header('Cache-Control', 'no-cache')
      startSseHeartbeat(response, () => channel)
    }
    if (!subscribe) openStream()
    let sseState: unknown
    const channelId = createWeakUID()
    channel = {
      channelId,
      openingData: await data(),
      send: (data: any) => {
        if (isSerializable(data)) response.arrayBuffer(JSON.stringify(data))
        else if (typeof data === 'string') response.arrayBuffer(data)
        else response.arrayBuffer(new TextDecoder().decode(data))
      },
      // An event stream carries text only.
      sendBinary: (data) => {
        response.arrayBuffer(new TextDecoder().decode(data))
      },
      close: () => {
        channel!.state = 'closed'
        response.close?.()
      },
      state: 'open',
      setState: (s) => {
        sseState = s
      },
      // knowledge: decisions/internals/channel-state-accessors-are-unsound-generics-that-every-implementation-asserts.md
      getState: () => sseState as never,
      clearState: () => {
        sseState = undefined
      },
      // SSE only flows server to client — the client has no way to answer on
      // this channel, so a remote call could never be replied to.
      remote: unsupportedChannelRemote,
    }

    // A subscribe function attaches the stream to the event hub after it has
    // run, below. Any other SSE route is fed by its own function and never
    // joins the hub.
    if (!subscribe) {
      response.onClose?.(() => {
        channel!.state = 'closed'
      })
    }
  }

  const wire: PikkuRawWire = {
    get traceId() {
      return trace.traceId
    },
    set traceId(value: string | undefined) {
      // An invalid id is ignored and the current one kept.
      if (isValidTraceId(value)) trace.traceId = value
    },
    trace,
    http,
    channel,
    ...createMiddlewareSessionWireProps(userSession),
  }

  const statusBeforeRoute = http?.response?.statusCode

  try {
    result = await runPikkuFunc(
      'http',
      `${meta.method}:${meta.route}`,
      meta.pikkuFuncId,
      {
        singletonServices,
        createWireServices,
        auth: route.auth !== false,
        data,
        inheritedMiddleware: meta.middleware,
        wireMiddleware: route.middleware,
        coerceDataFromSchema: options.coerceDataFromSchema,
        tags: route.tags,
        wire,
        sessionService: userSession,
        packageName: meta.packageName,
        ...(rpcTarget ? { spanFunctionId: params.rpcName } : {}),
      }
    )
  } catch (e: any) {
    if (matchedRoute.route.sse && !subscribe) {
      singletonServices.logger.error(e instanceof Error ? e.message : e)
      try {
        const errorResponse = getErrorResponse(e)
        const message = errorResponse?.message ?? 'Internal server error'
        for (const frame of streamErrorFrames(
          matchedRoute.route.streamProtocol,
          message
        )) {
          http?.response?.arrayBuffer(JSON.stringify(frame))
        }
      } catch {}
      await channel?.close()
      return { result }
    }
    throw e
  }
  if (subscribe) {
    await openSubscribedStream({
      distributor: getEventHubDistributor(),
      channel: channel!,
      topic: result,
      response: http!.response!,
      openStream,
      userSession,
      pikkuFuncId: meta.pikkuFuncId,
      packageName: meta.packageName,
      wireId: `${meta.method}:${meta.route}`,
      input: await data(),
    })
    // The topic is the function's answer to the framework, not to the client.
    return { result: undefined as never }
  }
  if (matchedRoute.route.sse) {
    http?.response?.flushHeaders?.()
  } else {
    const statusSetByRoute = http?.response?.statusCode !== statusBeforeRoute

    if (result instanceof Response) {
      await applyWebResponse(http!.response!, result)
    } else if (result === undefined || result === null) {
      // Nothing returned: the response keeps the status the function left on it.
    } else if (route.returnsJSON === false) {
      http?.response?.arrayBuffer(result)
    } else {
      if (!statusSetByRoute) {
        http?.response?.status(200)
      }
      http?.response?.json(result)
    }
  }

  return { result }
}

/**
 * Writes a comment frame to a quiet SSE stream until it closes, so an idle
 * timeout (Bun's is 10 s) or a proxy does not cut it. The interval is the
 * distributor's `sseHeartbeatMs`; a response without `heartbeat` gets none.
 */
const startSseHeartbeat = (
  response: PikkuHTTPResponse,
  getChannel: () => PikkuChannel<unknown, unknown> | undefined
): void => {
  const interval =
    getEventHubDistributor()?.sseHeartbeatMs ?? DEFAULT_SSE_HEARTBEAT_MS
  if (!response.heartbeat || !(interval > 0)) return
  const timer = setInterval(() => {
    if (getChannel()?.state === 'closed') {
      clearInterval(timer)
      return
    }
    try {
      response.heartbeat!()
    } catch {
      clearInterval(timer)
    }
  }, interval)
  timer.unref?.()
  response.onClose?.(() => clearInterval(timer))
}

/**
 * Joins an SSE stream to the topic its subscribe function returned and then
 * opens it. Every failure here happens before the first byte is written, so it
 * propagates as an ordinary error response.
 */
const openSubscribedStream = async ({
  distributor,
  channel,
  topic,
  response,
  openStream,
  userSession,
  pikkuFuncId,
  packageName,
  wireId,
  input,
}: {
  distributor: ReturnType<typeof getEventHubDistributor>
  channel: PikkuChannel<unknown, unknown>
  topic: unknown
  response: PikkuHTTPResponse
  openStream: () => void
  userSession: PikkuSessionService<CoreUserSession>
  pikkuFuncId: string
  packageName?: string | null
  wireId: string
  input: unknown
}): Promise<void> => {
  if (!distributor) {
    throw new Error(
      `Subscribe function '${pikkuFuncId}' needs an event hub distributor, and none was set by the runtime`
    )
  }
  const backend = distributor.deliveryFor('local')
  if (!backend) {
    throw new Error(
      `No event hub delivery backend is registered for SSE streams (transport "local")`
    )
  }
  const channelHandler = {
    getChannel: () => channel,
    send: async (data: unknown, isBinary?: boolean) => {
      if (isBinary) await channel.sendBinary(data as BinaryData)
      else await channel.send(data)
    },
    sendBinary: (data: any) => channel.sendBinary(data),
  } as unknown as PikkuChannelHandler
  const session = userSession.get()
  distributor.attach(channelHandler, backend, session)
  try {
    subscribeChannelToTopic(distributor, channelHandler, topic, {
      pikkuFuncId,
      packageName,
      wireType: 'http',
      wireId,
      input,
      session,
    })
  } catch (error) {
    distributor.detach(channel.channelId)
    throw error
  }
  const originalClose = channel.close
  channel.close = async () => {
    distributor.detach(channel.channelId)
    await originalClose()
  }
  openStream()
  response.onClose?.(() => {
    channel.state = 'closed'
    distributor.detach(channel.channelId)
  })
  response.flushHeaders?.()
}

/**
 * Runs a web `Request` through the wired HTTP routes and returns a web `Response`.
 *
 * The entry point for fetch-based runtimes (Cloudflare Workers, Bun, Deno,
 * Next.js route handlers). It uses the singleton services set by
 * `setSingletonServices` / `pikkuState`, so they must be created first. Errors
 * become JSON error responses rather than rejections, unless `bubbleErrors` is set.
 *
 * @param request - The incoming request. Its body is capped at `maxBodySize`
 *   bytes (default {@link DEFAULT_MAX_BODY_SIZE}); a larger body is answered with 413.
 * @param params - Options for this request; see {@link RunHTTPWiringOptions}.
 * @returns The response, including a 404 for an unmatched route and a 204 for an unmatched `OPTIONS`.
 *
 * @example snippet: dispatchShopRequest
 */
export const fetch = async <In, Out>(
  request: Request,
  params: RunHTTPWiringOptions = {}
): Promise<Response> => {
  const pikkuResponse = new PikkuFetchHTTPResponse()
  await fetchData<In, Out>(request, pikkuResponse, params)
  return pikkuResponse.toResponse()
}

/** Like {@link fetch}, but returns the {@link PikkuFetchHTTPResponse} so a host can read or adjust it before converting it to a web `Response`. */
export const pikkuFetch = async <In, Out>(
  request: Request | PikkuHTTPRequest,
  params: RunHTTPWiringOptions = {}
): Promise<PikkuFetchHTTPResponse> => {
  const pikkuResponse = new PikkuFetchHTTPResponse()
  await fetchData<In, Out>(request, pikkuResponse, params)
  return pikkuResponse
}

/**
 * Matches a request to a wired route, runs it, and writes the result into `response`.
 *
 * The lower-level form of {@link fetch} for adapters that bring their own
 * request and response objects (Express, Fastify, uWS). A web `Request` is
 * wrapped with the `maxBodySize` limit. The trace comes from a valid `traceId`,
 * then `traceparent` when `trustInboundTraceparent` is set, and is otherwise new.
 * Its id is returned to the client as `errorId` on failures.
 *
 * Errors are written to `response`: a 4xx keeps its message and payload, while a
 * 5xx or an unknown error hides its message unless `exposeErrors` is set outside
 * production. `exposeErrors` defaults to on outside production and is always off
 * in production.
 *
 * @param request - A web `Request` or an adapter's {@link PikkuHTTPRequest}.
 * @param response - Where the status, headers and body are written.
 * @param options - See {@link RunHTTPWiringOptions}.
 * @returns The function's return value, or `undefined` when the request failed or matched nothing.
 * @throws The original error when `bubbleErrors` is set, after the error response has been written.
 * @throws {Error} When `skipUserSession` is set on a route that requires auth.
 */
export const fetchData = async <In, Out>(
  request: Request | PikkuHTTPRequest,
  response: PikkuHTTPResponse,
  {
    skipUserSession = false,
    respondWith404 = true,
    logWarningsForStatusCodes = [],
    coerceDataFromSchema = true,
    bubbleErrors = false,
    exposeErrors = !isProduction(),
    traceId,
    trustInboundTraceparent,
    maxBodySize,
  }: RunHTTPWiringOptions = {}
): Promise<Out | void> => {
  const singletonServices = getSingletonServices()
  const createWireServices = getCreateWireServices()
  let result: Out

  const pikkuRequest =
    request instanceof Request
      ? new PikkuFetchHTTPRequest(request, { maxBodySize })
      : request

  const trace = resolveHTTPTrace(
    () => pikkuRequest.header('traceparent'),
    singletonServices.logger,
    { traceId, trustInboundTraceparent }
  )
  // Read at the point of logging: mesh auth can continue the caller's trace.
  const scopedLogger = () =>
    singletonServices.logger.scope?.(trace.traceId) ?? singletonServices.logger
  const http = createHTTPWire(pikkuRequest, response)
  const apiType = http!.request!.method()
  const apiRoute = http!.request!.path()

  try {
    const matchedRoute = getMatchingRoute(apiType, apiRoute)
    if (!matchedRoute) {
      if (apiType.toLowerCase() === 'options') {
        const httpGroups = pikkuState(null, 'middleware', 'httpGroup')
        const globalMiddleware = httpGroups['*']
        const wire = { http: http! } as unknown as PikkuWire
        if (globalMiddleware) {
          await runMiddleware(
            singletonServices,
            wire,
            globalMiddleware as CorePikkuMiddleware[]
          )
        }
        // 204 carries no body, and `json` has no no-content overload.
        response.status(204).json(undefined as never)
        return
      }
      scopedLogger().info({
        message: 'Route not found',
        apiRoute,
        apiType,
      })
      throw new NotFoundError()
    }

    ;({ result } = await executeRoute(
      {
        singletonServices,
        createWireServices,
        skipUserSession,
        trace,
      },
      matchedRoute,
      http!,
      { coerceDataFromSchema }
    ))

    return result
  } catch (e: any) {
    handleHTTPError(
      e,
      http,
      trace.traceId,
      scopedLogger(),
      logWarningsForStatusCodes,
      respondWith404,
      bubbleErrors,
      exposeErrors
    )
  }
}
