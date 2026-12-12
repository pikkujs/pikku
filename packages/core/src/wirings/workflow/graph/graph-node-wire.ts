import type { PikkuWorkflowService } from '../pikku-workflow-service.js'
import type { GraphWireState, PikkuGraphWire } from './workflow-graph.types.js'

export const RECOVERING_FROM_STATE_PREFIX = 'recoveringFrom:'

/** Which node instance of which graph a step is running. */
export interface GraphNodeRef {
  graphName: string
  nodeId: string
  instanceKey: string
}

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
    getState: () => host.getRunState(runId),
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
