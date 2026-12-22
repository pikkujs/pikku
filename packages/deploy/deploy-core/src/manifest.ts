/**
 * Provider-agnostic deployment manifest types.
 *
 * Core principle: one function = one deployment unit.
 * MCP, agent, channel and workflow orchestrator units
 * don't bundle function code — they dispatch via RPC.
 */

/** What kind of deployment entry */
export type DeploymentUnitRole =
  'function' | 'mcp' | 'agent' | 'channel' | 'workflow' | 'workflow-step'

/** What handlers a unit needs to export */
export type DeploymentHandler =
  | { type: 'fetch'; routes: HttpRouteInfo[] }
  | { type: 'queue'; queueName: string }
  | { type: 'scheduled'; schedule: string; taskName: string }

/** Abstract infrastructure capability */
export type ServiceCapability =
  | 'database'
  | 'object-storage'
  | 'queue'
  | 'kv'
  | 'ai-model'
  | 'ai-storage'
  | 'scheduler'
  | 'workflow-state'
  | 'credential-store'

export interface ServiceRequirement {
  capability: ServiceCapability
  /** Original service name from code (e.g. 'kysely', 'contentService') */
  sourceServiceName: string
}

export interface HttpRouteInfo {
  method: string
  route: string
  pikkuFuncId: string
  /** A held-open server-sent-events stream, which costs more on a serverless target than a WebSocket */
  sse?: true
}

/**
 * One `deploy.grouping` rule, as written in `pikku.config.json`. A function
 * joins a rule's unit when it matches every predicate the rule sets.
 */
export interface GroupingRule {
  unit: string
  tags?: string[]
  addon?: string
  routes?: string[]
}

export interface DeploymentUnit {
  name: string
  role: DeploymentUnitRole
  /** Deploy target: serverless (CF Worker / Lambda) or server (container) */
  target: 'serverless' | 'server'
  /**
   * The runtime tier this unit must fit (`edge`, `serverless`). Absent means the
   * provider's default. Not
   * consulted for `target: 'server'` units, which may use anything.
   */
  runtime?: 'edge' | 'serverless' | 'server'
  /** Functions bundled in this unit (for function/workflow-step units) */
  functionIds: string[]
  services: ServiceRequirement[]
  /** Other unit names this unit calls via RPC / service bindings */
  dependsOn: string[]
  /**
   * The `deploy.grouping` rule that put these functions together. Absent when
   * the unit came from the fallback — one unit per function, or the single
   * `app` unit under `strategy: 'single'`.
   */
  groupedBy?: GroupingRule
  /**
   * The services that named this unit under `deploy.grouping.strategy:
   * 'services'` — the set left after the ones every unit builds regardless.
   * Absent under every other strategy. Recorded because `services` below is
   * keyed by capability and so cannot tell two different service sets apart.
   */
  servicesKey?: string[]
  /**
   * Services in `deploy.serverlessIncompatible` that forced `target: 'server'`.
   * Absent when the target came from a function's own `deploy` flag or from
   * `defaultTarget`, so its presence is what distinguishes a chosen target
   * from a crossed one.
   */
  targetForcedBy?: string[]
  /**
   * RPC name -> unit name, for calls whose target unit cannot be derived from
   * the RPC name itself. A namespaced addon RPC (`console:runSecurityAudit`)
   * is served by a unit named after the addon, not after the function.
   */
  dispatch?: Record<string, string>
  /** What runtime handlers this unit needs to export */
  handlers: DeploymentHandler[]
  tags: string[]
  /**
   * Agents named by a `runAgent`/`rpc.agent.run` call in one of this unit's
   * function bodies. The lookup is in-process, so the agent has to be
   * registered here as well as in its own agent unit.
   */
  invokedAgents?: string[]
  /**
   * Workflows a function in this unit starts by literal name with
   * `rpc.startWorkflow(...)`, when the unit is not already a full
   * workflow-state unit. With workflow queues, per-unit codegen bundles only
   * their meta: a queued start creates the run from it and hands the run to
   * the workflow's orchestrator unit, which holds the registration. Without
   * them the start runs inline, so the whole workflow is bundled.
   */
  startedWorkflows?: string[]
  /** SHA-256 of final bundled artifact (set by build pipeline) */
  bundleHash?: string
  /** Final bundle size in bytes (set by build pipeline) */
  bundleSizeBytes?: number
  /** SHA-256 of sorted exact dependency map (set by build pipeline) */
  exactDependenciesHash?: string
  /** Top-level exact runtime dependency versions for this unit (set by build pipeline) */
  exactDependencies?: Record<string, string>
  /** Top-level exact optional runtime dependency versions for this unit (set by build pipeline) */
  exactOptionalDependencies?: Record<string, string>
}

export interface QueueDefinition {
  name: string
  consumerUnit: string
  consumerFunctionId: string
}

export interface ScheduledTaskDefinition {
  name: string
  schedule: string
  unitName: string
  functionId: string
}

export interface ChannelDefinition {
  name: string
  route: string
  unitName: string
  functionIds: string[]
}

/**
 * A `wireMessaging` the deployment serves. Only messaging webhooks have one: a
 * websocket messaging rides a channel the provider would have to host, and a
 * listener opens its connection outward from a long-lived process, so neither
 * maps onto a unit's route table.
 */
export interface MessagingDefinition {
  name: string
  type: 'webhook'
  route: string
  unitName: string
  /** The function the handler runs per inbound message. */
  functionId: string
}

export interface AgentDefinition {
  name: string
  unitName: string
  toolFunctionIds: string[]
  subAgentNames: string[]
  model: string
}

export interface MCPEndpointDefinition {
  unitName: string
  toolFunctionIds: string[]
  resourceFunctionIds: string[]
  promptFunctionIds: string[]
}

export interface WorkflowStepDefinition {
  name: string
  inline: boolean
  functionId?: string
  unitName?: string
}

export interface WorkflowDefinition {
  name: string
  pikkuFuncId: string
  orchestratorUnit: string
  steps: WorkflowStepDefinition[]
}

export interface SecretDeclaration {
  secretId: string
  displayName: string
  description?: string
  /** Hosts this secret may be sent to. Absent means unrestricted. */
  allowedHosts?: string[]
  /** True when some code reads this secret with a statically resolvable key. */
  read?: boolean
}

/** Secret reads whose key the inspector could not resolve, as `file:line:source`. */
export type UnresolvedSecretRead = string

/** A `wireAddon` instance the app exempted from secret or credential scoping. */
export interface UnscopedAddon {
  namespace: string
  package: string
  /** The app's stated reason, from `wireAddon({ globalSecrets | globalCredentials })`. */
  reason: string
}

/** A `wireAddon` instance the app lent named secrets or credentials it never declared. */
export interface GrantedAddon {
  namespace: string
  package: string
  /**
   * The names the addon may now read, as the addon reads them — grants and
   * override keys alike, since scoping is checked before an override renames.
   */
  granted: string[]
}

export interface VariableDeclaration {
  variableId: string
  displayName: string
  description?: string
}

export interface DeploymentManifest {
  projectId: string
  manifestVersion: 1
  units: DeploymentUnit[]
  queues: QueueDefinition[]
  scheduledTasks: ScheduledTaskDefinition[]
  channels: ChannelDefinition[]
  messaging: MessagingDefinition[]
  agents: AgentDefinition[]
  mcpEndpoints: MCPEndpointDefinition[]
  workflows: WorkflowDefinition[]
  secrets: SecretDeclaration[]
  /**
   * Reads with a non-literal key. A deployment can only narrow a unit's secret
   * scope to the declared set when this is empty.
   */
  unresolvedSecretReads: UnresolvedSecretRead[]
  /**
   * Addon instances exempted from secret scoping. Every other addon reads only
   * the secrets it declared, so this is the full list of packages that can
   * reach a secret the app never named for them.
   */
  unscopedSecretAddons: UnscopedAddon[]
  /**
   * Addon instances exempted from credential scoping. Every other addon reaches
   * only the credentials it declared, and none can enumerate the app's users.
   */
  unscopedCredentialAddons: UnscopedAddon[]
  /**
   * Addon instances lent named secrets on top of the ones they declared. The
   * other half of the same waiver as `unscopedSecretAddons` — narrower, because
   * the app named the set — so between them a deployment sees every secret an
   * addon can reach that it did not declare for itself.
   */
  grantedSecretAddons: GrantedAddon[]
  /** Addon instances lent named credentials on top of the ones they declared. */
  grantedCredentialAddons: GrantedAddon[]
  variables: VariableDeclaration[]
}
