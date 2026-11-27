import { APPROVAL_STEP_RPC_NAME } from './workflow-approval.js'
import {
  isCompensationStepName,
  isRunCancelled,
  STEP_IN_FLIGHT_STATES,
  STEP_SOURCES,
} from './workflow-constants.js'
import { SUSPEND_STEP_RPC_NAME } from './workflow-suspend.js'
import type { StepState, StepStatus, WorkflowRun } from './workflow.types.js'
import type { Logger } from '../../services/logger.js'

/** What ending the steps of a cancelled run needs. */
export type CancelledStepStore = {
  getRun(runId: string): Promise<WorkflowRun | null>
  setStepCancelled(
    stepId: string,
    from: readonly StepStatus[],
    attempt?: number
  ): Promise<boolean>
}

export const GATE_RPC_NAMES: ReadonlySet<string> = new Set([
  APPROVAL_STEP_RPC_NAME,
  SUSPEND_STEP_RPC_NAME,
])

/** Whether a run has been cancelled, read from the store. */
export const readsAsCancelled = async (
  store: Pick<CancelledStepStore, 'getRun'>,
  runId: string
): Promise<boolean> => {
  const run = await store.getRun(runId)
  return !!run && isRunCancelled(run)
}

/**
 * Relabel as `cancelled` the failure just recorded on a forward step, if its run
 * was cancelled. The run is read after the failure is written, so a cancel that
 * lands during the write still counts. Resolves `true` if the run was cancelled.
 */
export const cancelFailedStep = async (
  store: CancelledStepStore,
  runId: string,
  stepId: string,
  attempt?: number
): Promise<boolean> => {
  if (!(await readsAsCancelled(store, runId))) return false
  await store.setStepCancelled(stepId, STEP_SOURCES.stopped, attempt)
  return true
}

type CancelledRunApi = CancelledStepStore & {
  getRunSteps(
    runId: string
  ): Promise<Array<{ stepName: string; status: string; childRunId?: string }>>
  getStepState(runId: string, stepName: string): Promise<StepState>
}

/**
 * Cancel the children of a cancelled run, and end whatever of it nothing is
 * working: a forward step not started yet, which includes a sleep and a retry
 * waiting to run, and a gate. Each write applies only to the state it names, so
 * this needs no run lease and may be repeated.
 */
export const stopCancelledSteps = async (
  api: CancelledRunApi,
  logger: () => Logger | undefined,
  runId: string,
  cancelChild: (childRunId: string) => Promise<unknown>
): Promise<void> => {
  const records = await api.getRunSteps(runId)
  const children = new Set(records.flatMap((r) => r.childRunId ?? []))
  for (const childRunId of children) {
    try {
      await cancelChild(childRunId)
    } catch (error) {
      // The parent waits for the child whatever became of this attempt.
      logger()?.error(
        `Workflow run ${runId}: could not cancel child run ${childRunId}`,
        error
      )
    }
  }
  const inFlight = new Set(
    records
      .filter(
        (r) =>
          !isCompensationStepName(r.stepName) &&
          STEP_IN_FLIGHT_STATES.has(r.status as StepStatus)
      )
      .map((r) => r.stepName)
  )
  for (const stepName of inFlight) {
    const step = await api.getStepState(runId, stepName)
    const from =
      step.status === 'pending' || step.status === 'scheduled'
        ? STEP_SOURCES.unclaimed
        : step.rpcName && GATE_RPC_NAMES.has(step.rpcName)
          ? STEP_SOURCES.gate
          : undefined
    if (from) {
      await api.setStepCancelled(step.stepId, from, step.attemptCount)
    }
  }
}
