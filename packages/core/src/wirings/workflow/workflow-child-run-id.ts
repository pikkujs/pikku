import type { WorkflowRun } from './workflow.types.js'
import { isRunSettled } from './workflow-constants.js'

export interface ChildLookupApi {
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
 * No colons: stores split step keys on them (`runId:stepName`), so a run id
 * holding one would be read as a run plus a step name. Keyed on the step's name, not its id: stores that mint a new step id for a
 * retried attempt would otherwise lose the sub-workflow they just started.
 */
export const childRunIdForStep = async (
  api: ChildLookupApi,
  runId: string,
  stepId: string
): Promise<string> => {
  const step = (await api.getRunSteps(runId)).find((s) => s.stepId === stepId)
  const key = `${runId}~${encodeURIComponent(step?.stepName ?? stepId)}~child`
  let reusable: string | undefined
  for (let attempt = 1; ; attempt++) {
    const id = `${key}~${attempt}`
    const run = await api.getRun(id)
    if (!run) return reusable ?? id
    reusable =
      isRunSettled(run.status) && run.status !== 'completed' ? undefined : id
  }
}
