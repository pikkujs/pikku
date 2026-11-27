import type { SerializedError } from '../../errors/serialized-error.js'
import { getSingletonServices } from '../../pikku-state.js'
import type { PikkuRPC } from '../rpc/rpc-types.js'
import type { Logger } from '../../services/logger.js'
import { ChildWorkflowStartedException } from './workflow-errors.js'
import { childRunFailure } from './workflow-compensation.js'
import {
  WORKFLOW_END_STATES,
  WORKFLOW_TERMINAL_STATES,
  isRunStopped,
} from './workflow-constants.js'
import {
  cancelFailedStep,
  type CancelledStepStore,
} from './workflow-cancel-steps.js'
import { runningStepLease } from './workflow-step-lease.js'
import { unlessSuperseded } from './workflow-step-retry.js'
import type {
  StepState,
  WorkflowRun,
  WorkflowRunWire,
} from './workflow.types.js'

export interface ChildStepApi {
  startWorkflow(
    name: string,
    input: unknown,
    wire: WorkflowRunWire,
    rpcService: PikkuRPC,
    options?: {
      inline?: boolean
      onRunCreated?: (runId: string) => Promise<void>
    }
  ): Promise<{ runId: string }>
  setStepChildRunId(stepId: string, childRunId: string): Promise<boolean>
  getRun(id: string): Promise<WorkflowRun | null>
  cancelRun(runId: string, rpcService: PikkuRPC): Promise<unknown>
}

/**
 * Tell the caller about a run that has not started, and report whether it still
 * should. A caller that throws has not taken the run on, so it is failed before
 * a sweep can find it idle and start it.
 */
export const announceCreatedRun = async (
  api: Pick<ChildStepApi, 'getRun'> & {
    updateRunStatus(
      runId: string,
      status: 'failed',
      output: undefined,
      error: SerializedError
    ): Promise<boolean>
  },
  runId: string,
  onRunCreated: (runId: string) => void | Promise<void>
): Promise<boolean> => {
  try {
    await onRunCreated(runId)
  } catch (error: any) {
    try {
      await api.updateRunStatus(runId, 'failed', undefined, {
        message: error?.message,
        stack: error?.stack,
        code: error?.code,
      })
    } catch (writeError) {
      getSingletonServices()?.logger.error(
        `Workflow run ${runId} could not be failed before it started`,
        writeError
      )
    }
    throw error
  }
  return !isRunStopped((await api.getRun(runId))?.status ?? '')
}

/**
 * Start the child run of a parent step, linked to it before it can do anything.
 * `cancelRun` marks the parent before it reads the parent's steps, and the
 * parent is read here after the link is written. So a cancel either finds the
 * child on the step, or is seen here, and the child is cancelled unstarted.
 */
export const startLinkedChildRun = (
  api: ChildStepApi,
  parent: { runId: string; stepId: string },
  workflowName: string,
  data: unknown,
  wire: WorkflowRunWire,
  rpcService: PikkuRPC,
  inline: boolean
): Promise<{ runId: string }> =>
  api.startWorkflow(workflowName, data, wire, rpcService, {
    inline,
    onRunCreated: async (childRunId) => {
      const linked = await api.setStepChildRunId(parent.stepId, childRunId)
      const run = linked ? await api.getRun(parent.runId) : null
      if (!run || isRunStopped(run.status)) {
        await api.cancelRun(childRunId, rpcService)
      }
    },
  })

export const runInlineChildStep = async (
  api: ChildStepApi & {
    awaitRunEnd(childRunId: string): Promise<WorkflowRun>
  },
  runId: string,
  stepId: string,
  workflowName: string,
  data: unknown,
  rpcService: PikkuRPC,
  parentWire: WorkflowRunWire | undefined
): Promise<unknown> => {
  const { runId: childRunId } = await startLinkedChildRun(
    api,
    { runId, stepId },
    workflowName,
    data,
    {
      type: 'workflow',
      id: workflowName,
      parentRunId: runId,
      parentStepId: stepId,
      pikkuUserId: parentWire?.pikkuUserId,
      traceparent: parentWire?.traceparent,
    },
    rpcService,
    true
  )
  const childRun = await api.awaitRunEnd(childRunId)
  const failure = childRunFailure(childRun)
  if (failure) throw failure
  return childRun.output
}

export const startQueuedChildStep = async (
  api: ChildStepApi,
  runId: string,
  stepId: string,
  workflowName: string,
  data: unknown,
  rpcService: PikkuRPC,
  parentWire: WorkflowRunWire | undefined
): Promise<unknown> => {
  const shouldInline = !getSingletonServices()?.queueService
  const { runId: childRunId } = await startLinkedChildRun(
    api,
    { runId, stepId },
    workflowName,
    data,
    {
      type: 'workflow',
      id: workflowName,
      parentRunId: runId,
      parentStepId: stepId,
      pikkuUserId: parentWire?.pikkuUserId,
      traceparent: parentWire?.traceparent,
    },
    rpcService,
    shouldInline
  )
  return queuedChildOutcome(api, runId, stepId, childRunId, shouldInline)
}

/**
 * What the dispatch of a child step ends with: the child's outcome where it ran
 * in-process to its end, or else the exception that parks the step on it. A
 * child that is already `cancelled` has no outcome left to hand back later.
 */
export const queuedChildOutcome = async (
  api: Pick<ChildStepApi, 'getRun'>,
  runId: string,
  stepId: string,
  childRunId: string,
  inline: boolean
): Promise<unknown> => {
  const childRun = await api.getRun(childRunId)
  const ended = !!childRun && WORKFLOW_END_STATES.has(childRun.status)
  if (childRun?.status !== 'cancelled' && !(inline && ended)) {
    throw new ChildWorkflowStartedException(runId, stepId, childRunId)
  }
  const failure = childRun && childRunFailure(childRun)
  if (failure) throw failure
  return childRun?.output
}

type ParentStepStore = CancelledStepStore & {
  setStepResult(stepId: string, result: unknown): Promise<void>
  setStepError(stepId: string, error: Error): Promise<void>
  resumeWorkflow(runId: string): Promise<void>
  getRunSteps(
    runId: string
  ): Promise<Array<{ stepId: string; stepName: string; childRunId?: string }>>
  isStepOpen(runId: string, stepName: string): boolean
}

/**
 * The parent step a child's outcome belongs on, unless the step has another
 * child, and whether its run is to be woken. An inline pass awaiting the child
 * takes the outcome itself, and with no queue nothing else could be woken.
 */
const waitingParentStep = async (
  api: ParentStepStore,
  childRun: WorkflowRun
): Promise<{
  parentRunId: string
  parentStepId: string
  wake: boolean
} | null> => {
  const { parentRunId, parentStepId } = childRun.wire ?? {}
  if (!parentRunId || !parentStepId) return null
  const step = (await api.getRunSteps(parentRunId)).find(
    (candidate) => candidate.stepId === parentStepId
  )
  if (step?.childRunId && step.childRunId !== childRun.id) return null
  const awaitedHere =
    !!(await api.getRun(parentRunId))?.inline &&
    (!getSingletonServices()?.queueService ||
      (!!step && api.isStepOpen(parentRunId, step.stepName)))
  return { parentRunId, parentStepId, wake: !awaitedHere }
}

/** Record a child's result on the parent step that waits for it, if one does. */
export const recordChildCompleted = async (
  api: ParentStepStore,
  logger: () => Logger | undefined,
  childRun: WorkflowRun,
  result: unknown
): Promise<void> => {
  const parent = await waitingParentStep(api, childRun)
  if (!parent) return
  const { parentRunId, parentStepId } = parent

  logger()?.debug(
    `Child workflow ${childRun.id} completed, updating parent step ${parentStepId}`
  )
  await unlessSuperseded(() => api.setStepResult(parentStepId, result))
  if (parent.wake) await api.resumeWorkflow(parentRunId)
}

/** `recordChildCompleted` for a child that did not complete. */
export const recordChildFailed = async (
  api: ParentStepStore,
  logger: () => Logger | undefined,
  childRun: WorkflowRun,
  error: Error
): Promise<void> => {
  const parent = await waitingParentStep(api, childRun)
  if (!parent) return
  const { parentRunId, parentStepId } = parent

  logger()?.debug(
    `Child workflow ${childRun.id} failed, updating parent step ${parentStepId}`
  )
  await unlessSuperseded(async () => {
    await api.setStepError(parentStepId, error)
    await cancelFailedStep(api, parentRunId, parentStepId)
  })
  if (parent.wake) await api.resumeWorkflow(parentRunId)
}

type HandBackApi = CancelledStepStore & {
  getStepState(runId: string, stepName: string): Promise<StepState>
  setStepResult(
    stepId: string,
    result: unknown,
    attempt?: number
  ): Promise<void>
  setStepError(stepId: string, error: Error, attempt?: number): Promise<void>
}

/**
 * Give a step still parked on a child that has settled the child's outcome.
 * Resolves `false` when there is none to give yet.
 */
export const handBackSettledChild = async (
  api: HandBackApi,
  runId: string,
  stepName: string
): Promise<boolean> => {
  // One read, so the child and the attempt it is handed to belong together.
  const step = await api.getStepState(runId, stepName)
  if (!isParkedOnChild(step) || runningStepLease(step) === 'held') return false
  const child = await api.getRun(step.childRunId!)
  if (!child || !WORKFLOW_TERMINAL_STATES.has(child.status)) return false
  const failure = childRunFailure(child)
  // Refused when the child's own message, or another sweep, got there first.
  await unlessSuperseded(async () => {
    if (!failure) {
      await api.setStepResult(step.stepId, child.output, step.attemptCount)
      return
    }
    await api.setStepError(step.stepId, failure, step.attemptCount)
    await cancelFailedStep(api, runId, step.stepId, step.attemptCount)
  })
  return true
}

/**
 * `handBackSettledChild` over every step of a run. Replay cannot do this: it
 * would run the step again and start a second child.
 */
export const handBackSettledChildren = async (
  api: HandBackApi & {
    getRunSteps(runId: string): Promise<Array<StepState & { stepName: string }>>
  },
  runId: string
): Promise<void> => {
  for (const listed of await api.getRunSteps(runId)) {
    if (!isParkedOnChild(listed)) continue
    await handBackSettledChild(api, runId, listed.stepName)
  }
}

/**
 * A `running` step with a child run is that child's to finish, whatever became
 * of the lease of the worker that started it.
 */
export const isParkedOnChild = ({
  status,
  childRunId,
}: Pick<StepState, 'status' | 'childRunId'>): boolean =>
  status === 'running' && childRunId != null
