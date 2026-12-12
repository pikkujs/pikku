import type { PikkuWorkflowService } from '../pikku-workflow-service.js'
import type { PikkuRPC } from '../../rpc/rpc-types.js'
import { RPCNotFoundError } from '../../rpc/rpc-runner.js'
import type {
  WorkflowRun,
  WorkflowRunWire,
  WorkflowRuntimeMeta,
  WorkflowStatus,
} from '../workflow.types.js'
import {
  WorkflowAsyncException,
  WorkflowSuspendedException,
} from '../workflow-errors.js'
import {
  isControlFlow,
  mostSignificantError,
  settleAll,
} from '../workflow-control-flow.js'
import { assertGraphSession } from '../workflow-graph-session.js'
import { prepareFire } from './graph-fire.js'
import {
  areDependenciesSatisfied,
  planGraphTransitions,
  remapBranchKeys,
  splitFailures,
  validateGraphReferences,
  type GraphFireInstruction,
} from './graph-plan.js'
import {
  createGraphResultReader,
  resolveGraphNodeInput,
  type GraphResultReader,
} from './graph-reader.js'

/** Where a run keeps the entry node it was started at. */
export const GRAPH_START_NODE_STATE = '__graph:startNode'

/** What `walkGraph` answers when it has already ended the run itself. */
export const RUN_ENDED = Symbol('run ended')

export interface GraphWalkDeps {
  service: PikkuWorkflowService
  rpcService: PikkuRPC
  /** The run's status if something has ended it, finishing any unwind that waited on this pass. */
  settleIfStopped: () => Promise<WorkflowStatus | undefined>
  failOrUnwind: (error: Error) => Promise<unknown>
}

type Instance = { stepName: string; status: string; fromStepName?: string }

const failureOf = (code: string, message: string, cause?: unknown) =>
  Object.assign(new Error(message, { cause }), { code })

/** Checks a graph can be started as asked, and answers the entry nodes it starts at. */
export const validateGraphStart = async (
  name: string,
  meta: WorkflowRuntimeMeta,
  wire: WorkflowRunWire,
  startNode?: string
): Promise<string[]> => {
  if (!meta.nodes) throw new Error(`Workflow graph '${name}' not found`)
  await assertGraphSession(meta, wire)
  const declared = meta.entryNodeIds ?? []
  if (startNode && !declared.includes(startNode)) {
    throw new Error(
      `Workflow graph '${name}': '${startNode}' is not an entry node`
    )
  }
  const entryNodes = startNode ? [startNode] : declared
  validateGraphReferences(name, meta.nodes, entryNodes)
  if (entryNodes.length === 0) {
    throw new Error(
      `Workflow graph '${name}': no entry nodes found in meta or startNode`
    )
  }
  const nodes = meta.nodes
  if (
    !entryNodes.some(
      (id) => nodes[id] && areDependenciesSatisfied(nodes[id], new Set())
    )
  ) {
    throw new Error(
      `Workflow graph '${name}': no entry nodes have satisfied dependencies`
    )
  }
  if (!meta.graphHash) {
    throw new Error(`Workflow graph '${name}': missing graphHash in meta`)
  }
  return entryNodes
}

/**
 * One pass over a graph run. Instance state is rebuilt in memory as memoised
 * steps resolve, the planner decides what fires in each wave, and every
 * instance goes through the step engine under its planner key, so a replayed
 * pass finds its finished nodes already done.
 */
export const walkGraph = async (
  deps: GraphWalkDeps,
  run: WorkflowRun,
  meta: WorkflowRuntimeMeta
): Promise<unknown> => {
  const { service, rpcService } = deps
  const runId = run.id
  const graphName = run.workflow
  const nodes = meta.nodes
  if (!nodes) throw new Error(`Workflow graph meta '${graphName}' not found`)
  const startNode = (await service.getRunState(runId))[
    GRAPH_START_NODE_STATE
  ] as string | undefined
  const entryNodeIds = startNode ? [startNode] : (meta.entryNodeIds ?? [])
  validateGraphReferences(graphName, nodes, entryNodeIds)

  const instances: Instance[] = []
  const results = new Map<string, unknown>()
  const failures = new Map<string, unknown>()
  const fetchResults = async (keys: string[]) =>
    Object.fromEntries(
      keys.filter((k) => results.has(k)).map((k) => [k, results.get(k)])
    )

  const endRun = async (error: Error): Promise<typeof RUN_ENDED> => {
    if (!(await deps.settleIfStopped())) await deps.failOrUnwind(error)
    return RUN_ENDED
  }

  for (;;) {
    await service.throwIfRunStopped(runId)

    let unrecovered: string[]
    let reader: GraphResultReader
    let plan: ReturnType<typeof planGraphTransitions>
    try {
      const split = splitFailures([...failures.keys()], nodes, graphName)
      unrecovered = split.unrecovered
      const { branchKeys } = await service.getCompletedGraphState(runId)
      reader = await createGraphResultReader(
        fetchResults,
        graphName,
        nodes,
        run.input,
        instances
      )
      plan = planGraphTransitions(
        nodes,
        instances,
        remapBranchKeys(branchKeys, nodes, graphName),
        entryNodeIds,
        graphName,
        reader.fanoutWidths,
        split.recovered
      )
    } catch (error) {
      return endRun(
        Object.assign(error as Error, { code: 'GRAPH_NODE_FAILED' })
      )
    }
    if (unrecovered.length > 0) {
      const failed = unrecovered[0]!
      return endRun(
        failureOf(
          'GRAPH_NODE_FAILED',
          `Graph node '${failed}' failed after exhausting retries`,
          failures.get(failed)
        )
      )
    }

    if (plan.toFire.length === 0) {
      if (plan.hasInFlight) {
        const pending = instances.find((i) => i.status === 'scheduled')
        throw new WorkflowAsyncException(runId, pending?.stepName ?? graphName)
      }
      if (plan.blockedNodes.length > 0) {
        return endRun(
          failureOf(
            'GRAPH_NODE_BLOCKED',
            `Workflow graph '${graphName}': ${plan.blockedNodes
              .map((id) => `'${id}'`)
              .join(
                ', '
              )} can never run, because what it waits on did not complete`
          )
        )
      }
      return undefined
    }

    const fireOne = async (fire: GraphFireInstruction) => {
      const node = nodes[fire.logical]!
      const isEntry =
        fire.fromStepName === undefined &&
        fire.recoveringFrom === undefined &&
        fire.itemIndex === undefined
      const data =
        isEntry && Object.keys(node.input ?? {}).length === 0
          ? run.input
          : await resolveGraphNodeInput(
              reader,
              node,
              fire.logical,
              run.input,
              fire.itemIndex
            )
      await prepareFire(service, runId, fire, node)
      return service.graphStep(runId, rpcService, {
        stepName: fire.instanceKey,
        rpcName: node.rpcName,
        data,
        options: {
          retries: node.retries,
          retryDelay: node.retryDelay,
          compensate: node.compensate === false ? false : undefined,
        },
        explicitName: true,
        fromStepName: fire.fromStepName,
        graphNode: {
          graphName,
          nodeId: fire.logical,
          instanceKey: fire.instanceKey,
        },
      })
    }

    const wave = plan.toFire.map((fire) => {
      const instance: Instance = {
        stepName: fire.instanceKey,
        status: 'scheduled',
        fromStepName: fire.fromStepName,
      }
      instances.push(instance)
      return { fire, instance }
    })
    const settled = await settleAll(wave.map(({ fire }) => fireOne(fire)))

    const interruptions: unknown[] = []
    settled.forEach((outcome, index) => {
      const { fire, instance } = wave[index]!
      if (outcome.status === 'fulfilled') {
        instance.status = 'succeeded'
        results.set(fire.instanceKey, outcome.value)
        return
      }
      const error = outcome.reason
      if (error instanceof RPCNotFoundError) {
        interruptions.push(
          new WorkflowSuspendedException(
            runId,
            `RPC '${nodes[fire.logical]?.rpcName}' not found. Deploy the missing function and resume.`,
            'RPC_NOT_FOUND'
          )
        )
      } else if (!isControlFlow(error)) {
        instance.status = 'failed'
        failures.set(fire.instanceKey, error)
      } else {
        interruptions.push(error)
      }
    })
    const stopping = interruptions.filter(
      (error) => !(error instanceof WorkflowAsyncException)
    )
    if (stopping.length > 0) throw mostSignificantError(stopping)
  }
}
