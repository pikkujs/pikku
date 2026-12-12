import {
  WorkflowAsyncException,
  WorkflowCancelledException,
  WorkflowDispatchException,
  WorkflowStepFunctionMismatchError,
  WorkflowStepLeaseExpiredError,
  WorkflowStepSupersededError,
  WorkflowSuspendedException,
} from './workflow-errors.js'

/** Ends a compiled workflow with a value, the way a `return` ends a body. */
export class Returned {
  constructor(readonly value: unknown) {}
}

/**
 * Most significant first: how a run stops outranks how a step is still
 * pending, and both outrank a failure of the workflow's own work.
 */
const CONTROL_FLOW = [
  WorkflowCancelledException,
  WorkflowSuspendedException,
  WorkflowDispatchException,
  WorkflowStepSupersededError,
  WorkflowStepFunctionMismatchError,
  WorkflowStepLeaseExpiredError,
  WorkflowAsyncException,
  Returned,
]

const isChildStarted = (error: unknown): boolean =>
  error instanceof Error && error.name === 'ChildWorkflowStartedException'

/**
 * What a `catch` may not see: how the run pauses, suspends, stops or ends,
 * rather than a failure of the workflow's own work.
 */
export const isControlFlow = (error: unknown): boolean =>
  CONTROL_FLOW.some((type) => error instanceof type) || isChildStarted(error)

const significance = (error: unknown): number => {
  const rank = CONTROL_FLOW.findIndex((type) => error instanceof type)
  if (rank !== -1) return rank
  return isChildStarted(error) ? CONTROL_FLOW.length - 1 : CONTROL_FLOW.length
}

export const mostSignificantError = (errors: readonly unknown[]): unknown =>
  errors.reduce((best, error) =>
    significance(error) < significance(best) ? error : best
  )

/**
 * Waits for every promise to settle before answering, so no branch is left
 * running behind a pass that has already moved on.
 */
export const settleAll = <T>(
  promises: readonly (T | Promise<T>)[]
): Promise<PromiseSettledResult<T>[]> => Promise.allSettled(promises)

/** Like `Promise.all`, but only after every promise has settled; rejects with the most significant error. */
export const allSettledOrThrow = async <T>(
  promises: readonly (T | Promise<T>)[]
): Promise<T[]> => {
  const settled = await settleAll(promises)
  const failures = settled.filter(
    (result): result is PromiseRejectedResult => result.status === 'rejected'
  )
  if (failures.length > 0) {
    throw mostSignificantError(failures.map((failure) => failure.reason))
  }
  return settled.map((result) => (result as PromiseFulfilledResult<T>).value)
}
