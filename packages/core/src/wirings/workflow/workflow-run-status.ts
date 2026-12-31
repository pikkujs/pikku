import { WORKFLOW_TERMINAL_STATES } from './workflow-constants.js'
import {
  WorkflowRunCancelledError,
  WorkflowRunFailedError,
} from './workflow-errors.js'
import type { HistoryEntry } from './run-timeline.js'
import type { WorkflowRun, WorkflowRunStatus } from './workflow.types.js'

/** A run's status with each step folded to its latest attempt. */
export function summarizeRunStatus(
  run: WorkflowRun,
  history: HistoryEntry[]
): WorkflowRunStatus {
  const terminalStatuses = WORKFLOW_TERMINAL_STATES

  const stepMap = new Map<string, HistoryEntry>()
  for (const step of history) {
    const existing = stepMap.get(step.stepName)
    if (
      !existing ||
      step.attemptCount > existing.attemptCount ||
      (step.attemptCount === existing.attemptCount &&
        step.updatedAt >= existing.updatedAt)
    ) {
      stepMap.set(step.stepName, step)
    }
  }

  const steps = [...stepMap.values()].map((step) => {
    const startedAt = step.runningAt ?? step.createdAt
    const completedAt = step.succeededAt ?? step.failedAt
    return {
      name: step.stepName,
      status: step.status,
      duration: completedAt
        ? completedAt.getTime() - startedAt.getTime()
        : undefined,
      attempts: step.attemptCount,
    }
  })

  return {
    id: run.id,
    status: run.status,
    startedAt: run.createdAt,
    completedAt: terminalStatuses.has(run.status) ? run.updatedAt : undefined,
    deterministic: run.deterministic,
    plannedSteps: run.plannedSteps,
    steps,
    output: run.status === 'completed' ? run.output : undefined,
    error: run.error
      ? { message: run.error.message ?? 'Unknown error' }
      : undefined,
    ...compensationOutcome(run),
  }
}

function compensationOutcome(
  run: WorkflowRun
): Pick<WorkflowRunStatus, 'restedAt' | 'stuckSteps'> {
  const output = run.output as
    | { restedAt?: string; stuckSteps?: WorkflowRunStatus['stuckSteps'] }
    | undefined
  if (run.status === 'compensated' && output?.restedAt) {
    return { restedAt: output.restedAt }
  }
  if (run.status === 'compensation_failed' && output?.stuckSteps) {
    return { stuckSteps: output.stuckSteps }
  }
  return {}
}

/** What a finished run returned, or the error for a run that did not succeed. */
export function runOutput(run: WorkflowRun): unknown {
  if (
    run.status === 'failed' ||
    run.status === 'compensated' ||
    run.status === 'compensation_failed'
  ) {
    throw new WorkflowRunFailedError(run.error?.message)
  }
  if (run.status === 'cancelled') {
    throw new WorkflowRunCancelledError()
  }
  return run.output
}
