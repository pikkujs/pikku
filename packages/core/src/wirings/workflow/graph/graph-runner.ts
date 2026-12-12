import type { PikkuWorkflowService } from '../pikku-workflow-service.js'
import {
  WorkflowAsyncException,
  WorkflowCancelledException,
  WorkflowSuspendedException,
} from '../workflow-errors.js'
import { runInlineRetryLoop } from '../workflow-step-retry.js'
import { invokeStepRpc } from '../workflow-step-invoke.js'
import { DEFAULT_STEP_RETRIES, isRunStopped } from '../workflow-constants.js'
import { childRunFailure } from '../workflow-compensation.js'
import { runningStepLease } from '../workflow-step-lease.js'
import { prepareFire } from './graph-fire.js'
import { pikkuState } from '../../../pikku-state.js'
import type {
  StepState,
  WorkflowRuntimeMeta,
  WorkflowRunWire,
} from '../workflow.types.js'
import { RPCNotFoundError } from '../../rpc/rpc-runner.js'
import { assertGraphSession } from '../workflow-graph-session.js'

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
} from './graph-plan.js'
import {
  IGNORED_REFS,
  resolveForEachItems,
  resolveSerializedInput,
  extractReferencedNodeIds,
} from './graph-input.js'
import { createGraphResultReader } from './graph-reader.js'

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
    (keys) => workflowService.getNodeResults(runId, keys),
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
    return invokeStepRpc(
      workflowService,
      runId,
      instanceKey,
      attempt,
      rpcName,
      input,
      rpcService,
      undefined,
      undefined,
      { graphName, nodeId, instanceKey }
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
      (keys) => workflowService.getNodeResults(runId, keys),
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
