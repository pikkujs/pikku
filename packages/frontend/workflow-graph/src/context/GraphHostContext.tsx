import React, { createContext, useContext } from 'react'

export type WorkflowStepStatus =
  | 'pending'
  | 'scheduled'
  | 'running'
  | 'succeeded'
  | 'completed'
  | 'failed'
  | 'suspended'
  | 'cancelled'
  | 'compensating'
  | 'compensated'
  | 'compensation_failed'

export interface WorkflowGraphStepState {
  status?: WorkflowStepStatus | string
  /** A readable name for the step. On a `<step>:compensate` row it names
   *  the undo, as in "Undone: Refund the card". */
  label?: string
  [key: string]: unknown
}

/** How far a step's undo got. */
export type WorkflowUndoStatus =
  'compensating' | 'compensated' | 'compensation_failed'

export interface WorkflowGraphUndoState {
  status: WorkflowUndoStatus
  label?: string
}

/** The suffix of the run row that undoes a step: `<step>:compensate`. */
export const COMPENSATE_SUFFIX = ':compensate'

const UNDO_STATUS: Record<string, WorkflowUndoStatus> = {
  pending: 'compensating',
  scheduled: 'compensating',
  running: 'compensating',
  suspended: 'compensating',
  compensating: 'compensating',
  succeeded: 'compensated',
  completed: 'compensated',
  compensated: 'compensated',
  failed: 'compensation_failed',
  compensation_failed: 'compensation_failed',
}

/** The undo of one step, read from its `<step>:compensate` row in the run. */
export const undoStateOf = (
  run: WorkflowGraphRun | null | undefined,
  nodeId: string
): WorkflowGraphUndoState | null => {
  const row = run?.stepStates.get(`${nodeId}${COMPENSATE_SUFFIX}`)
  const status = row && UNDO_STATUS[String(row.status)]
  return status ? { status, label: row.label } : null
}

export interface WorkflowGraphRun {
  /** Identifies the run whose state the nodes paint; null renders the graph unpainted. */
  runId: string | null
  /** Keyed by step name. A step's undo is a row of its own,
   *  `<step>:compensate`, holding the status of that undo step. */
  stepStates: Map<string, WorkflowGraphStepState>
  status?: string
  /** The wire the run was triggered from; wiring nodes light up the matching one. */
  wire?: { type: string; id?: string }
}

export interface WorkflowGraphHost {
  openFunction?: (functionName: string, metadata?: any) => void
  openChannel?: (channelId: string, metadata?: any) => void
  openWorkflowStep?: (stepId: string, stepType: string, metadata?: any) => void
  focusedNodeId?: string | null
  referencedNodeId?: string | null
  getFunctionMeta?: (functionName: string) => any
  run?: WorkflowGraphRun | null
}

const GraphHostContext = createContext<WorkflowGraphHost>({})

export const GraphHostProvider: React.FC<{
  host: WorkflowGraphHost
  children: React.ReactNode
}> = ({ host, children }) => (
  <GraphHostContext.Provider value={host}>{children}</GraphHostContext.Provider>
)

export const useGraphHost = (): WorkflowGraphHost =>
  useContext(GraphHostContext)

const noop = () => {}

export const useGraphActions = () => {
  const host = useGraphHost()
  return {
    openFunction: host.openFunction ?? noop,
    openChannel: host.openChannel ?? noop,
    openWorkflowStep: host.openWorkflowStep ?? noop,
  }
}

export const useGraphHighlight = () => {
  const host = useGraphHost()
  if (host.focusedNodeId === undefined && host.referencedNodeId === undefined) {
    return null
  }
  return {
    focusedNodeId: host.focusedNodeId ?? null,
    referencedNodeId: host.referencedNodeId ?? null,
  }
}

export const useGraphRun = (): WorkflowGraphRun | null =>
  useGraphHost().run ?? null

export const useGraphFunctionMeta = (functionName: string) => {
  const host = useGraphHost()
  return { data: host.getFunctionMeta?.(functionName) ?? null }
}
