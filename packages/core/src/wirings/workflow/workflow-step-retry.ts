import { getDurationInMilliseconds } from '../../time-utils.js'
import { DEFAULT_STEP_LEASE_MS, hasStepRetry } from './workflow-constants.js'
import { startStepLeaseRefresh } from './workflow-step-lease.js'
import { takeBackFailedStep } from './workflow-step-claim.js'
import type { StepState, WorkflowStepOptions } from './workflow.types.js'

/** What running a step's retries in-process needs from the workflow service. */
export type StepRetryStore = {
  setStepRunning(stepId: string): Promise<void>
  refreshStepLease(
    stepId: string,
    leaseMs: number | null,
    attempt?: number
  ): Promise<boolean>
  setStepResult(stepId: string, result: any): Promise<void>
  setStepError(stepId: string, error: Error): Promise<void>
  createRetryAttempt(
    failedStepId: string,
    status: 'pending' | 'running'
  ): Promise<StepState>
}

/**
 * Spend a step's retry budget here and now, rather than by handing the run back
 * to the orchestrator between attempts. For an inline run there is nothing to
 * hand it back to. Nothing ends the run between attempts either, so a forward
 * step passes `beforeAttempt` to stop once the run has been cancelled.
 *
 * The step holds a lease while it works, renewed like a queued step's, so a
 * pass that dies leaves a lease that lapses: the next pass can tell that step
 * from one another process is still working, and take it back.
 *
 * `retries` counts what follows the first attempt, as it does on the queue, so
 * a step gets `retries + 1` attempts.
 */
export const runInlineRetryLoop = async (
  store: StepRetryStore,
  stepState: StepState,
  retries: number,
  retryDelay: WorkflowStepOptions['retryDelay'],
  doWork: (currentStepState: StepState) => Promise<any>,
  onError?: (error: unknown, attempt: StepState) => Promise<void>,
  beforeAttempt?: () => Promise<void>
): Promise<any> => {
  let currentStepState = await takeBackFailedStep(store, stepState)
  while (true) {
    await beforeAttempt?.()
    let result: any
    let stopLeaseRefresh: (() => Promise<void>) | undefined
    try {
      await store.setStepRunning(currentStepState.stepId)
      const { stepId, attemptCount } = currentStepState
      await store.refreshStepLease(stepId, DEFAULT_STEP_LEASE_MS, attemptCount)
      stopLeaseRefresh = startStepLeaseRefresh(
        stepId,
        DEFAULT_STEP_LEASE_MS,
        () =>
          store.refreshStepLease(stepId, DEFAULT_STEP_LEASE_MS, attemptCount)
      )
      result = await doWork(currentStepState)
      await stopLeaseRefresh()
      stopLeaseRefresh = undefined
    } catch (error: any) {
      await stopLeaseRefresh?.()
      if (onError) await onError(error, currentStepState)

      await store.setStepError(currentStepState.stepId, error)

      if (!hasStepRetry(currentStepState.attemptCount, retries)) {
        throw error
      }
      currentStepState = await store.createRetryAttempt(
        currentStepState.stepId,
        'pending'
      )
      if (retryDelay) {
        await new Promise((resolve) =>
          setTimeout(resolve, getDurationInMilliseconds(retryDelay))
        )
      }
      continue
    }
    // Outside the try: the work is done, so failing to record it must not
    // count as a failed attempt and run the work again.
    await store.setStepResult(currentStepState.stepId, result)
    return result
  }
}
