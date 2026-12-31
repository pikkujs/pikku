import { createUserCredentialWireProps } from './credential-wire-props.js'
import { traceCacheService } from './trace-cache-service.js'
import { beginChanges } from './abort-scope.js'
import {
  forwardStepName,
  isCompensationStepName,
} from '../compensation-name.js'
import {
  runMiddleware,
  combineMiddleware,
  servicesForAddonMiddleware,
} from '../middleware-runner.js'
import {
  combineChannelMiddleware,
  wrapChannelWithMiddleware,
} from '../channel-middleware-runner.js'
import {
  hasGlobalPermissions,
  runPermissions,
  type PermissionWire,
} from '../permissions.js'
import {
  protectInvocationSecrets,
  secretlessView,
} from '../services/secretless.js'
import {
  traceQueueService,
  traceSchedulerService,
  traceWebhookService,
} from './trace-queue-service.js'
import { createTrace } from '../trace.js'
import { getCreateWireServices, pikkuState } from '../pikku-state.js'
import { getSchema, validateSchema } from '../schema/index.js'
import { inputPlan } from '../schema/input-plan.js'
import { functionDispatch } from './function-dispatch.js'
import { parseInput } from '../schema/parse-input.js'
import type {
  CoreUserSession,
  PikkuWiringTypes,
  PikkuWire,
  PikkuRawWire,
  CoreSingletonServices,
  CreateWireServices,
} from '../types/core.types.js'
import type {
  CorePikkuMiddleware,
  MiddlewareMetadata,
} from '../middleware/middleware.types.js'
import type { CorePikkuChannelMiddleware } from '../wirings/channel/channel.types.js'
import type { CorePikkuFunctionConfig } from './functions.types.js'
import { parseVersionedId } from '../version.js'
import type { SessionService } from '../services/user-session-service.js'
import {
  PikkuSessionService,
  attachFunctionSession,
} from '../services/user-session-service.js'
import {
  BadRequestError,
  MissingSessionError,
  NotImplementedError,
  ReadonlySessionError,
} from '../errors/errors.js'
import { verifyScopes, withLiveScopes } from '../scopes.js'
import { assertFeatureAvailable } from '../wirings/flag/assert-feature-available.js'
import {
  PikkuCredentialWireService,
  createWireServicesCredentialWireProps,
} from '../services/credential-wire-service.js'
import {
  buildCredentialResolutions,
  credentialOverrideAliases,
} from '../wirings/credential/credential-overrides.js'
import { defaultPikkuUserIdResolver } from '../services/pikku-user-id.js'
import {
  createInvocationAudit,
  resolveAuditConfig,
  type AuditLog,
} from '../services/audit-service.js'
import { createInvocationAnalytics } from '../analytics/analytics.js'
import { fanOutAnalytics } from '../analytics/fan-out-analytics.js'
import { LoggerAnalyticsService } from '../analytics/logger-analytics-service.js'
import type { AnalyticsLog } from '../analytics/analytics.types.js'
import { rpcService } from '../wirings/rpc/rpc-runner.js'
import {
  findAddonNamespaceForPackage,
  getOrCreatePackageSingletonServices,
  withoutRelayAccess,
} from '../wirings/addon/addon-runner.js'
import {
  resolveAddonAuth,
  resolveAddonFunctionTarget,
  resolveAddonScopes,
  resolveAddonTagMiddleware,
} from '../wirings/addon/wire-addon.js'
import type { AddonInstance } from '../wirings/addon/addon-runner.js'
import { closeWireServices } from '../utils.js'
import {
  assertFunctionTelemetry,
  decideFunctionTrace,
} from './function-telemetry.js'
import {
  endFunctionSpan,
  openFunctionSpan,
  recordFunctionSpanIdentity,
  runInFunctionSpan,
} from './function-span.js'

async function resolveSession(
  wire: PikkuRawWire,
  singletonServices: CoreSingletonServices,
  sessionService?: SessionService<CoreUserSession>
): Promise<void> {
  // A session middleware established lives on the session service, not on the
  // transport's snapshot of the wire. Read it from there, so it is what the
  // function sees and what its user id is resolved from.
  // knowledge: decisions/security/set-session-persists-and-set-initial-session-does-not.md
  if (!wire.session && sessionService?.get()) {
    wire.session = sessionService.get()
  }
  const pikkuUserId = defaultPikkuUserIdResolver(wire)
  if (pikkuUserId) {
    wire.pikkuUserId = pikkuUserId
    if (sessionService instanceof PikkuSessionService) {
      sessionService.setPikkuUserId(pikkuUserId)
    }
  }

  const { sessionStore } = singletonServices
  if (!sessionStore || !pikkuUserId) return

  if (!wire.session) {
    const stored = await sessionStore.get(pikkuUserId)
    if (stored) {
      wire.session = stored
      sessionService?.setInitial(stored)
    }
  } else {
    // Session already present on wire (e.g. propagated from parent workflow).
    // Seed the sessionService so freezeInitial() returns it instead of undefined.
    sessionService?.setInitial(wire.session as CoreUserSession)
  }
}

/**
 * Registers a function's config under its id so wirings can run it by name.
 * Generated code calls this for every function codegen found; an app rarely
 * needs to. Registering the same id again replaces the earlier config.
 *
 * @param funcName - The function id, as it appears in the generated metadata.
 * @param funcConfig - The object a `pikkuFunc` / `pikkuSessionlessFunc` returned.
 * @param packageName - The addon package it belongs to; `null` for the app.
 */
export const addFunction = (
  funcName: string,
  funcConfig: CorePikkuFunctionConfig<any, any, any, any, any>,
  packageName: string | null = null
) => {
  if (funcConfig.disabled) {
    throw new Error(
      `Function '${funcName}' is disabled` +
        (typeof funcConfig.disabled === 'string'
          ? ` (${funcConfig.disabled})`
          : '') +
        ' and cannot be registered.'
    )
  }
  assertFunctionTelemetry(funcName, funcConfig.telemetry)
  pikkuState(packageName, 'function', 'functions').set(funcName, funcConfig)
}

/**
 * A registered function's config, found the way `runPikkuFunc` finds it: under
 * its own id, or through the addon namespace a `ref('ns:fn')` names.
 */
export const findFunctionConfig = (
  funcId: string,
  packageName: string | null
): CorePikkuFunctionConfig<any, any, any, any, any> | undefined => {
  const own = pikkuState(packageName, 'function', 'functions').get(funcId)
  if (own) return own
  const target = resolveAddonFunctionTarget(funcId, packageName)
  return target
    ? pikkuState(target.packageName, 'function', 'functions').get(
        target.localName
      )
    : undefined
}

export const getFunctionNames = (
  packageName: string | null = null
): string[] => {
  const functionsMeta = pikkuState(packageName, 'function', 'meta')
  return Object.keys(functionsMeta)
}

/**
 * Every function id with generated metadata: the app's own, then each addon's
 * prefixed with the namespace it was wired under (`ns:name`).
 */
export const getAllFunctionNames = (): string[] => {
  const functions: string[] = []

  const mainFunctionsMeta = pikkuState(null, 'function', 'meta')
  functions.push(...Object.keys(mainFunctionsMeta))

  const addons = pikkuState(null, 'addons', 'packages')
  for (const [namespace, config] of addons) {
    const packageFunctionsMeta = pikkuState(config.package, 'function', 'meta')
    for (const funcName of Object.keys(packageFunctionsMeta)) {
      functions.push(`${namespace}:${funcName}`)
    }
  }

  return functions
}

/**
 * Services an app may leave out, and the two this runner makes itself. One of
 * them missing says nothing about an addon's own `createWireServices`.
 */
const MAY_BE_MISSING: Record<string, true> = {
  analytics: true,
  auditLog: true,
  schema: true,
  jwt: true,
  config: true,
  logger: true,
  variables: true,
  secrets: true,
  tracer: true,
  workflowService: true,
  queueService: true,
  eventHub: true,
  clusterRelay: true,
  schedulerService: true,
  deploymentService: true,
  agentStorage: true,
  content: true,
  agentRunner: true,
  agentModelResolver: true,
  aiEmbedding: true,
  agentRunState: true,
  attentionResults: true,
  agentRunService: true,
  workflowRunService: true,
  credentialService: true,
  messaging: true,
  webhookService: true,
  incomingWebhookService: true,
  triggerSourceStore: true,
  leaseService: true,
  rateLimitService: true,
  graph: true,
  timeSeries: true,
  atomicStore: true,
  aiGatewayService: true,
  aiGatewayUsageService: true,
  cache: true,
  metaService: true,
  virtualUserRunStore: true,
  virtualUserScheduleStore: true,
  coverageService: true,
  messagingHost: true,
  incidentHost: true,
  audit: true,
  analyticsSinks: true,
  otlpLive: true,
  metrics: true,
  analyticsIdentity: true,
  sessionStore: true,
  channelStore: true,
  scopeService: true,
  featureFlags: true,
  auth: true,
} satisfies Record<keyof CoreSingletonServices, true> & {
  analytics: true
  auditLog: true
}

type FunctionBody = (services: any, data: any, wire: any) => Promise<any>

const bodyOverrides = new WeakMap<object, FunctionBody>()

/**
 * Runs a registered function through the full pipeline (session,
 * permissions, middleware, schema), but with `body` in place of the
 * function's own body. A DSL workflow runs its compiled graph this way, so
 * everything around the body stays exactly what `runPikkuFunc` does.
 */
export const runPikkuFuncWithBody = async <In = any, Out = any>(
  body: FunctionBody,
  ...args: Parameters<typeof runPikkuFunc<In, Out>>
): Promise<Out> => {
  const wire = args[3].wire
  bodyOverrides.set(wire, body)
  try {
    return await runPikkuFunc<In, Out>(...args)
  } finally {
    bodyOverrides.delete(wire)
  }
}

/**
 * Runs one registered function the way every wiring does. Each transport's
 * runner (HTTP, channel, queue, scheduler, RPC, MCP, CLI, workflow, agent)
 * ends up here; an app calls it directly only when it is building its own
 * transport.
 *
 * In order, it: resolves the function (falling back from `name@vN` to the
 * unversioned name, and into an addon for `ns:name`), runs the combined
 * middleware, resolves the session, enforces auth, `readonly`, scopes and the
 * feature flag, reads `data()`, applies schema defaults and validation, runs
 * global and function permissions, builds and finally closes the wire
 * services, and calls the function. The function and its permissions receive
 * services whose `secrets` throws on access — they read secrets through the
 * declared typed wrappers instead.
 *
 * @param wireType - The transport, recorded on `wire.wireType` if unset.
 * @param wireId - The wiring's id (route, queue name, …), recorded on
 * `wire.wireId` if unset. Middleware registered against it is applied.
 * @param funcName - The registered function id.
 * @returns Whatever the function returns.
 * @throws {MissingSessionError} A session is required and none resolved.
 * @throws {ReadonlySessionError} A readonly session called a mutating function.
 * @throws {MissingScopeError} The session lacks a required scope.
 * @throws {FeatureUnavailableError} The function's feature flag is off.
 * @throws {ForbiddenError} A permission refused the call.
 * @throws {Error} The function or its metadata is not registered. Errors thrown
 * by validation, middleware and the function itself propagate unchanged.
 */
export const runPikkuFunc = async <In = any, Out = any>(
  wireType: PikkuWiringTypes,
  wireId: string,
  funcName: string,
  {
    singletonServices,
    createWireServices,
    wireServices: providedWireServices,
    data,
    auth: wiringAuth,
    inheritedMiddleware,
    wireMiddleware,
    inheritedChannelMiddleware,
    wireChannelMiddleware,
    coerceDataFromSchema,
    wire,
    sessionService,
    credentialWireService,
    packageName = null,
    addonInstance,
    spanFunctionId,
  }: {
    singletonServices: CoreSingletonServices
    createWireServices?: CreateWireServices
    /**
     * Wire services the caller already built and still owns, such as a
     * channel's per-connection set. Used as-is and never closed here.
     */
    wireServices?: Record<string, unknown>
    data: () => Promise<In> | In
    auth?: boolean
    inheritedMiddleware?: MiddlewareMetadata[]
    wireMiddleware?: CorePikkuMiddleware[]
    inheritedChannelMiddleware?: MiddlewareMetadata[]
    wireChannelMiddleware?: CorePikkuChannelMiddleware[]
    coerceDataFromSchema?: boolean
    tags?: string[]
    wire: PikkuRawWire
    sessionService?: SessionService<CoreUserSession>
    credentialWireService?: PikkuCredentialWireService
    packageName?: string | null
    addonInstance?: AddonInstance
    /**
     * The function the span is recorded for, when the function that runs is
     * only a gateway to it. The public RPC route runs `rpcCaller`, and every
     * call through it would otherwise be one function to anything that reads
     * spans; the route names the function it dispatches to.
     */
    spanFunctionId?: string
  }
): Promise<Out> => {
  wire.wireType ??= wireType
  wire.wireId ??= wireId

  // A workflow is registered as a function so its auth, scopes, permissions and
  // middleware are judged when a run starts, but it has no body to call: its
  // graph runs only through `runPikkuFuncWithBody`. By name, over RPC, HTTP, a
  // queue or anything else, it is started, never invoked.
  if (
    !bodyOverrides.has(wire) &&
    pikkuState(packageName, 'workflows', 'meta')?.[funcName]
  ) {
    throw new BadRequestError(
      `'${funcName}' is a workflow: start it with rpc.startWorkflow, it cannot be called as a function.`
    )
  }

  const funcMap = pikkuState(packageName, 'function', 'functions')
  let funcConfig = funcMap.get(funcName)
  const allMeta = pikkuState(packageName, 'function', 'meta')
  let funcMeta = allMeta[funcName]
  // A compensation gets the input its forward step already accepted.
  let compensating = false

  if ((!funcConfig || !funcMeta) && isCompensationStepName(funcName)) {
    const forwardName = forwardStepName(funcName)
    const forward = funcMap.get(forwardName)
    const forwardMeta = allMeta[forwardName]
    if (forward?.compensate && forwardMeta) {
      const { compensate, ...rest } = forward
      funcConfig = { ...rest, func: compensate } as typeof forward
      compensating = true
      funcMeta = {
        ...forwardMeta,
        pikkuFuncId: funcName,
        outputs: null,
        expose: false,
        compensate: undefined,
      }
    }
  }

  if (!funcConfig || !funcMeta) {
    const { baseName, version } = parseVersionedId(funcName)
    if (version !== null) {
      funcConfig = funcConfig || funcMap.get(baseName)
      funcMeta = funcMeta || allMeta[baseName]
      if (funcConfig && funcMeta) {
        singletonServices.logger.warn(
          `Version '${funcName}' not registered, resolved to '${baseName}'`
        )
      }
    }
  }

  /**
   * The package the *function* belongs to, which is the wire's own until a
   * `ref()` resolves the target into an addon. The wiring stays the consuming
   * app's — that is what keeps the app's middleware running rather than the
   * addon's — but everything the function is declared with lives in the addon's
   * package state, so its schemas, services and permissions are read from here.
   */
  let funcPackageName = packageName
  // The addon function a `ref()` proxies to. The proxy carries no input schema.
  let refTarget: typeof funcConfig

  if (!funcMeta) {
    const addonTarget = resolveAddonFunctionTarget(funcName, packageName)
    if (addonTarget) {
      const target = pikkuState(
        addonTarget.packageName,
        'function',
        'functions'
      ).get(addonTarget.localName)
      if (funcConfig) refTarget = target
      else funcConfig = target
      funcMeta = pikkuState(addonTarget.packageName, 'function', 'meta')[
        addonTarget.localName
      ]
      if (funcMeta) {
        funcPackageName = addonTarget.packageName
        // A `ref('ns:fn')` the app wired arrives with no instance, because the
        // wiring is the app's. Without adopting the one the namespace resolves
        // to, the function runs with the addon's declared secrets alone — the
        // consuming app's `secretOverrides` and grants silently do not apply,
        // and the app's own global middleware, running inside that scope, is
        // denied secrets it owns.
        addonInstance = addonInstance ?? addonTarget.instance
      }
    }
  }

  if (!funcConfig) {
    throw new Error(`Function not found: ${funcName}`)
  }
  if (!funcMeta) {
    throw new Error(`Function meta not found: ${funcName}`)
  }

  const dispatch = functionDispatch(funcMeta, funcName, funcPackageName)
  const resolvedFunctionId = dispatch.id

  const resolvedSingletonServices = funcPackageName
    ? await getOrCreatePackageSingletonServices(
        funcPackageName,
        singletonServices,
        addonInstance
      )
    : singletonServices

  // knowledge: decisions/internals/the-runner-resolves-wire-services-itself.md
  const packageFactory = funcPackageName
    ? pikkuState(funcPackageName, 'package', 'factories')?.createWireServices
    : undefined
  // An addon published with its per-call service typed as a singleton says no
  // function needs `createWireServices`, so what is missing decides instead.
  const needsWireServices =
    dispatch.services !== 'singletons' ||
    (packageFactory &&
      funcMeta.services?.services.some(
        (name) =>
          !Object.hasOwn(MAY_BE_MISSING, name) &&
          !(name in resolvedSingletonServices)
      ))
  let reusedWireServices: typeof providedWireServices
  let resolvedCreateWireServices: CreateWireServices | undefined
  if (needsWireServices) {
    if (!packageFactory && providedWireServices) {
      reusedWireServices = providedWireServices
    } else {
      resolvedCreateWireServices =
        packageFactory ?? createWireServices ?? getCreateWireServices()
    }
  }

  const resolvedWire = wire.channel
    ? wrapChannelWithMiddleware(
        wire,
        resolvedSingletonServices,
        combineChannelMiddleware(wireType, wireId, {
          wireInheritedChannelMiddleware: inheritedChannelMiddleware,
          wireChannelMiddleware,
          packageName,
        })
      )
    : wire

  // Set up early so middleware can use setCredential. An addon instance with
  // credentialOverrides always gets a fresh alias-aware service, even when a
  // parent credential service is already present on the wire.
  if (addonInstance?.credentialOverrides) {
    const declaredCredentials = pikkuState(
      funcPackageName ?? null,
      'package',
      'credentialsMeta'
    )
    // Credentials belong to the consuming project, so resolve them via the
    // project's credentialService (the addon's own singletons may not carry it).
    const aliasedCredentialWireService = new PikkuCredentialWireService(
      singletonServices.credentialService ??
        resolvedSingletonServices.credentialService,
      resolvedWire,
      credentialOverrideAliases(addonInstance.credentialOverrides),
      {
        resolutions: buildCredentialResolutions(
          declaredCredentials,
          addonInstance.credentialOverrides
        ),
      }
    )
    Object.assign(
      resolvedWire,
      createWireServicesCredentialWireProps(aliasedCredentialWireService)
    )
  } else if (!resolvedWire.getCredentials) {
    Object.assign(
      resolvedWire,
      credentialWireService
        ? createWireServicesCredentialWireProps(credentialWireService)
        : createUserCredentialWireProps(
            resolvedSingletonServices.credentialService,
            resolvedWire,
            funcPackageName ?? null
          )
    )
  }

  const resolvedAuditConfig = resolveAuditConfig(funcConfig.audit)
  const invocationWire = resolvedWire as PikkuWire
  // A wire no runner gave a trace is the root of one.
  const rootTrace = !invocationWire.trace
  if (rootTrace) {
    invocationWire.trace = createTrace(invocationWire.traceId)
    invocationWire.traceId = invocationWire.trace.traceId
  }
  const callerTrace = invocationWire.trace!
  const spans = funcConfig.telemetry?.spans ?? funcMeta.telemetry?.spans
  let forcedUnderParent: string | undefined
  if (spans !== undefined) {
    const decided = decideFunctionTrace(spans, callerTrace)
    if (decided.sampled && !callerTrace.sampled) {
      forcedUnderParent = callerTrace.parentSpanId
    }
    invocationWire.trace = decided
  }
  const previousFunctionId = invocationWire.functionId
  const previousAudit = invocationWire.audit
  const previousAddonNamespace = invocationWire.addonNamespace
  const previousRpcDescriptor = Object.getOwnPropertyDescriptor(
    invocationWire,
    'rpc'
  )

  // knowledge: decisions/internals/core-function-runner-restores-the-wire-fields-it-overwrites.md
  const restoreInvocationWire = () => {
    if (previousRpcDescriptor) {
      Object.defineProperty(invocationWire, 'rpc', previousRpcDescriptor)
    }
    restoreField('functionId', previousFunctionId)
    restoreField('audit', previousAudit)
    restoreField('addonNamespace', previousAddonNamespace)
    if (invocationWire.trace !== callerTrace) {
      invocationWire.trace = callerTrace
    }
  }

  function restoreField<K extends 'functionId' | 'audit' | 'addonNamespace'>(
    key: K,
    previous: PikkuWire[K]
  ) {
    if (previous === undefined) {
      delete invocationWire[key]
    } else {
      invocationWire[key] = previous
    }
  }

  invocationWire.functionId = resolvedFunctionId
  invocationWire.audit = resolvedAuditConfig
  // Track which addon instance is executing so intra-addon sibling calls
  // resolve the same per-instance singleton services and overrides.
  if (addonInstance) {
    invocationWire.addonNamespace = addonInstance.namespace
  }

  let functionDurationMs: number | undefined

  const executeFunction = async () => {
    await resolveSession(
      invocationWire,
      resolvedSingletonServices,
      sessionService
    )

    if (sessionService) {
      attachFunctionSession(invocationWire, sessionService)
    }

    const session = invocationWire.session

    if (funcMeta.sessionless) {
      if (
        wiringAuth === true ||
        funcConfig.auth === true ||
        (funcPackageName &&
          resolveAddonAuth(funcPackageName, addonInstance?.namespace))
      ) {
        if (!session) {
          throw new MissingSessionError('Authentication required')
        }
      }
    } else {
      if (wiringAuth === false || funcConfig.auth === false) {
        resolvedSingletonServices.logger.warn(
          `Function '${funcName}' requires a session but auth was explicitly disabled — use pikkuSessionlessFunc instead.`
        )
      }
      if (!session) {
        throw new MissingSessionError('Authentication required')
      }
    }

    if (session?.readonly && !funcMeta.readonly) {
      throw new ReadonlySessionError()
    }

    // Only mutating functions get a checkpoint. A read has nothing to declare,
    // and offering it there would invite the contradiction of a `readonly`
    // function announcing where its changes begin.
    if (!funcMeta.readonly) {
      const abortScope = resolvedWire.abortScope
      invocationWire.beginChanges = () => beginChanges(abortScope)
    }

    // knowledge: decisions/security/addon-scopes-are-resolved-where-the-function-runs.md
    // The function's package, not the wire's: a `ref('ns:fn')` route stays the
    // app's, and reading the wire's left it outside the addon's floor.
    const addonScopes = funcPackageName
      ? resolveAddonScopes(funcPackageName, addonInstance?.namespace)
      : undefined
    const functionScopes = funcConfig.scopes ?? funcMeta.scopes
    // A live function runs on freshly resolved scopes end to end: the check
    // below, its permissions, its body and any nested call all see the same
    // grants, so a permission cannot allow what the check just refused.
    const effectiveSession = funcMeta.liveScopes
      ? await withLiveScopes(session, resolvedSingletonServices.scopeService)
      : session
    if (effectiveSession !== session) {
      sessionService?.setInitial(effectiveSession!)
      invocationWire.session = effectiveSession
      // With no session service, `getSession` came with the wire (a workflow step's).
      if (!sessionService && invocationWire.getSession) {
        invocationWire.getSession = () => effectiveSession
      }
    }
    verifyScopes(
      addonScopes?.length
        ? [...addonScopes, ...(functionScopes ?? [])]
        : functionScopes,
      effectiveSession
    )

    const featureFlag = funcConfig.featureFlag ?? funcMeta.featureFlag
    if (featureFlag) {
      // The host's source, not the package's: a `featureFlag:` on an addon
      // function names a flag the consuming application declared and its
      // operators switch. A package factory builds its own services and has no
      // reason to carry one, and reading that would leave every addon gate
      // open.
      await assertFeatureAvailable(
        featureFlag,
        singletonServices.featureFlags ??
          resolvedSingletonServices.featureFlags,
        session
      )
    }

    const received = await data()
    let actualData = received

    // A function with its own input schema (Zod or any Standard Schema) is
    // judged by that schema alone: it applies its defaults, coerces what it
    // declares coercible and runs its refinements, the same on every transport.
    // The generated JSON Schema stays for the contract (OpenAPI, clients). The
    // permissions judge the parsed data, so this runs before them.
    const inputSchema = funcConfig.input ?? refTarget?.input
    if (inputSchema?.['~standard']) {
      // Its refinements may hold only until the forward step has run (an id
      // that must be unused), so compensation does not judge the input again.
      if (!compensating) {
        actualData = await parseInput(inputSchema, actualData)
      }
    } else {
      const inputSchemaName = funcMeta.inputSchemaName
      if (inputSchemaName) {
        const input = inputPlan(getSchema(inputSchemaName, funcPackageName))
        actualData = input.defaults(actualData)
        if (coerceDataFromSchema) input.coerce(actualData)
        await validateSchema(
          resolvedSingletonServices.logger,
          resolvedSingletonServices.schema,
          inputSchemaName,
          actualData,
          funcPackageName
        )
      }
    }

    const funcPermissions = funcConfig.permissions
    if (funcPermissions || hasGlobalPermissions(funcPackageName)) {
      await runPermissions({
        funcPermissions,
        services: secretlessView(
          resolvedSingletonServices,
          'a permission'
        ) as CoreSingletonServices,
        // knowledge: decisions/security/a-permission-gets-a-wire-it-cannot-reply-on.md
        wire: invocationWire as PermissionWire,
        data: actualData,
        packageName: funcPackageName,
      })
    }

    if (funcConfig.mock) {
      throw new NotImplementedError(
        `Function '${funcName}' is mocked: it has no implementation yet`
      )
    }

    let wireServices: Record<string, unknown> | undefined
    let invocationAuditLog: AuditLog | undefined
    let invocationAnalytics: AnalyticsLog | undefined
    try {
      if (resolvedCreateWireServices) {
        wireServices = (await resolvedCreateWireServices(
          resolvedSingletonServices,
          invocationWire
        )) as Record<string, unknown> | undefined
      }
      const invocationWireServices = reusedWireServices ?? wireServices
      // A copy this invocation owns, so it can be decorated in place.
      let services = {
        ...resolvedSingletonServices,
        ...invocationWireServices,
      }
      if (funcPackageName && invocationWireServices)
        services = withoutRelayAccess(services, singletonServices)
      // knowledge: decisions/internals/core-function-runner-restores-the-wire-fields-it-overwrites.md
      // Also when the function has no audit config but no auditLog either: a
      // function whose other services are all singletons skips
      // createWireServices, and `auditLog.write(...)` must still work there
      // (without `audit: true` it only warns, as it does from the factory).
      if (
        resolvedSingletonServices.audit &&
        (!services.auditLog || services.auditLog.config !== resolvedAuditConfig)
      ) {
        invocationAuditLog = createInvocationAudit(
          resolvedSingletonServices.audit,
          invocationWire,
          resolvedSingletonServices.logger
        )
        services.auditLog = invocationAuditLog
      }
      const boundaryTracing = {
        tracer: resolvedSingletonServices.tracer,
        logger: resolvedSingletonServices.logger,
      }
      if (rootTrace) {
        services.logger =
          services.logger.scope?.(invocationWire.traceId!) ?? services.logger
      }
      if (services.cache) {
        services.cache = traceCacheService(
          services.cache,
          invocationWire,
          boundaryTracing
        )
      }
      if (services.queueService) {
        services.queueService = traceQueueService(
          services.queueService,
          invocationWire,
          boundaryTracing
        )
      }
      if (services.schedulerService) {
        services.schedulerService = traceSchedulerService(
          services.schedulerService,
          invocationWire,
          boundaryTracing
        )
      }
      if (services.webhookService) {
        services.webhookService = traceWebhookService(
          services.webhookService,
          invocationWire,
          boundaryTracing
        )
      }
      if ('secrets' in services) {
        protectInvocationSecrets(services, 'a pikku function')
      }
      // Unconditional, unlike the audit — every function can record. Built on
      // first access, since most invocations record nothing.
      if (!services.analytics) {
        Object.defineProperty(services, 'analytics', {
          get() {
            invocationAnalytics ??= createInvocationAnalytics(
              fanOutAnalytics(
                resolvedSingletonServices.analyticsSinks,
                new LoggerAnalyticsService(resolvedSingletonServices.logger)
              ),
              invocationWire,
              resolvedSingletonServices.logger,
              resolvedSingletonServices.analyticsIdentity
            )
            return invocationAnalytics
          },
          configurable: true,
          enumerable: true,
        })
      }
      const callerPackageName = funcPackageName
      Object.defineProperty(invocationWire, 'rpc', {
        get() {
          const rpc = rpcService.getContextRPCService(
            resolvedSingletonServices,
            invocationWire,
            { sessionService },
            0,
            callerPackageName
          )
          Object.defineProperty(invocationWire, 'rpc', {
            value: rpc,
            writable: true,
            configurable: true,
          })
          return rpc
        },
        configurable: true,
        enumerable: true,
      })
      if (openSpan) recordFunctionSpanIdentity(openSpan)
      const functionStartedAt = openSpan ? performance.now() : 0
      try {
        const result = await (bodyOverrides.get(wire) ?? funcConfig.func)(
          services,
          // The proxied function parses its own input, and a schema that
          // transforms cannot be run on what it already returned.
          refTarget?.input ? received : actualData,
          invocationWire
        )
        // HTTP middleware records the outcome as next() unwinds, before the
        // HTTP runner copies the web response headers and body.
        if (
          wireType === 'http' &&
          !wire.channel &&
          typeof Response !== 'undefined' &&
          result instanceof Response
        ) {
          wire.http?.response?.status(result.status)
        }
        return result
      } finally {
        if (openSpan) {
          functionDurationMs = Math.round(performance.now() - functionStartedAt)
        }
      }
    } finally {
      // Flush the runner-installed audit buffer before wire services close.
      await invocationAuditLog?.close()
      await invocationAnalytics?.close()
      if (wireServices && Object.keys(wireServices).length > 0) {
        // A factory may pass through what it was handed, which outlives this
        // call: a singleton, or on a channel the connection's own services.
        const handed = new Set<unknown>(
          Object.values(resolvedSingletonServices)
        )
        await closeWireServices(
          resolvedSingletonServices.logger,
          Object.fromEntries(
            Object.entries(wireServices).filter(
              ([, service]) => !handed.has(service)
            )
          )
        )
      }
    }
  }

  const addonTagMiddleware = funcPackageName
    ? resolveAddonTagMiddleware(funcPackageName, addonInstance?.namespace)
    : undefined

  const allMiddleware = combineMiddleware(wireType, wireId, {
    wireInheritedMiddleware: inheritedMiddleware,
    wireMiddleware: addonTagMiddleware?.length
      ? [...addonTagMiddleware, ...(wireMiddleware ?? [])]
      : wireMiddleware,
    funcInheritedMiddleware: funcMeta.middleware,
    funcMiddleware: funcConfig.middleware,
    packageName,
  })

  // knowledge: decisions/internals/the-function-runner-owns-the-span-middleware-cannot.md
  // The span wraps the middleware chain, so its duration is the whole
  // invocation; the function body alone is `pikku.function.duration_ms`.
  const openSpan = openFunctionSpan(
    resolvedSingletonServices.tracer,
    resolvedSingletonServices.logger,
    invocationWire,
    wireType,
    () => {
      // Contract routes (HTTP, channel, CLI) carry the package directly.
      // Use the namespace chosen by the package service factory for those too.
      const spanNamespace =
        addonInstance?.namespace ??
        (funcPackageName ? findAddonNamespaceForPackage(funcPackageName) : null)
      const attributes: Record<string, string | number | boolean> = {
        ...dispatch.spanAttributes,
        'pikku.wire.type': wireType,
        'pikku.wire.id': wireId,
        'pikku.trace.root':
          rootTrace || (wireType === 'http' && !callerTrace.parentSpanId),
      }
      // Preserve the subscription on its immediate RPC target. Calls that
      // target makes are normal children, not new trigger deliveries.
      if (
        wireType === 'rpc' &&
        !previousFunctionId &&
        invocationWire.wireType === 'trigger' &&
        invocationWire.wireId
      ) {
        attributes['pikku.trigger.name'] = invocationWire.wireId
      }
      if (spanFunctionId != null)
        attributes['pikku.function.id'] = spanFunctionId
      if (spanNamespace) attributes['pikku.addon.namespace'] = spanNamespace
      if (forcedUnderParent)
        attributes['pikku.trace.unrecorded_parent_span_id'] = forcedUnderParent
      return attributes
    },
    spanFunctionId,
    wireType === 'http' &&
      resolvedSingletonServices.tracer?.onSkippedHttpRoot !== undefined &&
      (rootTrace || !callerTrace.parentSpanId)
  )
  let failure: { error: unknown } | undefined
  const finish = () => {
    if (openSpan) endFunctionSpan(openSpan, functionDurationMs, failure)
    restoreInvocationWire()
  }

  if (allMiddleware.length > 0) {
    try {
      return (await runInFunctionSpan(openSpan, () =>
        runMiddleware<CorePikkuMiddleware>(
          resolvedSingletonServices,
          invocationWire,
          allMiddleware,
          executeFunction,
          funcPackageName
            ? servicesForAddonMiddleware(
                resolvedSingletonServices,
                singletonServices
              )
            : undefined
        )
      )) as Out
    } catch (error) {
      failure = { error }
      throw error
    } finally {
      finish()
    }
  }

  try {
    return (await runInFunctionSpan(openSpan, executeFunction)) as Out
  } catch (error) {
    failure = { error }
    throw error
  } finally {
    finish()
  }
}
