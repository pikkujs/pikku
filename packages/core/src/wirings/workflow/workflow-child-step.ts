import { getSingletonServices } from '../../pikku-state.js'
import type { PikkuRPC } from '../rpc/rpc-types.js'
import { ChildWorkflowStartedException } from './workflow-errors.js'
import { childRunFailure } from './workflow-compensation.js'
import { isRunSettled } from './workflow-constants.js'
import type { WorkflowRun, WorkflowRunWire } from './workflow.types.js'

interface ChildLookupApi {
  getRun(id: string): Promise<WorkflowRun | null>
  getRunSteps(
    runId: string
  ): Promise<Array<{ stepId: string; stepName: string }>>
}

/**
 * The id a step's sub-workflow runs under. It is derived from the step, so a
 * start that was cut off before the link was recorded finds the same
 * sub-workflow again instead of starting a second one. Each attempt gets its
 * own number; the latest one is reused unless it ended without succeeding.
 * Keyed on the step's name, not its id: stores that mint a new step id for a
 * retried attempt would otherwise lose the sub-workflow they just started.
 */
export const childRunIdForStep = async (
  api: ChildLookupApi,
  runId: string,
  stepId: string
): Promise<string> => {
  const step = (await api.getRunSteps(runId)).find((s) => s.stepId === stepId)
  const key = `${runId}:${step?.stepName ?? stepId}:child`
  let reusable: string | undefined
  for (let attempt = 1; ; attempt++) {
    const id = `${key}:${attempt}`
    const run = await api.getRun(id)
    if (!run) return reusable ?? id
    reusable =
      isRunSettled(run.status) && run.status !== 'completed' ? undefined : id
  }
}

interface ChildStepApi {
  startWorkflow(
    name: string,
    input: unknown,
    wire: WorkflowRunWire,
    rpcService: PikkuRPC,
    options?: { inline?: boolean; runId?: string }
  ): Promise<{ runId: string }>
  setStepChildRunId(stepId: string, childRunId: string): Promise<void>
}

export const runInlineChildStep = async (
  api: ChildStepApi &
    ChildLookupApi & {
      awaitRunEnd(childRunId: string): Promise<WorkflowRun>
    },
  runId: string,
  stepId: string,
  workflowName: string,
  data: unknown,
  rpcService: PikkuRPC,
  parentWire: WorkflowRunWire | undefined
): Promise<unknown> => {
  const { runId: childRunId } = await api.startWorkflow(
    workflowName,
    data,
    {
      type: 'workflow',
      id: workflowName,
      parentRunId: runId,
      pikkuUserId: parentWire?.pikkuUserId,
      traceparent: parentWire?.traceparent,
    },
    rpcService,
    { inline: true, runId: await childRunIdForStep(api, runId, stepId) }
  )
  await api.setStepChildRunId(stepId, childRunId)
  const childRun = await api.awaitRunEnd(childRunId)
  const failure = childRunFailure(childRun)
  if (failure) throw failure
  return childRun.output
}

export const startQueuedChildStep = async (
  api: ChildStepApi & ChildLookupApi,
  runId: string,
  stepId: string,
  workflowName: string,
  data: unknown,
  rpcService: PikkuRPC,
  parentWire: WorkflowRunWire | undefined
): Promise<unknown> => {
  const shouldInline = !getSingletonServices()?.queueService
  const { runId: childRunId } = await api.startWorkflow(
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
    {
      inline: shouldInline,
      runId: await childRunIdForStep(api, runId, stepId),
    }
  )
  await api.setStepChildRunId(stepId, childRunId)
  const childRun = await api.getRun(childRunId)
  // A sub-workflow already running tells the parent when it settles; one that
  // settled before this start was cut off is read here, as nobody else will.
  if (!shouldInline && !(childRun && isRunSettled(childRun.status))) {
    throw new ChildWorkflowStartedException(runId, stepId, childRunId)
  }
  const failure = childRun && childRunFailure(childRun)
  if (failure) throw failure
  return childRun?.output
}
