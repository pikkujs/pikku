import { childRunFailure } from './workflow-compensation.js'
import { isRunSettled } from './workflow-constants.js'
import type { StepState, WorkflowRun } from './workflow.types.js'

/** What settling a step from its sub-workflow needs from the workflow service. */
export type StepFromChildStore = {
  getStepState(runId: string, stepName: string): Promise<StepState>
  getRun(runId: string): Promise<WorkflowRun | null>
  setStepResult(stepId: string, result: unknown): Promise<void>
  setStepError(stepId: string, error: Error): Promise<void>
}

/**
 * A sub-workflow settles in one write and the step waiting on it hears of it in
 * a second, so a process that dies between them leaves the step `running` on a
 * run that is over. Replay is what finds it: a step with a `childRunId` has no
 * worker to wait for, so the sub-workflow's own run is the record to read.
 *
 * Returns the step as it stands after: unchanged unless it was `running` on a
 * sub-workflow that has settled, in which case it has that outcome.
 */
export const settleStepFromChild = async (
  store: StepFromChildStore,
  runId: string,
  stepName: string,
  step: StepState
): Promise<StepState> => {
  if (step.status !== 'running' || !step.childRunId) return step
  const child = await store.getRun(step.childRunId)
  if (!child || !isRunSettled(child.status)) return step
  const failure = childRunFailure(child)
  if (failure) {
    await store.setStepError(step.stepId, failure)
  } else {
    await store.setStepResult(step.stepId, child.output)
  }
  return store.getStepState(runId, stepName)
}
