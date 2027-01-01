import type { PikkuRawWire } from '../../types/core.types.js'
import type { PikkuHTTP } from '../http/http.types.js'
import type {
  CoreMCPResource,
  CoreMCPPrompt,
  JsonRpcRequest,
  JsonRpcResponse,
  JsonRpcErrorResponse,
  PikkuMCP,
} from './mcp.types.js'
import type {
  CorePikkuFunctionConfig,
  CorePikkuFunctionSessionless,
} from '../../function/functions.types.js'
import { getErrorResponse } from '../../errors/error-handler.js'
import { isProduction } from '../../env.js'
import {
  pikkuState,
  getSingletonServices,
  getCreateWireServices,
} from '../../pikku-state.js'
import {
  addFunction,
  findFunctionConfig,
  runPikkuFunc,
} from '../../function/function-runner.js'
import { enforceRateLimit } from '../../rate-limit/rate-limit-runner.js'
import { addonInstanceForNamespace } from '../addon/addon-runner.js'
import { resolveNamespace } from '../rpc/rpc-runner.js'
import { BadRequestError, NotFoundError } from '../../errors/errors.js'
import {
  PikkuSessionService,
  createMiddlewareSessionWireProps,
} from '../../services/user-session-service.js'
import { traceWire, tracedLogger } from '../../trace.js'

/**
 * A JSON-RPC error raised by `runMCPTool`, `runMCPResource` and `runMCPPrompt`; `error` is the
 * response body to send back to the MCP client.
 */
export class MCPError extends Error {
  constructor(
    /** The JSON-RPC error body to send back to the MCP client. */
    public readonly error: JsonRpcErrorResponse
  ) {
    super(error?.message || 'MCP Error')
    this.name = 'MCPError'
    this.stack = new Error().stack
  }
}

export type RunMCPEndpointParams<Tools extends string = any> = {
  mcp?: PikkuMCP<Tools>
  /**
   * The HTTP request the MCP call arrived on, when it arrived over HTTP.
   *
   * Auth middleware reads the session off `wire.http.request` — every
   * implementation opens with `if (!http?.request) return` — so without this an
   * MCP call reaches the function unauthenticated no matter what middleware the
   * app has registered, and a tool fronting a session-requiring function can
   * only ever answer 'Authentication required'.
   *
   * Left undefined for transports that have no request to offer, such as stdio.
   * Those remain anonymous, which is a property of the transport rather than a
   * default chosen here.
   */
  http?: PikkuHTTP
  /** Defaults to enabled outside production. */
  exposeErrors?: boolean
}

/**
 * Registers the function behind an MCP resource, addressed by `uri` (which may contain `{param}` placeholders).
 *
 * Skipped with a warning when the inspector recorded no metadata for the URI, which usually
 * means the wiring shares a file the inspector could not resolve.
 *
 * @param mcpResource - The resource's URI, description and function.
 * @throws Error when a resource with the same URI is already wired.
 * @example snippet: mcpResource
 */
export const wireMCPResource = <
  PikkuFunctionConfig extends CorePikkuFunctionConfig<
    CorePikkuFunctionSessionless<any, any>
  > = CorePikkuFunctionConfig<CorePikkuFunctionSessionless<any, any>>,
>(
  mcpResource: CoreMCPResource<PikkuFunctionConfig>
) => {
  const resourcesMeta = pikkuState(null, 'mcp', 'resourcesMeta')
  const mcpResourceMeta = resourcesMeta[mcpResource.uri]
  if (!mcpResourceMeta) {
    console.warn(
      `[pikku] Skipping MCP resource '${mcpResource.uri}' — metadata not found. Consider moving this wiring to its own file.`
    )
    return
  }
  addFunction(mcpResourceMeta.pikkuFuncId, mcpResource.func)
  const resources = pikkuState(null, 'mcp', 'resources')
  if (resources.has(mcpResource.uri)) {
    throw new Error(`MCP resource already exists: ${mcpResource.uri}`)
  }
  resources.set(mcpResource.uri, mcpResource)
}

/**
 * Registers the function behind an MCP prompt, addressed by `name`.
 *
 * Skipped with a warning when the inspector recorded no metadata for the prompt.
 *
 * @param mcpPrompt - The prompt's name, description and function.
 * @throws Error when a prompt with the same name is already wired.
 * @example snippet: mcpPrompt
 */
export const wireMCPPrompt = <
  PikkuFunctionConfig extends CorePikkuFunctionConfig<
    CorePikkuFunctionSessionless<any, any>
  > = CorePikkuFunctionConfig<CorePikkuFunctionSessionless<any, any>>,
>(
  mcpPrompt: CoreMCPPrompt<PikkuFunctionConfig>
) => {
  const promptsMeta = pikkuState(null, 'mcp', 'promptsMeta')
  const mcpPromptMeta = promptsMeta[mcpPrompt.name]
  if (!mcpPromptMeta) {
    console.warn(
      `[pikku] Skipping MCP prompt '${mcpPrompt.name}' — metadata not found. Consider moving this wiring to its own file.`
    )
    return
  }
  addFunction(mcpPromptMeta.pikkuFuncId, mcpPrompt.func)
  const prompts = pikkuState(null, 'mcp', 'prompts')
  if (prompts.has(mcpPrompt.name)) {
    throw new Error(`MCP prompt already exists: ${mcpPrompt.name}`)
  }
  prompts.set(mcpPrompt.name, mcpPrompt)
}

/**
 * Runs a `resources/read` request through the function runner, matching `uri` exactly first and
 * then against each templated resource URI, whose captured parameters are merged into the input.
 *
 * The resource's own middleware and permissions apply (keyed by the template, not the concrete
 * URI). Auth middleware only sees a session when `params.http` carries the originating request.
 *
 * @param request - The JSON-RPC request; `params` becomes the function input.
 * @param params - The MCP wire, HTTP request (if any) and error-exposure flag.
 * @param uri - The concrete URI the client asked for.
 * @returns The JSON-RPC response holding the function's result.
 * @throws MCPError with the error's registered `mcpCode`, or `-32603` (internal error) otherwise.
 * Stack details are attached only when `exposeErrors` is set and not in production.
 */
export async function runMCPResource(
  request: JsonRpcRequest,
  params: RunMCPEndpointParams,
  uri: string
) {
  let endpoint: CoreMCPResource | undefined
  let pikkuFuncId: string | undefined
  let extractedParams: Record<string, string> = {}

  const metas = pikkuState(null, 'mcp', 'resourcesMeta')
  const endpoints = pikkuState(null, 'mcp', 'resources')

  // The key the resource's meta (and its middleware) is stored under. For a
  // templated resource this is the template, not the concrete request URI — so
  // it must be carried forward, or the meta lookup downstream misses and the
  // resource's declared middleware (including auth) is silently skipped.
  let metaKey = uri

  if (endpoints.has(uri)) {
    endpoint = endpoints.get(uri)
    pikkuFuncId = metas[uri]?.pikkuFuncId
  } else {
    for (const [uriTemplate, value] of endpoints.entries()) {
      const paramNames = Array.from(
        uriTemplate.matchAll(/\{([^}]+)\}/g),
        (m) => m[1]
      )

      const regexPattern = uriTemplate.replace(/\{[^}]+\}/g, '([^/]+)')
      const regex = new RegExp(`^${regexPattern}$`)
      const match = uri.match(regex)

      if (match) {
        endpoint = value
        metaKey = uriTemplate
        pikkuFuncId = metas[uriTemplate]?.pikkuFuncId

        for (let i = 0; i < paramNames.length; i++) {
          extractedParams[paramNames[i]!] = match[i + 1]! // match[0] is the full match
        }
        break
      }
    }
  }

  return await runMCPPikkuFunc(
    {
      ...request,
      params: { ...request.params, ...extractedParams },
    },
    'resource',
    uri,
    endpoint,
    pikkuFuncId,
    { ...params, mcp: { ...params.mcp, uri } } as RunMCPEndpointParams<
      keyof CoreMCPResource
    >,
    metaKey
  )
}

/**
 * Runs a `tools/call` request for the tool registered as `name` through the function runner.
 *
 * A result is wrapped as a single JSON text part unless the function declares `MCPToolResponse`
 * as its output. Errors and auth behave as in `runMCPResource`.
 *
 * @param request - The JSON-RPC request; `params` becomes the function input.
 * @param params - The MCP wire, HTTP request (if any) and error-exposure flag.
 * @param name - The registered tool name (resolve a wire name with `mcpResolveWireName` first).
 * @returns The JSON-RPC response holding the tool result.
 * @throws MCPError as `runMCPResource` does; an unknown tool is a not-found error.
 *
 * @example snippet: mcpToolInProcess
 */
export async function runMCPTool(
  request: JsonRpcRequest,
  params: RunMCPEndpointParams,
  name: string
) {
  const meta = pikkuState(null, 'mcp', 'toolsMeta')[name]
  return await runMCPPikkuFunc(
    request,
    'tool',
    name,
    undefined,
    meta?.pikkuFuncId,
    params
  )
}

/**
 * Runs a `prompts/get` request for the prompt registered as `name` through the function runner.
 * Errors and auth behave as in `runMCPResource`.
 *
 * @param request - The JSON-RPC request; `params` becomes the prompt arguments.
 * @param params - The MCP wire, HTTP request (if any) and error-exposure flag.
 * @param name - The prompt name.
 * @returns The JSON-RPC response holding the prompt messages.
 * @throws MCPError as `runMCPResource` does; an unknown prompt is a not-found error.
 */
export async function runMCPPrompt(
  request: JsonRpcRequest,
  params: RunMCPEndpointParams,
  name: string
) {
  const endpoint = pikkuState(null, 'mcp', 'prompts').get(name)
  const meta = pikkuState(null, 'mcp', 'promptsMeta')[name]
  return await runMCPPikkuFunc(
    request,
    'prompt',
    name,
    endpoint,
    meta?.pikkuFuncId,
    params
  )
}

async function runMCPPikkuFunc(
  request: JsonRpcRequest,
  type: 'resource' | 'tool' | 'prompt',
  name: string,
  mcp: CoreMCPResource | CoreMCPPrompt | undefined,
  pikkuFuncId: string | undefined,
  { mcp: mcpWire, http, exposeErrors = !isProduction() }: RunMCPEndpointParams,
  // The key the endpoint's meta is stored under. Differs from `name` only for a
  // templated resource, where `name` is the concrete URI and the meta lives
  // under the template. Defaults to `name` for tools and prompts.
  metaKey: string = name
): Promise<JsonRpcResponse> {
  const singletonServices = getSingletonServices()
  const createWireServices = getCreateWireServices()
  // Here rather than left to the function runner: a call refused before it
  // gets there still has to be found in the logs.
  const trace = traceWire()
  const logger = tracedLogger(singletonServices.logger, trace.traceId)

  try {
    if (request.jsonrpc !== '2.0') {
      throw new BadRequestError(
        'Invalid JSON-RPC version, only supoorted version is 2.0'
      )
    }

    if (mcp === undefined && type !== 'tool') {
      throw new NotFoundError(
        `MCP '${type}' registration not found for '${name}'`
      )
    }

    if (!pikkuFuncId) {
      throw new NotFoundError(
        `MCP '${type}' PikkuFunction Mapping not found for '${name}'`
      )
    }

    singletonServices.logger.debug(`Running MCP ${type}: ${name}`)

    const mcpSessionService = new PikkuSessionService(
      singletonServices.sessionStore
    )
    const wire: PikkuRawWire = {
      ...trace,
      mcp: mcpWire,
      // Only when the transport supplied one. Setting `http: undefined`
      // explicitly would be the same to a reader and different to a spread.
      ...(http ? { http } : {}),
      ...createMiddlewareSessionWireProps(mcpSessionService),
    }

    let meta: any
    if (type === 'resource') {
      meta = pikkuState(null, 'mcp', 'resourcesMeta')[metaKey]
    } else if (type === 'tool') {
      meta = pikkuState(null, 'mcp', 'toolsMeta')[metaKey]
    } else if (type === 'prompt') {
      meta = pikkuState(null, 'mcp', 'promptsMeta')[metaKey]
    }

    let resolvedFuncName = pikkuFuncId
    let resolvedPackageName: string | null = meta?.packageName ?? null
    if (pikkuFuncId.includes(':')) {
      const resolved = resolveNamespace(pikkuFuncId)
      if (resolved) {
        resolvedFuncName = resolved.function
        resolvedPackageName = resolved.package
      }
    }

    await enforceRateLimit({
      wire: 'mcp',
      // The template for a resource, not the concrete URI, so every URI one
      // template matches shares a bucket.
      scope: `${type}:${metaKey}`,
      override: findFunctionConfig(pikkuFuncId, meta?.packageName ?? null)
        ?.rateLimit,
      header: (header) => http?.request?.header(header),
      singletonServices,
      packageName: resolvedPackageName,
      setRetryAfter: (seconds) =>
        http?.response?.header('Retry-After', String(seconds)),
    })

    let result = await runPikkuFunc(
      'mcp',
      `${type}:${name}`,
      resolvedFuncName,
      {
        singletonServices,
        createWireServices,
        data: () => request.params,
        inheritedMiddleware: meta?.middleware,
        wireMiddleware: mcp?.middleware,
        tags: mcp?.tags,
        wire,
        sessionService: mcpSessionService,
        packageName: resolvedPackageName,
        // The package alone may be wired more than once.
        addonInstance: addonInstanceForNamespace(
          pikkuFuncId.split(':')[0],
          resolvedPackageName ?? ''
        ),
      }
    )

    if (type === 'tool' && meta?.outputSchema !== 'MCPToolResponse') {
      result = [{ type: 'text', text: JSON.stringify(result) }]
    }

    return {
      id: request.id,
      result,
    }
  } catch (e: any) {
    logger.error(`Error running MCP ${type} '${name}':`, e.constructor)
    const errorResponse = getErrorResponse(e)
    if (errorResponse?.mcpCode) {
      throw new MCPError({
        id: request.id,
        code: errorResponse.mcpCode,
        message: errorResponse.message,
        data: { errorId: trace.traceId },
      })
    } else {
      if (errorResponse) {
        logger.warn(`Got error without a mapping: ${errorResponse.message}`)
      }
      throw new MCPError({
        id: request.id,
        code: -32603,
        message: 'Internal error',
        // knowledge: decisions/security/mcp-internal-error-details-are-double-gated-on-production.md
        data: {
          errorId: trace.traceId,
          ...(exposeErrors && !isProduction() && e instanceof Error
            ? { message: e.message, stack: e.stack }
            : {}),
        },
      })
    }
  }
}

/** The inspector-generated metadata for every MCP resource, keyed by URI (template). */
export const getMCPResourcesMeta = () => {
  return pikkuState(null, 'mcp', 'resourcesMeta')
}

/**
 * The inspector-generated metadata for every MCP tool, keyed by name.
 *
 * @example snippet: mcpToolInProcess
 */
export const getMCPToolsMeta = () => {
  return pikkuState(null, 'mcp', 'toolsMeta')
}

/** The inspector-generated metadata for every MCP prompt, keyed by name. */
export const getMCPPromptsMeta = () => {
  return pikkuState(null, 'mcp', 'promptsMeta')
}

/**
 * Whether a call to this MCP target would need a session to run.
 *
 * Read from the same declarations the runner enforces: a `pikkuFunc` always
 * needs one, and a `pikkuSessionlessFunc` needs one only where it says
 * `auth: true`. A transport asks this to answer an unauthenticated call with a
 * `401` challenge instead of dispatching it — the status and the
 * `WWW-Authenticate` header have to be chosen before the response starts, which
 * is earlier than the refusal itself can be known.
 *
 * Unknown targets are treated as open: a name nobody registered is a
 * `Method not found`, and answering it with a challenge would invite a client
 * to authenticate its way towards a tool that does not exist.
 */
export const mcpTargetRequiresSession = (
  type: 'tool' | 'resource' | 'prompt',
  name: string
): boolean => {
  // The transport passes the name exactly as the client sent it, which is the
  // wire spelling — see `mcpWireName`.
  name = mcpResolveWireName(type, name)
  const meta =
    type === 'tool'
      ? pikkuState(null, 'mcp', 'toolsMeta')[name]
      : type === 'resource'
        ? pikkuState(null, 'mcp', 'resourcesMeta')[name]
        : pikkuState(null, 'mcp', 'promptsMeta')[name]
  if (!meta) {
    return false
  }

  let funcName = meta.pikkuFuncId
  let packageName: string | null = null
  if (funcName.includes(':')) {
    const resolved = resolveNamespace(funcName)
    if (resolved) {
      funcName = resolved.function
      packageName = resolved.package
    }
  }

  const funcMeta = pikkuState(packageName, 'function', 'meta')[funcName]
  if (!funcMeta) {
    return false
  }
  return !funcMeta.sessionless || funcMeta.auth === true
}

/**
 * Whether every registered MCP target needs a session. An empty registry is
 * not "all gated" — there is nothing to gate.
 *
 * See `the-mcp-handshake-is-challenged-only-when-every-target-is-gated.md`.
 */
export const mcpEveryTargetRequiresSession = (): boolean => {
  const targets: Array<['tool' | 'resource' | 'prompt', string[]]> = [
    ['tool', Object.keys(pikkuState(null, 'mcp', 'toolsMeta'))],
    ['resource', Object.keys(pikkuState(null, 'mcp', 'resourcesMeta'))],
    ['prompt', Object.keys(pikkuState(null, 'mcp', 'promptsMeta'))],
  ]
  let seen = 0
  for (const [type, names] of targets) {
    for (const name of names) {
      seen++
      if (!mcpTargetRequiresSession(type, name)) {
        return false
      }
    }
  }
  return seen > 0
}

/** The three kinds of MCP target a server exposes. */
export type McpTargetType = 'tool' | 'resource' | 'prompt'

const mcpMetaFor = (type: McpTargetType) =>
  type === 'tool'
    ? pikkuState(null, 'mcp', 'toolsMeta')
    : type === 'resource'
      ? pikkuState(null, 'mcp', 'resourcesMeta')
      : pikkuState(null, 'mcp', 'promptsMeta')

const WIRE_LEGAL = /^[A-Za-z0-9_-]+$/

/**
 * Registered name -> wire name for every target of one type, given all of that
 * type's registered names. Codegen records the result in the MCP metadata; the
 * runtime only calls this for metadata generated before it did.
 *
 * See `mcp-wire-names-are-assigned-over-the-whole-registry.md`.
 */
export const assignMcpWireNames = (
  registeredNames: Iterable<string>
): Map<string, string> => {
  const names = [...registeredNames].sort()
  const assigned = new Map<string, string>()
  const taken = new Set<string>()

  for (const name of names) {
    if (WIRE_LEGAL.test(name)) {
      assigned.set(name, name)
      taken.add(name)
    }
  }

  for (const name of names) {
    if (assigned.has(name)) {
      continue
    }
    const base = name.replace(/[^A-Za-z0-9_-]/g, '_')
    let candidate = base
    let n = 2
    while (taken.has(candidate)) {
      candidate = `${base}_${n++}`
    }
    assigned.set(name, candidate)
    taken.add(candidate)
  }

  return assigned
}

/** How a registered target's name is spelled on the wire. */
export const mcpWireName = (type: McpTargetType, name: string): string => {
  const meta = mcpMetaFor(type)
  if (!Object.hasOwn(meta, name)) {
    return name
  }
  return (
    meta[name]!.wireName ??
    assignMcpWireNames(Object.keys(meta)).get(name) ??
    name
  )
}

/**
 * The registered name a client's wire name refers to.
 *
 * A registered name answers for itself: a legal one claims its own spelling,
 * and an illegal one is never assigned to anything, so only a renamed target
 * needs the reverse lookup.
 */
export const mcpResolveWireName = (
  type: McpTargetType,
  wireName: string
): string => {
  const meta = mcpMetaFor(type)
  if (Object.hasOwn(meta, wireName)) {
    return wireName
  }
  const emitted = pikkuState(null, 'mcp', 'wireNames')?.[type]
  if (emitted) {
    return Object.hasOwn(emitted, wireName) ? emitted[wireName]! : wireName
  }
  for (const [name, wire] of assignMcpWireNames(Object.keys(meta))) {
    if (wire === wireName) {
      return name
    }
  }
  return wireName
}
