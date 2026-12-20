import { getSingletonServices } from '../../pikku-state.js'
import type { PikkuRPC } from '../rpc/rpc-types.js'
import { ChildWorkflowStartedException } from './workflow-errors.js'
import { childRunFailure } from './workflow-compensation.js'
import { isRunSettled } from './workflow-constants.js'
import {
  childRunIdForStep,
  type ChildLookupApi,
} from './workflow-child-run-id.js'
import type { WorkflowRun, WorkflowRunWire } from './workflow.types.js'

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
      ...(parentWire?.automation ? { automation: parentWire.automation } : {}),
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
      ...(parentWire?.automation ? { automation: parentWire.automation } : {}),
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
