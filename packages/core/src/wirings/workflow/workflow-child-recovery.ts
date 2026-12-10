import { childRunFailure } from './workflow-compensation.js'
import { isRunSettled } from './workflow-constants.js'
import type { StepState, WorkflowRun } from './workflow.types.js'

/** A step still `running` on a child run that may have settled. */
export type ChildWaitingStep = {
  runId: string
  stepName: string
  childRunId: string
}

/** What telling a parent step about its child needs from the workflow service. */
export type ChildSettleStore = {
  getStepState(runId: string, stepName: string): Promise<StepState>
  getRun(runId: string): Promise<WorkflowRun | null>
  setStepResult(stepId: string, result: unknown): Promise<void>
  setStepError(stepId: string, error: Error): Promise<void>
}

/**
 * A child run settles in one write and its parent step hears of it in a second,
 * so a process that dies between them leaves a step `running` on a run that is
 * over, which nothing replays. This does the second write.
 *
 * The step is read again and written only while it is still `running` on this
 * child: `childRunId` belongs to an attempt, so a step that has moved on to
 * another attempt, or been settled some other way, is left alone.
 *
 * Returns whether the step was settled, so the caller knows to resume its run.
 */
export const tellParentOfSettledChild = async (
  store: ChildSettleStore,
  { runId, stepName, childRunId }: ChildWaitingStep
): Promise<boolean> => {
  const step = await store.getStepState(runId, stepName)
  if (step.status !== 'running' || step.childRunId !== childRunId) return false
  const child = await store.getRun(childRunId)
  if (!child || !isRunSettled(child.status)) return false
  const failure = childRunFailure(child)
  if (failure) {
    await store.setStepError(step.stepId, failure)
  } else {
    await store.setStepResult(step.stepId, child.output)
  }
  return true
}
