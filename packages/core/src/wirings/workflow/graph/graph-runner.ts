import type { PikkuWorkflowService } from '../pikku-workflow-service.js'
import {
  WorkflowAsyncException,
  WorkflowCancelledException,
  WorkflowSuspendedException,
} from '../workflow-errors.js'
import { runInlineRetryLoop } from '../workflow-step-retry.js'
import {
  DEFAULT_STEP_RETRIES,
  NO_COMPENSATE_STATE_PREFIX,
  isRunStopped,
} from '../workflow-constants.js'
import { childRunFailure } from '../workflow-compensation.js'
import { runningStepLease } from '../workflow-step-lease.js'
import type { GraphWireState, PikkuGraphWire } from './workflow-graph.types.js'
import { pikkuState, getSingletonServices } from '../../../pikku-state.js'
import type {
  StepState,
  WorkflowRuntimeMeta,
  WorkflowRunWire,
} from '../workflow.types.js'
import { RPCNotFoundError } from '../../rpc/rpc-runner.js'
import { runTraceWire } from '../workflow-run-trace.js'
import {
  assertGraphSession,
  assertRunSessionStore,
} from '../workflow-graph-session.js'

import {
  areDependenciesSatisfied,
  fanoutInstanceKey,
  planGraphTransitions,
  recoversFailure,
  remapBranchKeys,
  splitFanoutInstance,
  remapStepNamesToNodeIds,
  splitFailures,
  validateGraphReferences,
  type GraphFireInstruction,
} from './graph-plan.js'
import {
  IGNORED_REFS,
  forEachSource,
  resolveForEachItems,
  resolveSerializedInput,
  extractReferencedNodeIds,
} from './graph-input.js'

export class ChildWorkflowStartedException extends Error {
  name = 'ChildWorkflowStartedException'
  constructor(
    public parentRunId: string,
    public stepId: string,
    public childRunId: string
  ) {
    super(`Child workflow started: ${childRunId}`)
  }
}

function getWorkflowMeta(name: string): WorkflowRuntimeMeta | undefined {
  const rootMeta = pikkuState(null, 'workflows', 'meta')
  if (rootMeta[name]) return rootMeta[name]

  const colonIndex = name.indexOf(':')
  if (colonIndex !== -1) {
    const namespace = name.substring(0, colonIndex)
    const localName = name.substring(colonIndex + 1)
    const addons = pikkuState(null, 'addons', 'packages')
    const pkgConfig = addons?.get(namespace)
    if (pkgConfig) {
      const addonMeta = pikkuState(pkgConfig.package, 'workflows', 'meta')
      if (addonMeta?.[localName]) return addonMeta[localName]
    }
  }

  return undefined
}

interface GraphResultReader {
  /** Per-item source arrays, keyed by fanned node id, for every ready fanout. */
  fanoutItems: Record<string, unknown[]>
  fanoutWidths: Record<string, number>
  /** Reads node results, aggregating a fanned node into its ordered item array. */
  read: (nodeIds: string[]) => Promise<Record<string, any>>
}

async function createGraphResultReader(
  workflowService: PikkuWorkflowService,
  runId: string,
  graphName: string,
  nodes: Record<string, any>,
  triggerInput: any,
  instances: Array<{ stepName: string; status: string }>
): Promise<GraphResultReader> {
  const succeeded = new Set(
    instances.filter((i) => i.status === 'succeeded').map((i) => i.stepName)
  )
  const fanoutItems: Record<string, unknown[]> = {}
  const fanoutWidths: Record<string, number> = {}
  const resultCache = new Map<string, any>()
  const resolving = new Set<string>()

  const readResult = async (nodeId: string): Promise<any> => {
    if (nodeId === 'trigger') return triggerInput
    if (resultCache.has(nodeId)) return resultCache.get(nodeId)
    if (resolving.has(nodeId)) return undefined
    resolving.add(nodeId)
    try {
      let value: any
      if (nodes[nodeId]?.forEach) {
        const items = await readFanoutItems(nodeId)
        if (items === undefined) return undefined
        const keys = items.map((_, index) => fanoutInstanceKey(nodeId, index))
        if (keys.some((key) => !succeeded.has(key))) return undefined
        const fetched = keys.length
          ? await workflowService.getNodeResults(runId, keys)
          : {}
        value = keys.map((key) => fetched[key])
      } else {
        if (!succeeded.has(nodeId)) return undefined
        const fetched = await workflowService.getNodeResults(runId, [nodeId])
        value = fetched[nodeId]
      }
      resultCache.set(nodeId, value)
      return value
    } finally {
      resolving.delete(nodeId)
    }
  }

  const readFanoutItems = async (
    nodeId: string
  ): Promise<unknown[] | undefined> => {
    if (fanoutItems[nodeId]) return fanoutItems[nodeId]
    const node = nodes[nodeId]
    const source = forEachSource(node)
    if (!source) return undefined
    const sourceValue = await readResult(source.$ref)
    if (sourceValue === undefined) return undefined
    const items = resolveForEachItems(graphName, nodeId, node, {
      [source.$ref]: sourceValue,
    })
    fanoutItems[nodeId] = items
    fanoutWidths[nodeId] = items.length
    return items
  }

  for (const nodeId of Object.keys(nodes)) {
    if (nodes[nodeId]?.forEach) await readFanoutItems(nodeId)
  }

  return {
    fanoutItems,
    fanoutWidths,
    read: async (nodeIds: string[]) => {
      const results: Record<string, any> = {}
      for (const nodeId of nodeIds) {
        const value = await readResult(nodeId)
        if (value !== undefined) results[nodeId] = value
      }
      return results
    },
  }
}

async function failGraphRun(
  workflowService: PikkuWorkflowService,
  runId: string,
  failedNode: string,
  rpcService?: any
): Promise<void> {
  await failGraphRunWith(
    workflowService,
    runId,
    new Error(`Graph node '${failedNode}' failed after exhausting retries`),
    rpcService
  )
}

async function failGraphRunWith(
  workflowService: PikkuWorkflowService,
  runId: string,
  cause: Error,
  rpcService?: any
): Promise<void> {
  if (
    rpcService &&
    (await workflowService.settleStoppedRun(runId, rpcService))
  ) {
    return
  }
  const error = Object.assign(cause, { code: 'GRAPH_NODE_FAILED' })
  const run = await workflowService.getRun(runId)
  if (run && rpcService) {
    await workflowService.failOrUnwind(run, error, rpcService)
    return
  }
  await workflowService.updateRunStatus(runId, 'failed', undefined, {
    message: error.message,
    stack: error.stack ?? '',
    code: 'GRAPH_NODE_FAILED',
  })
  if (run) await workflowService.notifyChildWorkflowFailed(run, error)
}

const RECOVERING_FROM_STATE_PREFIX = 'recoveringFrom:'

async function prepareFire(
  workflowService: PikkuWorkflowService,
  runId: string,
  fire: GraphFireInstruction,
  node: { compensate?: unknown }
): Promise<void> {
  if (node.compensate === false) {
    await workflowService.updateRunState(
      runId,
      `${NO_COMPENSATE_STATE_PREFIX}${fire.instanceKey}`,
      true
    )
  }
  const from = fire.recoveringFrom
  if (!from) {
    await workflowService.updateRunState(
      runId,
      `${RECOVERING_FROM_STATE_PREFIX}${fire.instanceKey}`,
      null
    )
    return
  }
  const steps = await workflowService.getRunSteps(runId)
  const failed = steps.find((step) => step.stepName === from.stepName)
  await workflowService.updateRunState(
    runId,
    `${RECOVERING_FROM_STATE_PREFIX}${fire.instanceKey}`,
    { ...from, error: failed?.error ?? { message: 'step failed' } }
  )
  await workflowService.updateRunState(
    runId,
    `${NO_COMPENSATE_STATE_PREFIX}${from.stepName}`,
    true
  )
}

const graphStepOptions = (nodeConfig?: {
  retries?: number
  retryDelay?: string | number
}) => ({
  retries: nodeConfig?.retries ?? DEFAULT_STEP_RETRIES,
  retryDelay: nodeConfig?.retryDelay,
})

async function queueGraphNode(
  workflowService: PikkuWorkflowService,
  runId: string,
  _graphName: string,
  nodeId: string,
  rpcName: string,
  input: any,
  nodeConfig?: { retries?: number; retryDelay?: string | number },
  fromStepName?: string
): Promise<void> {
  const stepOptions = graphStepOptions(nodeConfig)
  await workflowService.insertStepState(
    runId,
    nodeId,
    rpcName,
    input,
    stepOptions,
    fromStepName
  )
  await workflowService.queueStepWorker(
    runId,
    nodeId,
    rpcName,
    input,
    stepOptions,
    fromStepName
  )
}

export async function continueGraph(
  workflowService: PikkuWorkflowService,
  runId: string,
  graphName: string,
  overrideMeta?: WorkflowRuntimeMeta,
  rpcService?: any
): Promise<void> {
  const meta = overrideMeta ?? getWorkflowMeta(graphName)
  if (!meta?.nodes) {
    throw new Error(`Workflow graph meta '${graphName}' not found`)
  }

  const nodes = meta.nodes
  validateGraphReferences(graphName, nodes, meta.entryNodeIds ?? [])

  const {
    completedNodeIds: rawCompleted,
    failedNodeIds: rawFailed,
    branchKeys: branchByStep,
  } = await workflowService.getCompletedGraphState(runId)
  remapStepNamesToNodeIds(rawCompleted, nodes, graphName)
  remapBranchKeys(branchByStep, nodes, graphName)
  const { recovered, unrecovered } = splitFailures(rawFailed, nodes, graphName)

  if (unrecovered.length > 0) {
    await failGraphRun(workflowService, runId, unrecovered[0]!, rpcService)
    return
  }

  const currentRun = await workflowService.getRun(runId)
  if (
    currentRun?.status === 'suspended' ||
    (currentRun && isRunStopped(currentRun.status))
  ) {
    return
  }

  const instances = await workflowService.getStepInstances(runId)
  const triggerInput = currentRun?.input
  const reader = await createGraphResultReader(
    workflowService,
    runId,
    graphName,
    nodes,
    triggerInput,
    instances
  )
  const plan = planGraphTransitions(
    nodes,
    instances,
    branchByStep,
    meta.entryNodeIds ?? [],
    graphName,
    reader.fanoutWidths,
    recovered
  )

  const resolveNodeInput = async (logical: string, itemIndex?: number) => {
    const node = nodes[logical]
    const referencedNodeIds = extractReferencedNodeIds(node.input).filter(
      (id) => !IGNORED_REFS.has(id)
    )
    const fetchedResults = await reader.read(referencedNodeIds)
    const nodeResults: Record<string, any> = {
      trigger: triggerInput,
      ...fetchedResults,
    }
    if (itemIndex !== undefined) {
      nodeResults['$item'] = reader.fanoutItems[logical]?.[itemIndex]
    }
    return resolveSerializedInput(node.input, nodeResults)
  }

  // A node whose worker died is still `running`, so the plan counts it in
  // flight and would wait on it forever. Its step already exists: dispatching
  // it again is enough, and the claim makes that the next attempt.
  for (const instance of instances) {
    if (runningStepLease(instance) !== 'lapsed') continue
    const logical = remapStepNamesToNodeIds(
      [instance.stepName],
      nodes,
      graphName
    )[0]!
    const node = nodes[logical]
    if (!node?.rpcName) continue
    const itemIndex = splitFanoutInstance(instance.stepName)?.index
    await workflowService.queueStepWorker(
      runId,
      instance.stepName,
      node.rpcName,
      await resolveNodeInput(logical, itemIndex),
      graphStepOptions(node),
      instance.fromStepName
    )
  }

  if (plan.toFire.length === 0) {
    if (!plan.hasInFlight && !plan.blockedWaiting) {
      await workflowService.updateRunStatus(runId, 'completed')
    }
    return
  }

  for (const fire of plan.toFire) {
    const node = nodes[fire.logical]
    if (!node?.rpcName) continue

    const resolvedInput = await resolveNodeInput(fire.logical, fire.itemIndex)

    await prepareFire(workflowService, runId, fire, node)
    await queueGraphNode(
      workflowService,
      runId,
      graphName,
      fire.instanceKey,
      node.rpcName,
      resolvedInput,
      node,
      fire.fromStepName
    )
  }
}

async function invokeGraphNodeRpc(
  workflowService: PikkuWorkflowService,
  rpcService: any,
  runId: string,
  stepId: string,
  nodeId: string,
  instanceKey: string,
  rpcName: string,
  input: any,
  graphName: string
): Promise<any> {
  const wireState: GraphWireState = {}
  const graphWire: PikkuGraphWire = {
    runId,
    graphName,
    nodeId,
    branch: (key: string) => {
      wireState.branchKey = key
    },
    setState: (name: string, value: unknown) =>
      workflowService.updateRunState(runId, name, value),
    getState: () => workflowService.getRunState(runId),
    recoveringFrom: (await workflowService.getRunState(runId))[
      `${RECOVERING_FROM_STATE_PREFIX}${instanceKey}`
    ] as PikkuGraphWire['recoveringFrom'],
  }

  const owner = (await workflowService.getRunIdentity(runId))?.wire?.pikkuUserId
  assertRunSessionStore(owner)
  const result = await rpcService.rpcWithWire(rpcName, input, {
    ...runTraceWire(await workflowService.getRunTraceparent(runId), {
      runId,
      stepId,
    }),
    ...(owner ? { pikkuUserId: owner } : {}),
    graph: graphWire,
    workflow: workflowService.createWorkflowWire(graphName, runId, rpcService),
  })

  if (wireState.branchKey) {
    await workflowService.setBranchTaken(stepId, wireState.branchKey)
  }

  return result
}

export async function executeGraphStep(
  workflowService: PikkuWorkflowService,
  rpcService: any,
  runId: string,
  stepId: string,
  nodeId: string,
  rpcName: string,
  data: any,
  graphName: string,
  instanceKey: string = nodeId
): Promise<any> {
  try {
    let result: any

    const subWorkflowMeta = getWorkflowMeta(rpcName)
    const agentMeta = subWorkflowMeta
      ? undefined
      : pikkuState(null, 'agent', 'agentsMeta')[rpcName]
    if (subWorkflowMeta) {
      const parentWire = (await workflowService.getRunIdentity(runId))?.wire
      const childWire = {
        type: 'workflow',
        id: rpcName,
        parentRunId: runId,
        parentStepId: stepId,
        pikkuUserId: parentWire?.pikkuUserId,
        traceparent: await workflowService.getRunTraceparent(runId),
      }
      const shouldInline = !getSingletonServices()?.queueService
      const { runId: childRunId } = await workflowService.startWorkflow(
        rpcName,
        data,
        childWire,
        rpcService,
        { inline: shouldInline }
      )
      await workflowService.setStepChildRunId(stepId, childRunId)

      if (shouldInline) {
        const childRun = await workflowService.getRun(childRunId)
        const failure = childRun && childRunFailure(childRun)
        if (failure) throw failure
        result = childRun?.output
      } else {
        throw new ChildWorkflowStartedException(runId, stepId, childRunId)
      }
    } else if (agentMeta) {
      const agentRun = await rpcService.agent.run(rpcName, data)
      result = agentRun.result
    } else {
      result = await invokeGraphNodeRpc(
        workflowService,
        rpcService,
        runId,
        stepId,
        nodeId,
        instanceKey,
        rpcName,
        data,
        graphName
      )
    }

    return result
  } catch (error) {
    if (
      error instanceof WorkflowAsyncException ||
      error instanceof WorkflowSuspendedException
    ) {
      throw error
    }
    if (error instanceof ChildWorkflowStartedException) {
      throw error
    }
    if (error instanceof RPCNotFoundError) {
      await workflowService.updateRunStatus(runId, 'suspended', undefined, {
        message: `RPC '${rpcName}' not found. Deploy the missing function and resume.`,
        code: 'RPC_NOT_FOUND',
      })
      throw error
    }
    throw error
  }
}

export async function runFromMeta(
  workflowService: PikkuWorkflowService,
  runId: string,
  meta: WorkflowRuntimeMeta,
  _rpcService: any
): Promise<void> {
  await continueGraph(workflowService, runId, meta.name, meta, _rpcService)
}

async function executeGraphNodeInline(
  workflowService: PikkuWorkflowService,
  rpcService: any,
  runId: string,
  graphName: string,
  nodeId: string,
  instanceKey: string,
  input: any,
  nodes: Record<string, any>,
  fromStepName?: string
): Promise<void> {
  const node = nodes[nodeId]
  if (!node) return

  const rpcName = node.rpcName

  const stepState = await workflowService.insertStepState(
    runId,
    instanceKey,
    rpcName,
    input,
    { retries: node.retries ?? 0, retryDelay: node.retryDelay },
    fromStepName
  )

  let attempt: StepState = stepState
  const runNode = async (current: StepState) => {
    attempt = current
    const subWorkflowMeta = getWorkflowMeta(rpcName)
    const agentMeta = subWorkflowMeta
      ? undefined
      : pikkuState(null, 'agent', 'agentsMeta')[rpcName]
    if (subWorkflowMeta) {
      const parentWire = (await workflowService.getRunIdentity(runId))?.wire
      const childWire = {
        type: 'workflow',
        id: rpcName,
        parentRunId: runId,
        parentStepId: attempt.stepId,
        pikkuUserId: parentWire?.pikkuUserId,
        traceparent: await workflowService.getRunTraceparent(runId),
      }
      const { runId: childRunId } = await workflowService.startWorkflow(
        rpcName,
        input,
        childWire,
        rpcService,
        { inline: true }
      )
      await workflowService.setStepChildRunId(attempt.stepId, childRunId)
      const childRun = await workflowService.getRun(childRunId)
      const failure = childRun && childRunFailure(childRun)
      if (failure) throw failure
      return childRun?.output
    }
    if (agentMeta) {
      const agentRun = await rpcService.agent.run(rpcName, input)
      return agentRun.result
    }
    return invokeGraphNodeRpc(
      workflowService,
      rpcService,
      runId,
      attempt.stepId,
      nodeId,
      instanceKey,
      rpcName,
      input,
      graphName
    )
  }

  try {
    await runInlineRetryLoop(
      workflowService,
      stepState,
      node.retries ?? 0,
      node.retryDelay,
      runNode,
      async (error) => {
        if (
          error instanceof WorkflowAsyncException ||
          error instanceof WorkflowSuspendedException
        ) {
          throw error
        }
        if (error instanceof RPCNotFoundError) {
          await workflowService.setStepError(attempt.stepId, error)
          await workflowService.updateRunStatus(runId, 'suspended', undefined, {
            message: `RPC '${rpcName}' not found. Deploy the missing function and resume.`,
            code: 'RPC_NOT_FOUND',
          })
          throw new WorkflowSuspendedException(runId, 'RPC_NOT_FOUND')
        }
      },
      () => workflowService.throwIfRunStopped(runId)
    )
  } catch (error) {
    if (
      error instanceof WorkflowAsyncException ||
      error instanceof WorkflowSuspendedException ||
      error instanceof WorkflowCancelledException ||
      !recoversFailure(node)
    ) {
      throw error
    }
  }
}

async function continueGraphInline(
  workflowService: PikkuWorkflowService,
  rpcService: any,
  runId: string,
  graphName: string,
  nodes: Record<string, any>,
  triggerInput: any,
  entryNodeIds: string[]
): Promise<void> {
  while (true) {
    const {
      failedNodeIds: rawFailed,
      branchKeys: branchByStep,
      completedNodeIds: rawCompleted,
    } = await workflowService.getCompletedGraphState(runId)
    remapStepNamesToNodeIds(rawCompleted, nodes, graphName)
    remapBranchKeys(branchByStep, nodes, graphName)
    const { recovered, unrecovered } = splitFailures(
      rawFailed,
      nodes,
      graphName
    )

    if (unrecovered.length > 0) {
      await failGraphRun(workflowService, runId, unrecovered[0]!, rpcService)
      return
    }

    const run = await workflowService.getRun(runId)
    if (
      run?.status === 'suspended' ||
      (await workflowService.settleStoppedRun(runId, rpcService))
    ) {
      return
    }

    const instances = await workflowService.getStepInstances(runId)
    const reader = await createGraphResultReader(
      workflowService,
      runId,
      graphName,
      nodes,
      triggerInput,
      instances
    )
    const plan = planGraphTransitions(
      nodes,
      instances,
      branchByStep,
      entryNodeIds,
      graphName,
      reader.fanoutWidths,
      recovered
    )

    if (plan.toFire.length === 0) {
      if (!plan.hasInFlight && !plan.blockedWaiting) {
        await workflowService.updateRunStatus(runId, 'completed')
      }
      return
    }

    let executed = 0
    await Promise.all(
      plan.toFire.map(async (fire) => {
        const node = nodes[fire.logical]
        if (!node?.rpcName) return

        const referencedNodeIds = extractReferencedNodeIds(node.input).filter(
          (id) => !IGNORED_REFS.has(id)
        )
        const fetchedResults = await reader.read(referencedNodeIds)
        const nodeResults: Record<string, any> = {
          trigger: triggerInput,
          ...fetchedResults,
        }
        if (fire.itemIndex !== undefined) {
          nodeResults['$item'] =
            reader.fanoutItems[fire.logical]?.[fire.itemIndex]
        }
        const resolvedInput = resolveSerializedInput(node.input, nodeResults)

        executed++
        await prepareFire(workflowService, runId, fire, node)
        await executeGraphNodeInline(
          workflowService,
          rpcService,
          runId,
          graphName,
          fire.logical,
          fire.instanceKey,
          resolvedInput,
          nodes,
          fire.fromStepName
        )
      })
    )
    if (executed === 0) return
  }
}

function planEntryFirings(
  graphName: string,
  nodeId: string,
  node: Record<string, any>,
  triggerNodeResults: Record<string, any>,
  triggerInput: any
): Array<{ instanceKey: string; input: any }> {
  if (!node.forEach) {
    const input =
      node.input && Object.keys(node.input).length > 0
        ? resolveSerializedInput(node.input, triggerNodeResults)
        : triggerInput
    return [{ instanceKey: nodeId, input }]
  }

  const items = resolveForEachItems(graphName, nodeId, node, triggerNodeResults)
  const width =
    node.mode === 'sequential' ? Math.min(items.length, 1) : items.length
  const firings: Array<{ instanceKey: string; input: any }> = []
  for (let index = 0; index < width; index++) {
    firings.push({
      instanceKey: fanoutInstanceKey(nodeId, index),
      input: resolveSerializedInput(node.input, {
        ...triggerNodeResults,
        $item: items[index],
      }),
    })
  }
  return firings
}

export async function runWorkflowGraph(
  workflowService: PikkuWorkflowService,
  graphName: string,
  triggerInput: any,
  rpcService?: any,
  inline?: boolean,
  startNode?: string,
  wire?: WorkflowRunWire,
  overrideMeta?: WorkflowRuntimeMeta,
  onRunCreated?: (runId: string) => void,
  fixedRunId?: string
): Promise<{ runId: string }> {
  const meta = overrideMeta ?? getWorkflowMeta(graphName)
  if (!meta?.nodes) {
    throw new Error(`Workflow graph '${graphName}' not found`)
  }
  await assertGraphSession(meta, wire ?? { type: 'unknown' })

  const nodes = meta.nodes
  const declaredEntryNodes = meta.entryNodeIds ?? []
  // knowledge: decisions/security/a-graph-run-starts-at-an-entry-node-the-graph-declared.md
  if (startNode && !declaredEntryNodes.includes(startNode)) {
    throw new Error(
      `Workflow graph '${graphName}': '${startNode}' is not an entry node`
    )
  }
  const entryNodes: string[] = startNode ? [startNode] : declaredEntryNodes
  validateGraphReferences(graphName, nodes, entryNodes)

  if (entryNodes.length === 0) {
    throw new Error(
      `Workflow graph '${graphName}': no entry nodes found in meta or startNode`
    )
  }

  const readyEntryNodes = entryNodes.filter((nodeId) => {
    const node = nodes[nodeId]
    return node && areDependenciesSatisfied(node, new Set())
  })

  if (readyEntryNodes.length === 0) {
    throw new Error(
      `Workflow graph '${graphName}': no entry nodes have satisfied dependencies`
    )
  }

  if (!meta.graphHash) {
    throw new Error(`Workflow graph '${graphName}': missing graphHash in meta`)
  }

  const runId = await workflowService.createRun(
    graphName,
    triggerInput,
    inline ?? false,
    meta.graphHash,
    wire ?? { type: 'unknown' },
    {
      deterministic: meta.deterministic,
      plannedSteps: meta.plannedSteps,
      runId: fixedRunId,
    }
  )

  onRunCreated?.(runId)

  if (inline) {
    workflowService.registerInlineRun(runId)
  }

  const triggerNodeResults = { trigger: triggerInput }

  if (inline && rpcService) {
    const executeInline = async () => {
      try {
        await Promise.all(
          readyEntryNodes.map(async (nodeId) => {
            const node = nodes[nodeId]
            if (!node?.rpcName) return

            const firings = planEntryFirings(
              graphName,
              nodeId,
              node,
              triggerNodeResults,
              triggerInput
            )

            await Promise.all(
              firings.map((firing) =>
                executeGraphNodeInline(
                  workflowService,
                  rpcService,
                  runId,
                  graphName,
                  nodeId,
                  firing.instanceKey,
                  firing.input,
                  nodes
                )
              )
            )
          })
        )

        await continueGraphInline(
          workflowService,
          rpcService,
          runId,
          graphName,
          nodes,
          triggerInput,
          entryNodes
        )
      } catch (error) {
        if (
          error instanceof WorkflowAsyncException ||
          error instanceof WorkflowSuspendedException
        ) {
          return
        }
        await failGraphRunWith(
          workflowService,
          runId,
          error as Error,
          rpcService
        )
      } finally {
        workflowService.unregisterInlineRun(runId)
      }
    }
    await executeInline()
  } else {
    for (const nodeId of readyEntryNodes) {
      const node = nodes[nodeId]
      if (!node?.rpcName) continue

      const firings = planEntryFirings(
        graphName,
        nodeId,
        node,
        triggerNodeResults,
        triggerInput
      )

      for (const firing of firings) {
        await queueGraphNode(
          workflowService,
          runId,
          graphName,
          firing.instanceKey,
          node.rpcName,
          firing.input,
          node
        )
      }
    }
    if (inline) {
      workflowService.unregisterInlineRun(runId)
    }
  }

  return { runId }
}
