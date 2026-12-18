/**
 * This provides the structure needed for typescript to be aware of RPCs and their return types
 */

declare namespace __PikkuCustomTypes {
  /**
   * Custom types shared by every generated typed map.
   */

  export type ListMachinesInput = {
    projectId: string
  }
  export type ListMachinesOutput = {
    machines: {
      machineId: string
      name: string
      status: 'running' | 'stopped'
    }[]
  }
  export type MachineStatusInput = {
    machineId: string
  }
  export type MachineStatusOutput = {
    machineId: string
    name: string
    status: 'running' | 'stopped'
  }
  export type RestartMachineInput = {
    machineId: string
  }
  export type RestartMachineOutput = {
    restarted: boolean
  }
}
export type ListMachinesInput = __PikkuCustomTypes.ListMachinesInput
export type ListMachinesOutput = __PikkuCustomTypes.ListMachinesOutput
export type MachineStatusInput = __PikkuCustomTypes.MachineStatusInput
export type MachineStatusOutput = __PikkuCustomTypes.MachineStatusOutput
export type RestartMachineInput = __PikkuCustomTypes.RestartMachineInput
export type RestartMachineOutput = __PikkuCustomTypes.RestartMachineOutput

interface RPCHandler<I, O> {
  input: I
  output: O
}

export type RPCMap = {
  readonly listMachines: RPCHandler<ListMachinesInput, ListMachinesOutput>
  readonly machineStatus: RPCHandler<MachineStatusInput, MachineStatusOutput>
  readonly restartMachine: RPCHandler<RestartMachineInput, RestartMachineOutput>
}

// No addon packages, use RPCMap directly
export type FlattenedRPCMap = RPCMap

type IsAny<T> = 0 extends 1 & T ? true : false
type IsVoidishInput<T> =
  IsAny<T> extends true
    ? false
    : [T] extends [void | null | undefined]
      ? true
      : false

export type RPCInvoke = <Name extends keyof FlattenedRPCMap>(
  ...args: IsVoidishInput<FlattenedRPCMap[Name]['input']> extends true
    ? [name: Name]
    : [name: Name, data: FlattenedRPCMap[Name]['input']]
) => Promise<FlattenedRPCMap[Name]['output']>

export type RPCMesh = <Name extends keyof FlattenedRPCMap>(
  ...args: IsVoidishInput<FlattenedRPCMap[Name]['input']> extends true
    ? [name: Name]
    : [name: Name, data: FlattenedRPCMap[Name]['input']]
) => Promise<FlattenedRPCMap[Name]['output']>

import type { FlattenedWorkflowMap } from '../workflow/pikku-workflow-map.gen.d.js'

import type { AgentMap } from '../agent/pikku-agent-map.gen.d.js'

type FlattenedAgentMap = AgentMap

import type { PikkuRPC } from '@pikku/core/rpc'
import type { AgentInput } from '@pikku/core/agent'
import type { WorkflowRunWire } from '@pikku/core/workflow'

export type TypedStartWorkflow = <Name extends keyof FlattenedWorkflowMap>(
  name: Name,
  input: FlattenedWorkflowMap[Name]['input'],
  options?: { startNode?: string; wire?: WorkflowRunWire }
) => Promise<{ runId: string }>

export type TypedRunWorkflow = <Name extends keyof FlattenedWorkflowMap>(
  name: Name,
  input: FlattenedWorkflowMap[Name]['input']
) => Promise<FlattenedWorkflowMap[Name]['output']>

export type TypedWorkflowStatus = (
  workflowName: string,
  runId: string
) => Promise<{
  id: string
  status:
    | 'running'
    | 'suspended'
    | 'completed'
    | 'failed'
    | 'cancelled'
    | 'compensating'
    | 'compensated'
    | 'compensation_failed'
  output?: unknown
  error?: { message?: string }
}>

/** A tool call waiting for the user's approval, as `run` and `approve` return it. */
export type AgentPendingApproval = {
  toolCallId: string
  toolName: string
  args: unknown
  reason?: string
  runId: string
}

/**
 * What `agent.run` and `agent.approve` resolve to. A run that stopped for approval has
 * `status: 'suspended'` and the calls waiting in `pendingApprovals`; answer them with
 * `approve` and the same `runId`.
 */
export type AgentRunResult<Output = unknown> = {
  runId: string
  result: Output
  usage: { inputTokens: number; outputTokens: number }
} & (
  | { status?: undefined; pendingApprovals?: undefined }
  | { status: 'suspended'; pendingApprovals: AgentPendingApproval[] }
)

/** The body `agent.approve` sends: one decision per pending tool call of the run. */
export type AgentApproveInput = {
  runId: string
  approvals: { toolCallId: string; approved: boolean }[]
}

export type AgentName = [keyof FlattenedAgentMap] extends [never]
  ? string
  : keyof FlattenedAgentMap & string

export type AgentOutputOf<Name> = Name extends keyof FlattenedAgentMap
  ? FlattenedAgentMap[Name]['output']
  : unknown

export type TypedAgentRun = <Name extends AgentName>(
  name: Name,
  input: AgentInput
) => Promise<AgentRunResult<AgentOutputOf<Name>>>

export type TypedAgentApprove = <Name extends AgentName>(
  name: Name,
  input: AgentApproveInput
) => Promise<AgentRunResult<AgentOutputOf<Name>>>

type TypedAgentStream = <Name extends AgentName>(
  name: Name,
  input: AgentInput,
  options?: { requiresToolApproval?: 'all' | 'explicit' | false }
) => Promise<void>

export type TypedPikkuRPC = PikkuRPC<
  RPCInvoke,
  RPCMesh,
  TypedStartWorkflow,
  TypedAgentRun,
  TypedAgentStream
>
