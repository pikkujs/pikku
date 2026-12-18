import type { WorkflowQueueConfig } from '@pikku/core/workflow'

/**
 * Serialized types for workflow graphs
 * These are extracted by the inspector and stored as JSON
 * Can be created from code (pikkuWorkflowGraph) or UI
 */

/**
 * Reference to data from another node or trigger
 */
export interface DataRef {
  /** Source: 'trigger' for trigger input, or node ID for node output */
  $ref: string
  /** Optional path into the data (dot notation: 'body.orderId') */
  path?: string
}

/**
 * Check if value is a DataRef
 */
export const isDataRef = (value: unknown): value is DataRef =>
  typeof value === 'object' &&
  value !== null &&
  '$ref' in value &&
  typeof (value as DataRef).$ref === 'string'

/**
 * Reference to a context/state variable
 */
export interface StateRef {
  /** Context variable name */
  $state: string
  /** Optional path into the value (dot notation for nested objects) */
  path?: string
}

/**
 * Check if value is a StateRef
 */
export const isStateRef = (value: unknown): value is StateRef =>
  typeof value === 'object' &&
  value !== null &&
  '$state' in value &&
  typeof (value as StateRef).$state === 'string'

/**
 * Helper functions for building input mappings
 */
export const ref = (nodeId: string, path?: string): DataRef => ({
  $ref: nodeId,
  path,
})
export const state = (name: string, path?: string): StateRef => ({
  $state: name,
  path,
})

/**
 * Condition for branching
 */
export interface BranchCondition {
  /** Expression to evaluate (uses node output references) */
  expression: string
  /** Target node(s) if condition is true */
  target: string | string[]
}

/**
 * Next node configuration
 */
export type SerializedNext =
  | string // Single next node
  | string[] // Parallel execution
  | {
      /** Conditions evaluated in order, first match wins */
      conditions: BranchCondition[]
      /** Default target if no conditions match */
      default?: string | string[]
    }
  // Key-based branching: the running node picks a key via `graph.branch(key)`,
  // routing to `next[key]`. Keys are branch/output identifiers, not predicates.
  | Record<string, string | string[]>

/**
 * Node execution options
 */
export interface NodeOptions {
  /** Number of retry attempts on failure */
  retries?: number
  /** Delay between retries (e.g., '1s', '5s', or a number of milliseconds) */
  retryDelay?: string | number
  /** Timeout for node execution (e.g., '30s', '5m') */
  timeout?: string
}

/**
 * Flow node types for control flow (no RPC call)
 */
export type FlowType =
  | 'sleep'
  | 'suspend'
  | 'milestone'
  | 'approval'
  | 'branch'
  | 'parallel'
  | 'fanout'
  | 'switch'
  | 'filter'
  | 'arrayPredicate'
  | 'return'
  | 'cancel'
  | 'set'

// Import and re-export context types from core
import type {
  ContextVariable,
  ScenarioStepPhase,
  WorkflowContext,
  WorkflowPlannedStep,
} from '@pikku/core/workflow'

export type { ContextVariable, WorkflowContext }

/**
 * Base node properties shared by all node types
 */
interface BaseNode {
  /** Node ID */
  nodeId: string
  /** Step name/description */
  stepName?: string
  /** Next node(s) - simple, parallel, or conditional */
  next?: SerializedNext
  /** What to do when this node fails: run these nodes, or 'ignore' to carry on. */
  recover?: string | string[] | 'ignore'
  /** Leave this node out of the saga unwind. */
  compensate?: false
  /** Execution options */
  options?: NodeOptions
  /** Free-text node documentation. Non-semantic — excluded from graphHash. */
  notes?: string
}

/**
 * Function node - calls an RPC
 */
/** How the per-item instances of a `forEach` node run */
export type ForEachMode = 'parallel' | 'sequential'

export interface FunctionNode extends BaseNode {
  /** RPC function name */
  rpcName: string
  /** Input mapping - values can be literals or DataRefs */
  input?: Record<string, unknown | DataRef>
  /**
   * Run this node once per element of the referenced array. The node's own
   * result becomes the ordered array of per-item results.
   */
  forEach?: DataRef
  /** How the per-item instances run. Defaults to 'parallel'. */
  mode?: ForEachMode
  /** Output variable name for storing result */
  outputVar?: string
  /** Hash of nodeId + RPC input/output schemas for version detection */
  stepHash?: string
  /** Scenario virtual user name this step runs as (workflow.do {virtualUser: virtualUsers.x}) */
  virtualUser?: string
  /** True for workflow.expectEventually polling steps (scenarios) */
  expectEventually?: boolean
  /** Gherkin-style phase for a declared scenario step (scenario.given/when/then) */
  scenarioStepPhase?: ScenarioStepPhase
}

/**
 * Flow node - control flow only, no RPC call
 */
export interface FlowNode extends BaseNode {
  /** Flow type */
  flow: FlowType
  /** Flow-specific properties */
  [key: string]: unknown
}

/**
 * Serialized graph node - either a function node or flow node
 */
export type SerializedGraphNode = FunctionNode | FlowNode

/**
 * Type guard for function nodes
 */
export const isFunctionNode = (
  node: SerializedGraphNode
): node is FunctionNode => 'rpcName' in node

/**
 * Type guard for flow nodes
 */
export const isFlowNode = (node: SerializedGraphNode): node is FlowNode =>
  'flow' in node

/**
 * Workflow source type
 * - 'dsl': Pure DSL workflow (pikkuWorkflowFunc) - can be round-tripped to code
 * - 'graph': Graph-based workflow (pikkuWorkflowGraph)
 * - 'scenario': Scenario (pikkuScenario) - a workflow whose steps run as virtual users
 */
export type WorkflowSourceType = 'dsl' | 'graph' | 'scenario'

/**
 * Serialized workflow graph - the canonical JSON format
 */
export interface SerializedWorkflowGraph {
  /** Workflow name */
  name: string
  /** Pikku function name (for runtime registration) */
  pikkuFuncId: string
  /** Source type: 'dsl' for pikkuWorkflowFunc, 'graph' for pikkuWorkflowGraph */
  source: WorkflowSourceType
  /** True for a scenario, so meta readers can tell it from a real workflow */
  scenario?: boolean
  /** Optional short display name */
  title?: string
  /** Optional description */
  description?: string
  /** Tags for organization */
  tags?: string[]
  /** Whether the workflow is exposed over the generated routes, when declared */
  expose?: boolean
  /** Whether the workflow's routes require a session, when declared */
  auth?: boolean
  /** Worker settings for this workflow's orchestrator queue. */
  queue?: WorkflowQueueConfig
  /** Virtual user names a scenario's steps run as */
  virtualUsers?: string[]
  /** Why a scenario is held out of a default run, stated where it is declared */
  skip?: string
  /** If true, workflow always executes inline without queues */
  inline?: boolean
  /** Workflow context/state variables (from Zod schema) */
  context?: WorkflowContext
  /** Serialized nodes */
  nodes: Record<string, SerializedGraphNode>
  /** Graph-level free-text notes (e.g. imported sticky notes). Non-semantic — excluded from graphHash. */
  notes?: string[]
  /** Entry node(s) - first nodes to execute */
  entryNodeIds: string[]
  /** Hash of graph topology (nodes, edges, input mappings) */
  graphHash?: string
  /**
   * True when the exact executed step sequence is known up front: a loopless
   * DSL workflow with no branches/switches. Lets a UI render the run as a fixed
   * pipeline. Loops (fanout) → omitted; branchy-but-loopless → false.
   */
  deterministic?: boolean
  /**
   * Every named step the workflow can run, in source order — so a frontend can
   * render the step skeleton before the run starts. Populated for any loopless
   * DSL workflow (a branchy one lists all possible steps); omitted when the step
   * count is runtime-dependent (any fanout).
   */
  plannedSteps?: WorkflowPlannedStep[]
  /** Wire entry points (HTTP, channel, queue, etc.) that trigger this workflow */
  wires?: WorkflowWires
}

export interface WorkflowWires {
  http?: Array<{ route: string; method: string; startNode: string }>
  channel?: Array<{
    name: string
    route: string
    onConnect?: string
    onMessage?: string
    onDisconnect?: string
    onMessageRoute?: Record<string, string>
  }>
  queue?: Array<{ name: string; startNode: string }>
  cli?: Array<{ command: string; startNode: string }>
  mcp?: {
    tool?: Array<{ name: string; startNode: string }>
    prompt?: Array<{ name: string; startNode: string }>
    resource?: Array<{ uri: string; startNode: string }>
  }
  schedule?: Array<{ cron: string; startNode: string }>
  trigger?: Array<{ name: string; startNode: string }>
}

/**
 * All workflow graphs (serialized)
 */
export type SerializedWorkflowGraphs = Record<string, SerializedWorkflowGraph>
