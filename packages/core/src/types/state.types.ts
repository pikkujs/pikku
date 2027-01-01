import type { NamedServiceBinders } from '../wirings/addon/addon-named-services.js'
import type { StandardSchemaV1 } from '@standard-schema/spec'
import type {
  EventHubDistributor,
  LocalEventHub,
} from '../wirings/channel/event-hub/event-hub-distributor.js'
import type {
  CoreTriggerWebhookSource,
  WebhookSourcesMeta,
} from '../wirings/trigger/webhook-source.types.js'
import type { CredentialOverrides } from '../wirings/credential/credential-overrides.js'
import type {
  PikkuErrorConstructor,
  ErrorDetails,
} from '../errors/error-handler.js'
import type {
  CorePikkuFunctionConfig,
  CorePermissionGroup,
  CorePikkuPermission,
} from '../function/functions.types.js'
import type { CorePikkuTriggerFunctionConfig } from '../wirings/trigger/trigger.types.js'
import type {
  CoreChannel,
  ChannelsMeta,
} from '../wirings/channel/channel.types.js'
import type { CLIMeta, CLIProgramState } from '../wirings/cli/cli.types.js'
import type {
  HTTPMethod,
  CoreHTTPFunctionWiring,
  HTTPWiringsMeta,
} from '../wirings/http/http.types.js'
import type {
  CoreMCPResource,
  MCPResourceMeta,
  MCPToolMeta,
  CoreMCPPrompt,
  MCPPromptMeta,
  MCPWireNames,
} from '../wirings/mcp/mcp.types.js'
import type { ModelDefinition } from '../wirings/agent/agent-model-config.js'
import type {
  CoreAgent,
  AgentsMeta,
  AgentRPCFactory,
} from '../wirings/agent/agent.types.js'
import type {
  PikkuAgentScorer,
  ScorerMeta,
} from '../wirings/agent-scorer/agent-scorer.types.js'
import type {
  AttentionFuncMeta,
  PikkuAttentionFunc,
} from '../wirings/attention-func/attention-func.types.js'
import type { OutboundAdapter } from '../wirings/messaging/registry.js'
import type {
  RegisteredMessagingWiring,
  MessagingMeta,
} from '../wirings/messaging/messaging.types.js'
import type {
  CoreQueueWorker,
  QueueWorkersMeta,
} from '../wirings/queue/queue.types.js'
import type {
  CoreScheduledTask,
  ScheduledTasksMeta,
} from '../wirings/scheduler/scheduler.types.js'
import type {
  CoreWorkflow,
  WorkflowsRuntimeMeta,
} from '../wirings/workflow/workflow.types.js'
import type {
  CoreTrigger,
  CoreTriggerSource,
  TriggerMeta,
  TriggerSourceMeta,
} from '../wirings/trigger/trigger.types.js'
import type {
  CreateConfig,
  CreateSingletonServices,
  CreateWireServices,
  CoreSingletonServices,
} from './core.types.js'
import type { FunctionsMeta } from '../function/function-meta.types.js'
import type {
  CorePikkuMiddleware,
  CorePikkuMiddlewareGroup,
} from '../middleware/middleware.types.js'
import type { CorePikkuChannelMiddleware } from '../wirings/channel/channel.types.js'
import type { RateLimitConfig } from '../rate-limit/rate-limit.types.js'

/**
 * The shape of one package's registry, as read and written by `pikkuState`.
 * @internal
 */
export interface PikkuPackageState {
  function: {
    meta: FunctionsMeta
    functions: Map<string, CorePikkuFunctionConfig<any, any>>
  }
  rpc: {
    meta: Record<string, string>
    files: Map<
      string,
      {
        exportedName: string
        path: string
      }
    >
  }
  /** Maps namespace aliases to package config (e.g., 'console' -> { package: '@pikku/console', ... }) */
  addons: {
    packages: Map<
      string,
      {
        package: string
        rpcEndpoint?: string
        auth?: boolean
        tags?: string[]
        /** Which functions `rpc.exposed` may call, from those the addon declared `expose: true`: `true` all of them, a list those named, unset/`false` none */
        expose?: boolean | string[]
        /** Required of every function in this package, on top of the function's own */
        scopes?: string[]
        /** Addons this instance may call: the package it was written against -> the namespace it is wired under here */
        uses?: Record<string, string>
        /** Per-instance name-aliases: logical name the addon reads -> actual project secret name */
        secretOverrides?: Record<string, string>
        /** Per-instance name-aliases: logical name the addon reads -> actual project variable name */
        variableOverrides?: Record<string, string>
        variableGrants?: string[]
        /** Functions this instance may run as steps of a workflow that calls it */
        functionGrants?: string[]
        registrations?: Record<string, readonly string[]>
        globalVariables?: string
        /** Per-instance name-aliases: logical name the addon reads -> actual project credential name */
        credentialOverrides?: CredentialOverrides
        /** Secrets the host lends this instance, named as the addon reads them */
        secretGrants?: string[]
        /** Credentials the host lends this instance, named as the addon reads them */
        credentialGrants?: string[]
        /** Why this instance gets the whole `SecretService` rather than one scoped to its declared secrets */
        globalSecrets?: string
        /** Why this instance gets the whole `CredentialService` rather than one scoped to its declared credentials */
        globalCredentials?: string
        /** The folder of the content store this instance owns; defaults to its wired name */
        contentBucket?: string
        /** Paths outside its own folder this instance may read or write, by path prefix */
        contentGrants?: Record<string, 'read' | 'write'>
        /** Why this instance gets the whole `ContentService` rather than one scoped to its folder */
        globalContent?: string
        /** Set by `wireRemoteAddon`: this namespace is consumed remotely over HTTP, not bundled */
        remote?: boolean
        /** Remote host base URL (wireRemoteAddon) — string or resolver over singleton services */
        serverUrl?: string | ((services: any) => string | Promise<string>)
        /** Consumer-side auth binding for the hosted addon (wireRemoteAddon) */
        remoteAuth?:
          | { credentialId: string }
          | { secretId: string }
          | {
              resolve: (
                services: any,
                wire: any
              ) => string | null | Promise<string | null>
            }
        /** Map consumer-facing base fn name → remote fn name (wireRemoteAddon); `@vN` is appended after */
        remoteName?: (fn: string) => string
        /** Milliseconds a remote addon call may take before it is aborted (wireRemoteAddon) */
        remoteTimeoutMs?: number
        /** Extra headers sent on every call to the hosted addon (wireRemoteAddon) */
        remoteHeaders?: (
          services: any,
          wire: any
        ) => Record<string, string> | Promise<Record<string, string>>
      }
    >
  }
  http: {
    middleware: Map<string, CorePikkuMiddleware<any, any>[]>
    permissions: Map<string, CorePermissionGroup | CorePikkuPermission[]>
    routes: Map<HTTPMethod, Map<string, CoreHTTPFunctionWiring<any, any, any>>>
    meta: HTTPWiringsMeta
  }
  channel: {
    channels: Map<string, CoreChannel<any, any, any, any, any>>
    meta: ChannelsMeta
  }
  scheduler: {
    tasks: Map<string, CoreScheduledTask>
    meta: ScheduledTasksMeta
  }
  queue: {
    registrations: Map<string, CoreQueueWorker>
    meta: QueueWorkersMeta
  }
  workflows: {
    registrations: Map<string, CoreWorkflow>
    meta: WorkflowsRuntimeMeta
    approvalSchemas: Map<string, StandardSchemaV1>
  }
  trigger: {
    functions: Map<string, CorePikkuTriggerFunctionConfig<any, any>>
    triggers: Map<string, CoreTrigger>
    triggerSources: Map<string, CoreTriggerSource>
    meta: TriggerMeta
    sourceMeta: TriggerSourceMeta
    webhookSources: Map<string, CoreTriggerWebhookSource>
    webhookSourceMeta: WebhookSourcesMeta
  }
  mcp: {
    resources: Map<string, CoreMCPResource>
    resourcesMeta: MCPResourceMeta
    toolsMeta: MCPToolMeta
    prompts: Map<string, CoreMCPPrompt>
    promptsMeta: MCPPromptMeta
    /** Absent when the generated metadata predates codegen recording it. */
    wireNames: MCPWireNames | undefined
  }
  attention: {
    funcs: Map<string, PikkuAttentionFunc>
    meta: AttentionFuncMeta
  }
  agent: {
    agents: Map<string, CoreAgent>
    agentsMeta: AgentsMeta
    scorers: Map<string, PikkuAgentScorer>
    scorersMeta: ScorerMeta
    /** Alias -> `provider/model`, from the `models` table in pikku.config.json. */
    modelAliases: Record<string, string>
    modelDefinitions?: Record<string, ModelDefinition>
    /**
     * Set by `@pikku/core/agent` on import. Absent in a deployment unit that
     * holds no agent, which is what keeps the agent runtime out of its bundle.
     */
    rpcFactory?: AgentRPCFactory
  }
  messaging: {
    wirings: Map<string, RegisteredMessagingWiring>
    providers: Map<string, OutboundAdapter>
    meta: MessagingMeta
  }
  cli: {
    meta: CLIMeta
    programs: Record<string, CLIProgramState>
  }
  middleware: {
    tagGroup: Record<string, CorePikkuMiddlewareGroup>
    httpGroup: Record<string, CorePikkuMiddlewareGroup>
    global: CorePikkuMiddlewareGroup
  }
  channelMiddleware: {
    tagGroup: Record<string, CorePikkuChannelMiddleware[]>
  }
  permissions: {
    global: (CorePermissionGroup | CorePikkuPermission)[]
  }
  rateLimit: {
    /** At most one entry: the limit every HTTP route and MCP tool falls under. */
    global: RateLimitConfig[]
  }
  analytics: {
    /**
     * The events the app declares with `defineAnalyticsEvents`, keyed by name,
     * registered by the generated `analytics/pikku-analytics-meta.gen.ts` that
     * the bootstrap imports. `null` until that module runs.
     */
    meta: Record<string, { name: string }> | null
  }
  misc: {
    errors: Map<PikkuErrorConstructor, ErrorDetails>
    schemas: Map<string, any>
    middleware: Record<string, CorePikkuMiddleware[]>
    channelMiddleware: Record<string, CorePikkuChannelMiddleware[]>
    permissions: Record<string, CorePermissionGroup | CorePikkuPermission[]>
  }
  package: {
    /** Every package's own factories, each typed where it is defined. */
    factories: {
      createConfig?: CreateConfig<any>
      createSingletonServices?: CreateSingletonServices<any, any>
      createWireServices?: CreateWireServices<any, any, any>
    } | null
    singletonServices: CoreSingletonServices | null
    /** The pikkuBetterAuth factory, self-registered when auth.ts is evaluated.
     *  pikkuServices reads it to build and inject the `auth` singleton. */
    authFactory:
      ((services: CoreSingletonServices) => unknown | Promise<unknown>) | null
    credentialsMeta: Record<
      string,
      { name: string; displayName: string; type: string; oauth2?: boolean }
    > | null
    requiredParentServices: string[] | null
    /** Adds the named services an addon declares to the services its functions
     *  get, over the providers the app supplies. Emitted by the CLI. */
    bindNamedServices: NamedServiceBinders | null
    /** Published by the addon's generated package bootstrap. Only the
     * definition's owner chooses the destination service. */
    primitives: {
      targets: Record<string, { module: string; service: string }>
      registrations: readonly {
        module: string
        export: string
        name: string
        load: () => Promise<{ name: string }>
      }[]
    } | null
    /** The secret keys this package is allowed to read, emitted by the CLI from
     *  what the package declares and is seen to read. `null` when the package
     *  was never analysed, which scopes it to nothing. */
    declaredSecrets: string[] | null
    /** The variables this package may read, emitted by the CLI from what it
     *  declares. `null` when never analysed, which scopes it to nothing. */
    declaredVariables: string[] | null
    /** The runtime exposes only the application publisher to functions. */
    eventHubs: {
      subscriptions: EventHubDistributor
      rooms: LocalEventHub
    } | null
  }
}
