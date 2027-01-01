import type { MetricsService } from '../services/metrics-service.js'
import type { ClusterRelay } from '../services/cluster-relay.js'
import type { MessageSender } from '../wirings/messaging/message.js'
import type { MessagingHost } from '../wirings/messaging/host.js'
import type { IncidentHost } from '../incidents/contracts.js'
import type { AbortScope } from '../function/abort-scope.js'
import type { TraceContext } from '../trace.js'
import type { Tracer } from '../tracer.js'

export type { TraceContext }
import type { IncomingWebhookService } from '../services/incoming-webhook-service.js'
import type { TriggerSourceStore } from '../services/trigger-source-store.js'
import type { LeaseService } from '../services/lease-service.js'
import type { AtomicStoreService } from '../services/atomic-store-service.js'
import type {
  AIGatewayService,
  AIGatewayUsageService,
} from '../services/ai-gateway-service.js'
import type { RateLimitService } from '../services/rate-limit-service.js'
import type { GraphService } from '../graph/graph-service.js'
import type { TimeSeriesService } from '../time-series/time-series-service.js'
import type { CacheService } from '../cache/cache-service.js'
import type { TypedCacheService } from '../services/typed-cache-service.js'
import type { Logger, LogLevel } from '../services/logger.js'
import type { AttentionConfig } from '../wirings/attention-func/attention-config.js'
import type { VariablesService } from '../services/variables-service.js'
import type { SecretService } from '../services/secret-service.js'
import type { SchemaService } from '../services/schema-service.js'
import type { JWTService } from '../services/jwt-service.js'
import type { PikkuHTTP } from '../wirings/http/http.types.js'
import type { PikkuChannel } from '../wirings/channel/channel.types.js'
import type { EventHubPublisher } from '../wirings/channel/event-hub/event-hub.types.js'
import type { PikkuRPC } from '../wirings/rpc/rpc-types.js'
import type { PikkuMCP } from '../wirings/mcp/mcp.types.js'
import type { PikkuScheduledTask } from '../wirings/scheduler/scheduler.types.js'
import type { PikkuQueue, QueueService } from '../wirings/queue/queue.types.js'
import type { PikkuCLI } from '../wirings/cli/cli.types.js'
import type {
  PikkuWorkflowWire,
  WorkflowService,
  WorkflowServiceConfig,
  WorkflowStepWire,
} from '../wirings/workflow/workflow.types.js'
import type { PikkuFlowWire } from '../wirings/workflow/graph/workflow-graph.types.js'
import type { PikkuTrigger } from '../wirings/trigger/trigger.types.js'
import type { PikkuMessaging } from '../wirings/messaging/messaging.types.js'
import type { SchedulerService } from '../services/scheduler-service.js'
import type { DeploymentService } from '../services/deployment-service.js'
import type { AgentStorageService } from '../services/agent-storage-service.js'

import type { ContentService } from '../services/content-service.js'
import type {
  VirtualUserClientOf,
  VirtualUserClients,
} from '../services/virtual-users-service.js'
import type { AgentModelResolver } from '../wirings/agent/agent-model-config.js'
import type { AgentRunnerService } from '../services/agent-runner-service.js'
import type { AIEmbeddingService } from '../services/ai-embedding-service.js'
import type { AgentRunStateService } from '../services/agent-run-state-service.js'
import type { AttentionResultStore } from '../wirings/attention-func/attention-func.types.js'
import type { AgentRunService } from '../wirings/agent/agent.types.js'
import type { MiddlewareMetadata } from '../middleware/middleware.types.js'
import type { PermissionMetadata } from '../function/function-meta.types.js'
import type { VirtualUserRunStore } from '../wirings/virtual-user/virtual-user-run-store.js'
import type { VirtualUserScheduleStore } from '../wirings/virtual-user/virtual-user-schedule-store.js'
import type { WorkflowRunService } from '../wirings/workflow/workflow.types.js'
import type { CredentialService } from '../services/credential-service.js'
import type { EmailService } from '../services/email-service.js'
import type { MessageDeliveryService } from '../services/message-delivery-service.js'
import type {
  WebhookService,
  WebhookServiceConfig,
} from '../services/webhook-service.js'
import type { MetaService } from '../services/meta-service.js'
import type { CoverageService } from '../services/v8-coverage-service.js'
import type { ChannelStore } from '../wirings/channel/channel-store.js'
import type { SessionStore } from '../services/session-store.js'
import type { ScopeService } from '../services/scope-service.js'
import type { FeatureFlagSource } from '../services/feature-flag-service.js'
import type {
  AuditDurability,
  AuditLog,
  AuditService,
} from '../services/audit-service.js'
import type {
  AnalyticsLog,
  AnalyticsIdentityResolver,
} from '../analytics/analytics.types.js'
import type { AnalyticsSinkRegistry } from '../analytics/fan-out-analytics.js'
import type { OtlpLive } from '../otlp/runs/live.js'

/**
 * Every transport a function can be wired to; read off `wire.wireType` to see
 * how the current invocation arrived.
 */
export type PikkuWiringTypes =
  | 'http'
  | 'scheduler'
  | 'trigger'
  | 'channel'
  | 'rpc'
  | 'queue'
  | 'mcp'
  | 'cli'
  | 'workflow'
  | 'agent'
  | 'messaging'

/**
 * Runtime pool tuning for the Postgres adapter. The connection string stays
 * the flat `postgresUrl` config field — the contract the CLI's db commands read.
 */
export interface PostgresConfig {
  /** Max connections in the postgres.js pool. Defaults to postgres.js's 10. */
  maxPool?: number
  /** Seconds to wait establishing a new connection before failing. */
  connectTimeout?: number
  /** Close a pooled connection after it has been idle this many seconds. */
  idleTimeout?: number
  /**
   * Recycle a connection after this many seconds. Guards against stale TCP
   * connections silently dropped by load balancers / proxies.
   */
  maxLifetime?: number
  /**
   * Server-side `statement_timeout` in milliseconds. A query running longer is
   * cancelled, freeing its connection — defense against a runaway query pinning
   * a pooled connection and exhausting the pool.
   */
  statementTimeout?: number
  /**
   * Set `false` behind a transaction-mode connection pooler (pgBouncer,
   * Supabase pooler) that cannot use prepared statements.
   */
  prepare?: boolean
}

/**
 * The config every Pikku app's `Config` extends. `createConfig` returns it and
 * it is handed to `createSingletonServices`.
 */
export type CoreConfig<Config extends Record<string, unknown> = {}> = {
  logLevel?: LogLevel
  secrets?: {
    /** Refuse a secret that declares no `allowedHosts` rather than treating it as unrestricted. */
    requireAllowedHosts?: boolean
  }

  cache?: {
    /** Entries `InMemoryCacheService` and `KyselyCacheService` keep (the least recently used, or oldest, go first). Default 10,000. Passed to them by `createSingletonServices`. */
    maxEntries?: number
  }

  workflow?: Partial<WorkflowServiceConfig>
  /** How attention checks run; a Pikku variable wins over it, and a value set by neither takes the default. */
  attention?: Partial<AttentionConfig>
  webhook?: WebhookServiceConfig
  postgres?: PostgresConfig
} & Config

/**
 * The fields Pikku itself reads from a session. Extend it with your own
 * `UserSession`. Every session identifies a caller, including service accounts.
 * Anonymous calls have no session. The runner also enforces `readonly` and `scopes`.
 */
export interface CoreUserSession {
  /** Stable identifier of this login. Required to resume a WebSocket channel. */
  sessionId?: string
  /** Stable, non-blank ID of the caller in your system. */
  userId: string
  /** The tenant the session is acting inside, when the project has more than one. */
  orgId?: string
  /** True when the session belongs to a synthetic scenario virtual user — lets audits/analytics address synthetic traffic */
  virtualUser?: boolean
  /** Logical name of the service account executing this request. */
  serviceAccount?: string
  /**
   * Scopes granted to this session, checked against a function's `scopes`.
   * Populated by whoever builds the session — core reads them, never fetches.
   */
  scopes?: string[]
  /**
   * Epoch milliseconds at which `scopes` was last resolved from the
   * `ScopeService`. Its presence marks the scopes as a resolved snapshot rather
   * than an authoritative set from `mapSession`/`mapKey`, so a function that
   * requires a live scope may replace them with a fresh read.
   */
  scopesResolvedAt?: number
  /**
   * Restricts the session to functions declared `readonly`. The function runner
   * throws `ReadonlySessionError` for anything else.
   */
  readonly?: boolean
  /**
   * Set by the server when a real user is acting as this session's user: `by` is
   * the id of the real user doing the impersonating. Absent means not
   * impersonated. Never read from client input; whoever builds the session sets
   * it, and the tracer records it as `pikku.impersonated` and
   * `pikku.impersonator.id`.
   */
  impersonated?: { by: string }
}

/**
 * Kept structural so core stays independent of any one auth package —
 * `@pikku/better-auth`'s `BetterAuthInstance` satisfies it.
 */
export interface AuthInstance {
  handler: (request: Request) => Promise<Response>
  api: Record<string, any>
  $context?: Promise<any>
  /** Resolve an active, provisioned automation identity in this deployment. */
  resolveServiceAccount?: (
    account: string | { userId: string },
    compiledRoles?: readonly string[]
  ) => Promise<
    | {
        name: string
        userId: string
        scopes: string[]
        roles: readonly string[]
        schedules: readonly string[]
      }
    | undefined
  >
}

/**
 * The services created once at startup and shared by every invocation. Your
 * `SingletonServices` extends it; only `config`, `logger`, `variables` and
 * `secrets` are required, every other service is opt-in and the features that
 * need it fail with `MissingServiceError` or stay inert without it.
 */
export interface CoreSingletonServices<Config extends CoreConfig = CoreConfig> {
  /** Validates function input against its generated schema. Without one, input is not validated. */
  schema?: SchemaService
  /** Signs and verifies the tokens the cookie and bearer auth middleware turn into a session. */
  jwt?: JWTService
  /** What `createConfig` returned. */
  config: Config
  /** The log. It refuses a `SecretValue` at compile time. */
  logger: Logger
  /** Non-secret configuration, such as environment variables. */
  variables: VariablesService
  /** Secret values, wrapped until `.reveal()`. For service factories only: a function body cannot reach it. */
  secrets: SecretService
  /** Where spans go; unset means spans are not recorded (the no-op tracer). */
  tracer?: Tracer
  /** Stores and drives workflow runs, so a run can resume after a crash or a wait. */
  workflowService?: WorkflowService
  /** Adds jobs to a queue. */
  queueService?: QueueService
  /** Publishes to the subscribers of an event hub topic. Publish only: a stream subscribes through a `pikkuSubscribeFunc`, never from here. */
  eventHub?: EventHubPublisher
  /** Optional cross-node transport shared by the host. Never inherited by addons. */
  clusterRelay?: ClusterRelay
  /** Runs an RPC once, later. Recurring work is declared with `wireScheduler`. */
  schedulerService?: SchedulerService
  /** Finds and calls functions served by another deployment of the same app. */
  deploymentService?: DeploymentService
  /** Agent memory: threads, their messages and working memory. */
  agentStorage?: AgentStorageService

  /** File storage: signed upload and download URLs, and the bytes when a function needs them. */
  content?: ContentService
  /** Talks to the AI model, one step at a time. */
  agentRunner?: AgentRunnerService
  /** Selects a target for an alias declared with defineModel. */
  agentModelResolver?: AgentModelResolver
  /** Turns text into vectors for semantic search. */
  aiEmbedding?: AIEmbeddingService
  /** Keeps agent runs between steps, so one waiting for an approval can resume. */
  agentRunState?: AgentRunStateService
  /** Where attention funcs keep their latest result per project and widget. Defaults to an in-process store. */
  attentionResults?: AttentionResultStore
  /** Reads and deletes stored agent threads, messages and runs. Pass `owners` when results go to a client. */
  agentRunService?: AgentRunService
  /** Reads and deletes stored workflow runs. It checks no ownership itself. */
  workflowRunService?: WorkflowRunService
  /** Credentials that change at runtime, such as a user's OAuth tokens. */
  credentialService?: CredentialService
  /** Sends messages. `messaging.email` sends email through a provider. */
  messaging?: Partial<MessageSender> & {
    email?: EmailService
  }
  /** Delivers what `messaging` sends in place of its providers, when the host injects one. */
  messageDeliveryService?: MessageDeliveryService
  /**
   * Queue-backed outgoing webhook delivery. The queue-only default throws on
   * the delivery-read methods; a store-backed implementation records history.
   */
  webhookService?: WebhookService
  /** Queues what webhook trigger sources receive. Required once any `wireTriggerWebhookSource` is wired. */
  incomingWebhookService?: IncomingWebhookService
  /** Which trigger sources an operator enabled, and what enabling registered. */
  triggerSourceStore?: TriggerSourceStore
  /** Named leases shared by every process on the same store, so one of them does the work. */
  leaseService?: LeaseService
  /** Counts hits against a limit. Required once a rate limiter is set. */
  rateLimitService?: RateLimitService
  /** Directed relationships declared with defineGraph, supplied by the host. */
  graph?: GraphService
  /** Readings declared with defineTimeSeries, supplied by the host. */
  timeSeries?: TimeSeriesService
  /** Runs compiled operations on the configured store. */
  atomicStore?: AtomicStoreService
  /** Model assignments shared by gateway replicas. */
  aiGatewayService?: AIGatewayService
  /** Durable receipt storage for gateways that import usage. */
  aiGatewayUsageService?: AIGatewayUsageService
  /**
   * The caches declared with `defineCache`: the generated `TypedCacheService`
   * over a backend. There is no default; `services.ts` constructs it, and a
   * host may inject the backend as `existingServices.cache`.
   */
  cache?: CacheService | TypedCacheService<any>
  /** Reads the metadata generated into `.pikku`. */
  metaService?: MetaService
  /**
   * Where virtual-user runs are recorded. A run is dispatched and answered for
   * later, so this store is the only trace it leaves — see
   * {@link VirtualUserRunStore}.
   */
  virtualUserRunStore?: VirtualUserRunStore
  /**
   * Each virtual user's cadence, for apps that want their virtual users to keep
   * going without being asked. Separate from the run store on purpose: wiring
   * nothing is how an app says it only wants the runs it starts itself.
   */
  virtualUserScheduleStore?: VirtualUserScheduleStore
  /** Collects coverage (`pikku dev --coverage` only) */
  coverageService?: CoverageService
  /** Serves the functions `scaffold.messaging` generates. */
  messagingHost?: MessagingHost
  /** Serves the functions `scaffold.incidents` generates. */
  incidentHost?: IncidentHost
  /** The durable sink for audit events. A function writes through `auditLog` instead. */
  audit?: AuditService
  /** Where product-analytics events go; with no sink registered (or unset) they go to the logger. */
  analyticsSinks?: AnalyticsSinkRegistry
  /** Live runs for a host that opts in at startup. */
  otlpLive?: OtlpLive
  /** Application instruments provided by the host. */
  metrics?: MetricsService
  /**
   * Resolves the browser-originated half of an event's identity — vendor ids
   * and consent — from the wire. Unset means a sink sees only what the session
   * carries, which is enough for a product-analytics tool and not enough for an
   * ad platform.
   */
  analyticsIdentity?: AnalyticsIdentityResolver
  /**
   * Request-scoped buffer writing into the `analyticsSinks` registry. Narrow it to the
   * app's own event union in `SingletonServices` to type `record()`.
   */
  analytics?: AnalyticsLog
  /**
   * Request-scoped audit buffer that writes into `audit` (the durable sink).
   * Returned as a wire service so the runner flushes it via `close()` when the
   * invocation ends.
   */
  auditLog?: AuditLog
  /** Session store for persisting user sessions keyed by pikkuUserId */
  sessionStore?: SessionStore
  /** A shared store with resumption support allows opted-in local sockets to move between processes. */
  channelStore?: ChannelStore
  /**
   * Resolves and administers user scopes. Called when building a session,
   * never by the function runner.
   */
  scopeService?: ScopeService
  /**
   * The global feature-flag config, read by the function runner to enforce a
   * flag's availability. Inert when absent: a project that declares no flag
   * carries nothing, and a `featureFlag:` with no source registered is a
   * no-op rather than a closed door.
   */
  featureFlags?: FeatureFlagSource
  /**
   * Built once by the factory an auth package registers and injected by the
   * generated `pikkuServices` wrapper — service factories must not return it
   * themselves. Absent when the project wires no auth.
   */
  auth?: () => Promise<AuthInstance>
}

/**
 * Reads a single credential. The first signature resolves the value type from
 * the project's generated `CredentialsMap`; the second keeps a name the map
 * does not know callable with an explicit type. Without a map, every name is a
 * key, so the first signature would swallow an explicit type argument; only
 * the second is offered then.
 *
 * `TCredentials` is unconstrained because the generated map is an interface,
 * which has no implicit index signature and so cannot satisfy
 * `Record<string, unknown>`.
 */
export type GetCredential<TCredentials = Record<string, unknown>> =
  string extends keyof TCredentials
    ? <T = unknown>(
        name: string
      ) => NoInfer<T> | null | Promise<NoInfer<T> | null>
    : {
        <K extends keyof TCredentials & string>(
          name: K
        ): TCredentials[K] | null | Promise<TCredentials[K] | null>
        <T = unknown>(name: string): T | null | Promise<T | null>
      }

/**
 * Wire keys that other packages contribute by augmenting this interface.
 * `@pikku/test` adds `scenarioStep` and `browser`; core declares none of its
 * own.
 */
export interface PikkuWireExtensions {}

/**
 * The second argument of every Pikku function: what this invocation knows
 * about how it was called. `rpc` and the credential readers are always
 * present; each transport fills in its own key (`http`, `channel`, `queue`,
 * `workflow`, …) and leaves the rest undefined, and `session` is typed as
 * present only for functions that require one.
 */
export type PikkuWire<
  In = unknown,
  Out = unknown,
  HasInitialSession extends boolean = false,
  UserSession extends CoreUserSession = CoreUserSession,
  TypedRPC extends PikkuRPC = PikkuRPC,
  IsChannel extends true | null = null,
  MCPTools extends string | never = never,
  TypedWorkflow extends PikkuWorkflowWire | never = PikkuWorkflowWire,
  TriggerOutput = unknown,
  // Unconstrained and `any` on purpose: the scenario wire type lives in
  // `@pikku/test`, the emitted `TypedScenario<Out>` fills this slot by
  // position, and this default is what other generics constrain against.
  TypedScenario = any,
  TVirtualUserClients extends VirtualUserClients = VirtualUserClients,
  TypedCredentials = Record<string, unknown>,
> = {
  /** Always present — lazily initialised on first access for every function invocation */
  rpc: TypedRPC
  /** Get a single credential by name — lazy-loads from CredentialService on first call. An addon finds only those it declares or is granted */
  getCredential: GetCredential<TypedCredentials>
  /** Get all credentials this function may read — lazy-loads from CredentialService on first call */
  getCredentials: () =>
    Record<string, unknown> | Promise<Record<string, unknown>>
} & Partial<{
  wireType: PikkuWiringTypes
  wireId: string
  /**
   * A logger scoped to this invocation, when a host attaches one. Core never
   * sets it; services that log fall back to the singleton logger.
   */
  logger: Logger
  /** Trace ID for distributed tracing — propagated across mesh RPC calls via the traceparent header */
  traceId: string
  /** This invocation's place in the trace, when it has a W3C one. */
  trace: TraceContext
  functionId: string
  /** Aborted when the caller gives up on this call (an attention check that timed out), so the function can stop. */
  signal: AbortSignal
  addonNamespace: string
  http: PikkuHTTP<In>
  mcp: PikkuMCP<MCPTools>
  // `channel.remote` is typed off the same generated map as `rpc.mesh`, so
  // calling back into the connected peer is checked against the app's own
  // function contracts rather than being a string and an `any`.
  channel: [IsChannel] extends [null]
    ? PikkuChannel<unknown, Out, TypedRPC['mesh']>
    : PikkuChannel<unknown, Out, TypedRPC['mesh']> | undefined
  scheduledTask: PikkuScheduledTask
  queue: PikkuQueue
  cli: PikkuCLI<TypedRPC['mesh']>
  workflow: TypedWorkflow
  scenario: TypedScenario
  virtualUsers: TVirtualUserClients
  /**
   * The virtual user this step runs as, injected by the runner.
   *
   * Required on a `browser` binding, which cannot be provisioned without one,
   * and on any binding whose step declares `virtualUser: true`. A step that declares
   * neither has no `virtualUser` on its wire at all rather than an optional one —
   * a pure assertion has nobody to be, and `attemptsSignIn` deliberately posts
   * credentials instead of reusing a virtual user's session.
   */
  virtualUser: VirtualUserClientOf<TVirtualUserClients>
  workflowStep: WorkflowStepWire
  flow: PikkuFlowWire
  trigger: PikkuTrigger<TriggerOutput>
  messaging: PikkuMessaging
  session: HasInitialSession extends true
    ? UserSession
    : UserSession | undefined
  /**
   * Sign the caller in as `session`: marks the session changed, so `authCookie`
   * re-issues the cookie, and writes the session store under the session's
   * `userId`. Means the same in middleware and in a function body. Await it.
   */
  setSession: (session: UserSession) => Promise<void> | void
  /**
   * Establish who the caller is for this invocation only — what auth
   * middleware does with a credential it was handed. Does not mark the session
   * changed and writes nothing, so no cookie is re-issued. The function body
   * sees it as `session`; set it before the body starts.
   */
  setInitialSession: (session: UserSession) => void
  /** Sign the caller out: marks the session changed and clears the session store entry. */
  clearSession: () => Promise<void> | void
  /** Fetch the latest session (may read from backing store) */
  getSession: () => Promise<UserSession> | UserSession | undefined
  hasSessionChanged: () => boolean
  pikkuUserId: string
  /** Set a credential value (available in middleware) */
  setCredential: (name: string, value: unknown) => void
  audit: {
    durability: AuditDurability
  }
  /**
   * Declare that everything after this line changes something.
   *
   * Present only on functions that are not `readonly` — a read has nothing to
   * declare. Throws `AbandonedError` if whatever asked for this work has
   * already gone away (an interrupted agent run, a disconnected client), so the
   * mutation never runs and the abort is clean. Otherwise it marks the call as
   * mutating, so an interrupt landing after this point is reported rather than
   * silently discarded.
   *
   * Cooperative: a function that never calls it is assumed to have changed
   * something, which is the safe default.
   */
  beginChanges: () => Promise<void>
}> &
  Partial<PikkuWireExtensions>

/** Wire as constructed by runners, before the function runner adds `rpc` and the credential readers. */
export type PikkuRawWire = Omit<
  PikkuWire,
  'rpc' | 'getCredential' | 'getCredentials'
> &
  Partial<Pick<PikkuWire, 'getCredential' | 'getCredentials'>> & {
    /**
     * Whether whatever asked for this work is still there. Set by wirings that
     * can be abandoned (an interrupted agent run); the function runner binds
     * `wire.beginChanges` to it. Carried through nested `rpc` calls by the
     * wire spread, so a sub-call observes the same scope.
     */
    abortScope?: AbortScope
  }

/**
 * The services a function receives. Today the same as the singleton services;
 * kept as its own name so function signatures do not depend on that.
 */
export type CoreServices<SingletonServices = CoreSingletonServices> =
  SingletonServices

/** Strips `secrets` from a services type. */
export type SecretlessServices<Services> = Omit<Services, 'secrets'>

/** The constraint every function-, permission- and auth-facing type is bounded by. */
export type CoreSecretlessSingletonServices<
  Config extends CoreConfig = CoreConfig,
> = SecretlessServices<CoreSingletonServices<Config>>

/**
 * The per-invocation services: whatever `Services` adds on top of the singleton
 * services, minus the session.
 */
export type WireServices<
  SingletonServices extends CoreSingletonServices = CoreSingletonServices,
  Services = CoreServices<SingletonServices>,
> = Omit<Services, keyof SingletonServices | 'session'>

/**
 * Your `createSingletonServices` factory: builds the shared services once from
 * the config. `existingServices` carries services a host has already created,
 * which the factory should reuse rather than recreate.
 */
export type CreateSingletonServices<
  Config extends CoreConfig,
  SingletonServices extends CoreSingletonServices,
> = (
  config: Config,
  existingServices?: Partial<SingletonServices>
) => Promise<SingletonServices>

/**
 * Your `createWireServices` factory: builds the services scoped to one
 * invocation. A returned service with a `close()` is closed by the runner when
 * the invocation ends.
 */
export type CreateWireServices<
  SingletonServices extends CoreSingletonServices = CoreSingletonServices,
  Services extends CoreServices<SingletonServices> =
    CoreServices<SingletonServices>,
  UserSession extends CoreUserSession = CoreUserSession,
> = (
  services: SingletonServices,
  wire: PikkuRawWire
) => Promise<WireServices<Services, SingletonServices>>

/**
 * Your `createConfig` factory: builds the app config, typically reading from
 * the `VariablesService`.
 */
export type CreateConfig<
  Config extends CoreConfig,
  RemainingArgs extends any[] = unknown[],
> = (variables?: VariablesService, ...args: RemainingArgs) => Promise<Config>

/**
 * Hooks a server runtime calls around starting and stopping, with the
 * singleton services.
 */
export type ServerLifecycle<
  SingletonServices extends CoreSingletonServices = CoreSingletonServices,
> = {
  beforeStart?: (services: SingletonServices) => void | Promise<void>
  afterStart?: (services: SingletonServices) => void | Promise<void>
  beforeStop?: (services: SingletonServices) => void | Promise<void>
  afterStop?: (services: SingletonServices) => void | Promise<void>
}

/**
 * The metadata fields shared by every wiring's generated meta entry.
 * @internal
 */
export type CommonWireMeta = {
  pikkuFuncId: string
  packageName?: string

  /** A human name for this wiring, shown wherever it is listed rather than called. */
  title?: string
  /** Filters this wiring in and out of a build — see the `tags` option on `pikku all`. It has no effect at runtime. */
  tags?: string[]
  /** A one-line description for listings, where the full `description` is too long. */
  summary?: string
  /** What this does, for whoever is reading the wiring rather than writing it. */
  description?: string
  /** Names of error classes this may throw, so each one's registered status is used instead of a 500. */
  errors?: string[]

  middleware?: MiddlewareMetadata[]
  permissions?: PermissionMetadata[]
}

/**
 * The shape of `.pikku/audit.json`. Shared by the CLI (writer), the console
 * addon (reader) and the console UI (renderer).
 */
export type SecuritySeverity = 'critical' | 'high' | 'moderate' | 'low' | 'info'
/** How far behind the latest release an outdated dependency is. */
export type SecurityUpdateLevel = 'major' | 'minor' | 'patch' | 'unknown'

/** `dev` = only reachable through devDependencies or build tooling, so never shipped. */
export type SecurityDependencyType = 'prod' | 'dev'

/**
 * One advisory affecting an installed package, as written to
 * `.pikku/audit.json`.
 */
export interface SecurityAuditIssue {
  package: string
  severity: SecuritySeverity
  title: string
  advisoryId: string
  url: string
  vulnerableVersions: string
  cwe: string[]
  cvssScore: number | null
  recommendedVersion: string | null
  dependencyType?: SecurityDependencyType
}

/** One dependency with a newer release available. */
export interface SecurityAuditUpdate {
  package: string
  current: string
  latest: string
  level: SecurityUpdateLevel
  dependencyType?: SecurityDependencyType
}

/** Counts of the issues by severity and the updates by level. */
export interface SecurityAuditSummary {
  totalIssues: number
  critical: number
  high: number
  moderate: number
  low: number
  totalUpdates: number
  major: number
  minor: number
  patch: number
}

/**
 * The whole of `.pikku/audit.json`, written by `pikku audit` and read by the
 * console.
 */
export interface SecurityAuditReport {
  schemaVersion: number
  tool: string
  generatedAt: string
  note?: string
  issues: SecurityAuditIssue[]
  updates: SecurityAuditUpdate[]
  summary: SecurityAuditSummary
}

/**
 * A generated schema's declaration site, used by the credential/secret/variable
 * definition validators to point conflicting definitions at their source.
 */
export interface SchemaRefLike {
  variableName: string
  sourceFile: string
}
