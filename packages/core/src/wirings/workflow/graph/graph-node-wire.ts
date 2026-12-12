import type { PikkuWorkflowService } from '../pikku-workflow-service.js'
import { NO_COMPENSATE_STATE_PREFIX } from '../workflow-constants.js'
import type { GraphWireState, PikkuGraphWire } from './workflow-graph.types.js'

export const RECOVERING_FROM_STATE_PREFIX = 'recoveringFrom:'

/** Which node instance of which graph a step is running. */
export interface GraphNodeRef {
  graphName: string
  nodeId: string
  instanceKey: string
}

const INTERNAL_STATE_PREFIXES = [
  RECOVERING_FROM_STATE_PREFIX,
  NO_COMPENSATE_STATE_PREFIX,
  '__graph:',
]

const userState = (state: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(state).filter(
      ([name]) => !INTERNAL_STATE_PREFIXES.some((p) => name.startsWith(p))
    )
  )

type GraphNodeHost = Pick<
  PikkuWorkflowService,
  'updateRunState' | 'getRunState' | 'setBranchTaken'
>

export interface GraphNodeWire {
  graph: PikkuGraphWire
  /** Persists the branch the node chose, once its result is in hand. */
  recordBranch: (stepId: string) => Promise<void>
}

export const buildGraphNodeWire = async (
  host: GraphNodeHost,
  runId: string,
  ref: GraphNodeRef
): Promise<GraphNodeWire> => {
  const wireState: GraphWireState = {}
  const graph: PikkuGraphWire = {
    runId,
    graphName: ref.graphName,
    nodeId: ref.nodeId,
    branch: (key: string) => {
      wireState.branchKey = key
    },
    setState: (name: string, value: unknown) =>
      host.updateRunState(runId, name, value),
    getState: async () => userState(await host.getRunState(runId)),
    recoveringFrom: (await host.getRunState(runId))[
      `${RECOVERING_FROM_STATE_PREFIX}${ref.instanceKey}`
    ] as PikkuGraphWire['recoveringFrom'],
  }
  return {
    graph,
    recordBranch: async (stepId) => {
      if (wireState.branchKey) {
        await host.setBranchTaken(stepId, wireState.branchKey)
      }
    },
  }
}
