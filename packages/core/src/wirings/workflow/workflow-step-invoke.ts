import { markStepWire } from '../addon/addon-reach.js'
import type { CoreUserSession, PikkuRawWire } from '../../types/core.types.js'
import { createUserCredentialWireProps } from '../../function/credential-wire-props.js'
import { PikkuSessionService } from '../../services/user-session-service.js'
import type { WorkflowStepInput } from './workflow-queue-workers.js'
import { startStepLeaseRefresh } from './workflow-step-lease.js'
import { resolveRunSession } from './workflow-graph-session.js'
import { buildWorkflowStepWire } from './workflow-wire.js'
import {
  RPCNotFoundError,
  rpcService as rpcFactory,
} from '../rpc/rpc-runner.js'
import { getSingletonServices, pikkuState } from '../../pikku-state.js'
import {
  buildGraphNodeWire,
  type GraphNodeRef,
} from './graph/graph-node-wire.js'
import { runTraceWire } from './workflow-run-trace.js'
import { resolveWorkflowMeta } from './workflow-meta-resolver.js'
import {
  ChildWorkflowStartedException,
  WorkflowCancelledException,
  WorkflowRunNotFoundError,
} from './workflow-errors.js'
import { stripInstanceOrdinal } from './graph/graph-plan.js'
import {
  runInlineChildStep,
  startQueuedChildStep,
} from './workflow-child-step.js'
import { compensatingForStep } from './workflow-compensation.js'
import { leaseAttemptsExhausted } from './workflow-step-claim.js'
import {
  NO_COMPENSATE_STATE_PREFIX,
  isRunSettled,
  forwardStepName,
  isCompensationStepName,
} from './workflow-constants.js'
import type { PikkuRPC } from '../rpc/rpc-types.js'
import type { PikkuWorkflowService } from './pikku-workflow-service.js'
import type { CompensatingFor } from './dsl/workflow-dsl.types.js'
import type {
  StepState,
  WorkflowRun,
  WorkflowStepOptions,
} from './workflow.types.js'

type StepInvoker = Pick<
  PikkuWorkflowService,
  | 'getRun'
  | 'getRunIdentity'
  | 'getStepState'
  | 'createWorkflowWire'
  | 'startWorkflow'
  | 'setStepChildRunId'
  | 'updateRunState'
  | 'getRunState'
  | 'setBranchTaken'
  | 'getRunSteps'
>

/** What the graph walker tells the engine about a step it fires; never public API. */
export interface InternalStepRequest {
  /** The step's name is used as given, with no ordinal. */
  explicitName: true
  fromStepName?: string
  graphNode?: GraphNodeRef
}

/**
 * The rpc an agent step of an owned run is called through. An agent reads its
 * caller from the session service and `getCredential`, not from `wire.session`,
 * so both are built here for the run's owner. Neither is ever the starter's.
 */
const ownedAgentRpc = async (
  ownerId: string,
  resolved: CoreUserSession | undefined,
  wire: PikkuRawWire
): Promise<PikkuRPC> => {
  const services = getSingletonServices()!
  const session = resolved ?? (await services.sessionStore?.get(ownerId))
  // No store: a tool that sets the session must not write to the owner's.
  const sessionService = new PikkuSessionService<CoreUserSession>()
  if (session) sessionService.setInitial(session)
  const ownedWire: PikkuRawWire = { ...wire, session, pikkuUserId: ownerId }
  Object.assign(
    ownedWire,
    createUserCredentialWireProps(services.credentialService, ownedWire)
  )
  return rpcFactory.getContextRPCService(services, ownedWire, {
    sessionService,
  })
}

export const invokeStepRpc = async (
  service: StepInvoker,
  runId: string,
  stepName: string,
  stepState: StepState,
  rpcName: string,
  data: any,
  rpcService: PikkuRPC,
  knownRun?: WorkflowRun | null,
  compensatingFor?: CompensatingFor,
  graphNode?: GraphNodeRef
): Promise<any> => {
  const run = knownRun ?? (await service.getRunIdentity(runId))
  const session = await resolveRunSession(run?.wire)
  const ownerId = run?.wire?.pikkuUserId
  const owned = !!ownerId
  if (pikkuState(null, 'agent', 'agentsMeta')[rpcName]) {
    const rpc = ownerId
      ? await ownedAgentRpc(ownerId, session, {
          ...runTraceWire(run?.wire?.traceparent),
          workflowStep: buildWorkflowStepWire(runId, stepName, stepState),
        })
      : rpcService
    return (await rpc.agent.run(rpcName, data)).result
  }
  const nodeWire = graphNode
    ? await buildGraphNodeWire(service, runId, graphNode)
    : undefined
  const result = await rpcService.rpcWithWire(
    rpcName,
    data,
    markStepWire({
      ...runTraceWire(run?.wire?.traceparent, {
        runId,
        workflowName: run?.workflow,
        stepId: stepState.stepId,
      }),
      ...(session || owned ? { session } : {}),
      ...(owned
        ? {
            // The wire an inline step is built from is the starter's, and so are
            // its session accessors. An owned step reads the session resolved for
            // this execution (a service account's) or its owner's from the store,
            // never the starter's. The function runner replaces `getSession` when
            // it refreshes live scopes.
            getSession: (() =>
              session ??
              getSingletonServices()?.sessionStore?.get(
                ownerId
              )) as unknown as PikkuRawWire['getSession'],
            setSession: undefined,
            setInitialSession: undefined,
            clearSession: undefined,
            hasSessionChanged: undefined,
          }
        : {}),
      ...(run?.wire?.pikkuUserId ? { pikkuUserId: run.wire.pikkuUserId } : {}),
      ...(compensatingFor
        ? {
            workflow: {
              ...service.createWorkflowWire(
                run?.workflow ?? '',
                runId,
                rpcService
              ),
              compensatingFor,
            },
          }
        : {}),
      ...(nodeWire
        ? {
            flow: nodeWire.flow,
            workflow: service.createWorkflowWire(
              graphNode!.graphName,
              runId,
              rpcService
            ),
          }
        : {
            workflowStep: buildWorkflowStepWire(runId, stepName, stepState),
          }),
    })
  )
  await nodeWire?.recordBranch(stepState.stepId)
  return result
}

export const graphNodeIdForStep = (
  nodes: Record<string, unknown> | undefined,
  stepName: string
): string | undefined => {
  if (!nodes) return undefined
  if (stepName in nodes) return stepName
  const base = stripInstanceOrdinal(stepName)
  return base !== stepName && base in nodes ? base : undefined
}

/** Run a queued step's work: a graph node, a child workflow, or a plain RPC. */
const runQueuedStep = async (
  service: PikkuWorkflowService,
  runId: string,
  stepName: string,
  stepState: StepState,
  rpcName: string,
  data: any,
  rpcService: PikkuRPC,
  run: WorkflowRun
): Promise<any> => {
  const current = resolveWorkflowMeta(run.workflow)?.meta
  let workflowMeta = current
  if (run.graphHash && current?.graphHash !== run.graphHash) {
    const stored = await service.getWorkflowVersion(run.workflow, run.graphHash)
    if (stored) {
      workflowMeta = { ...stored.graph, source: stored.source }
    } else if (current?.graphHash) {
      throw new Error(
        `Stored workflow '${run.workflow}' version '${run.graphHash}' not found`
      )
    }
  }
  const graphNodeId =
    workflowMeta?.source === 'graph'
      ? graphNodeIdForStep(workflowMeta.nodes, stepName)
      : undefined
  const graphNode: GraphNodeRef | undefined = graphNodeId
    ? { graphName: run.workflow, nodeId: graphNodeId, instanceKey: stepName }
    : undefined
  if (resolveWorkflowMeta(rpcName)) {
    return startQueuedChildStep(
      {
        startWorkflow: (...args) => service.startWorkflow(...args),
        setStepChildRunId: (...args) => service.setStepChildRunId(...args),
        getRun: (id) => service.getRun(id),
        getRunSteps: (id) => service.getRunSteps(id),
      },
      runId,
      stepState.stepId,
      rpcName,
      data,
      rpcService,
      run.wire
    )
  }
  return invokeStepRpc(
    service,
    runId,
    stepName,
    stepState,
    rpcName,
    data,
    rpcService,
    run,
    isCompensationStepName(stepName)
      ? compensatingForStep({
          ...(await service.getStepState(runId, forwardStepName(stepName))),
          stepName: forwardStepName(stepName),
        })
      : undefined,
    graphNode
  )
}

/** Run one attempt of a step in this process. */
export const runInlineStepAttempt = async (
  service: StepInvoker,
  awaitChildRun: (childRunId: string) => Promise<WorkflowRun>,
  runId: string,
  stepName: string,
  stepState: StepState,
  rpcName: string,
  data: any,
  rpcService: PikkuRPC,
  stepOptions: WorkflowStepOptions,
  graphNode?: GraphNodeRef
): Promise<any> => {
  if (stepOptions.virtualUser) {
    return stepOptions.virtualUser.invoke(rpcName, data)
  }
  if (resolveWorkflowMeta(rpcName)) {
    return runInlineChildStep(
      {
        startWorkflow: (...args) => service.startWorkflow(...args),
        setStepChildRunId: (...args) => service.setStepChildRunId(...args),
        getRun: (id) => service.getRun(id),
        getRunSteps: (id) => service.getRunSteps(id),
        awaitRunEnd: awaitChildRun,
      },
      runId,
      stepState.stepId,
      rpcName,
      data,
      rpcService,
      (await service.getRunIdentity(runId))?.wire
    )
  }
  return invokeStepRpc(
    service,
    runId,
    stepName,
    stepState,
    rpcName,
    data,
    rpcService,
    undefined,
    undefined,
    graphNode
  )
}

type StepFailureHost = Pick<
  PikkuWorkflowService,
  'refreshStepLease' | 'setStepError' | 'updateRunStatus' | 'resumeWorkflow'
>

export const missingStepTarget = (error: unknown, rpcName: string) => {
  if (!(error instanceof RPCNotFoundError) || error.rpcName !== rpcName) return
  return Object.assign(new RPCNotFoundError(rpcName, error.message), {
    code: 'RPC_NOT_FOUND',
    stack: error.stack,
  })
}

/** Record a queued step's failure; rethrows unless the step is parked or suspended. */
const settleQueuedStepFailure = async (
  service: StepFailureHost,
  error: any,
  runId: string,
  stepName: string,
  rpcName: string,
  stepState: StepState,
  attempt: number,
  stopLeaseRefresh: () => Promise<void>
): Promise<void> => {
  if (error instanceof ChildWorkflowStartedException) {
    await stopLeaseRefresh()
    await service.refreshStepLease(stepState.stepId, null, attempt)
    getSingletonServices()?.logger?.debug(
      `Workflow step '${stepName}': child workflow ${error.childRunId} started, waiting for completion`
    )
    return
  }

  const missing = missingStepTarget(error, rpcName)
  await service.setStepError(stepState.stepId, missing ?? error, attempt)

  if (missing) {
    await service.updateRunStatus(runId, 'suspended', undefined, {
      message: `RPC '${rpcName}' not found. Deploy the missing function and resume.`,
      code: 'RPC_NOT_FOUND',
    })
    return
  }

  if (leaseAttemptsExhausted(stepState)) {
    await service.resumeWorkflow(runId)
  }

  throw error
}

/** A delivery owns only its claimed attempt. The wake follows a committed result. */
export const executeQueuedStep = async (
  service: PikkuWorkflowService,
  { runId, stepName, rpcName, data }: WorkflowStepInput,
  rpcService: PikkuRPC,
  leaseMs: number,
  claim: () => Promise<StepState | null>
): Promise<void> => {
  const compensation =
    isCompensationStepName(stepName) && isCompensationStepName(rpcName)
  const before = await service.getRun(runId)
  if (!before) throw new WorkflowRunNotFoundError(runId)
  if (isRunSettled(before.status)) return
  if (before.status === 'compensating' && !compensation) {
    await service.resumeWorkflow(runId)
    return
  }

  const stepState = await claim()

  if (!stepState) {
    // A redelivery can be the only wake after the result was committed.
    const step = await service.getStepState(runId, stepName)
    if (step.status === 'succeeded' && before.status !== 'suspended') {
      await service.resumeWorkflow(runId)
    }
    return
  }
  const attempt = stepState.attemptCount
  const stopLeaseRefresh = startStepLeaseRefresh(
    stepState.stepId,
    leaseMs,
    () => service.refreshStepLease(stepState.stepId, leaseMs, attempt)
  )

  try {
    const run = await service.getRun(runId)
    if (!run) throw new WorkflowRunNotFoundError(runId)
    if (
      isRunSettled(run.status) ||
      (run.status === 'compensating' && !compensation)
    ) {
      // Cancellation won during the claim. An unstarted first attempt has
      // no work to undo, but a retry may have earlier effects.
      if (attempt === 1) {
        await service.updateRunState(
          runId,
          `${NO_COMPENSATE_STATE_PREFIX}${stepName}`,
          true
        )
      }
      await service.setStepError(
        stepState.stepId,
        new WorkflowCancelledException(runId),
        attempt
      )
      if (run.status === 'compensating') await service.resumeWorkflow(runId)
      return
    }

    let result: unknown
    try {
      result = await runQueuedStep(
        service,
        runId,
        stepName,
        stepState,
        rpcName,
        data,
        rpcService,
        run
      )
    } catch (error) {
      await settleQueuedStepFailure(
        service,
        error,
        runId,
        stepName,
        rpcName,
        stepState,
        attempt,
        stopLeaseRefresh
      )
      return
    }
    await service.setStepResult(stepState.stepId, result, attempt)
  } finally {
    await stopLeaseRefresh()
  }
  await service.resumeWorkflow(runId)
}
