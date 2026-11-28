import { PikkuError, addError } from '../../errors/error-handler.js'
import type { ApprovalOutcome } from './workflow.types.js'

/**
 * Thrown to unwind a run that cannot continue on this tick. Not a failure:
 * the run resumes from its recorded step state.
 */
export class WorkflowAsyncException extends Error {
  constructor(
    public readonly runId: string,
    public readonly stepName: string
  ) {
    super(`Workflow paused at step: ${stepName}`)
    this.name = 'WorkflowAsyncException'
  }
}

/**
 * Thrown by a workflow body to cancel its own run: the run waits for the steps in
 * flight, then undoes what it completed, or else is `cancelled` with `reason`.
 */
export class WorkflowCancelledException extends Error {
  constructor(
    public readonly runId: string,
    public readonly reason?: string
  ) {
    super(reason || 'Workflow cancelled')
    this.name = 'WorkflowCancelledException'
  }
}

/**
 * Ends a pass whose run has been stopped by something else. Not a request to
 * cancel: that is `WorkflowCancelledException`.
 */
export class WorkflowRunStopSignal extends Error {
  constructor(public readonly runId: string) {
    super('Workflow cancelled')
    this.name = 'WorkflowRunStopSignal'
  }
}

const thrownByStep = new WeakSet<WorkflowCancelledException>()

/** Remember that a step's own function threw `error`, if it is a cancel. */
export const noteStepError = (error: unknown): void => {
  if (error instanceof WorkflowCancelledException) thrownByStep.add(error)
}

export const wasThrownByStep = (error: unknown): boolean =>
  error instanceof WorkflowCancelledException && thrownByStep.has(error)

/**
 * Thrown to stop a run that is now waiting to be resumed — a `suspend`, an approval gate. Not a failure.
 */
export class WorkflowSuspendedException extends Error {
  constructor(
    public readonly runId: string,
    public readonly reason: string
  ) {
    super(reason || 'Workflow suspended')
    this.name = 'WorkflowSuspendedException'
  }
}

/** A step could not be queued; the queue's error is the `cause`. */
export class WorkflowDispatchException extends Error {
  constructor(
    public readonly runId: string,
    public readonly stepName: string,
    options?: { cause?: unknown }
  ) {
    super(
      `Failed to dispatch workflow step '${stepName}' (run ${runId})`,
      options
    )
    this.name = 'WorkflowDispatchException'
  }
}

/** No workflow is registered under the name asked for. Responds 404. */
export class WorkflowNotFoundError extends PikkuError {
  constructor(name: string) {
    super(`Workflow not found: ${name}`)
  }
}
addError(WorkflowNotFoundError, {
  status: 404,
  message: 'Workflow not found.',
})

/** No run exists with the id asked for. Responds 404. */
export class WorkflowRunNotFoundError extends PikkuError {
  constructor(runId: string) {
    super(`Workflow run not found: ${runId}`)
  }
}
addError(WorkflowRunNotFoundError, {
  status: 404,
  message: 'Workflow run not found.',
})

export class WorkflowRunFailedError extends PikkuError {
  public payload: { message?: string }
  constructor(message?: string) {
    super(`Workflow run failed: ${message ?? 'unknown'}`)
    this.payload = { message }
  }
}
addError(WorkflowRunFailedError, {
  status: 422,
  message: 'Workflow run failed.',
})

export class WorkflowRunCancelledError extends PikkuError {
  constructor() {
    super('Workflow was cancelled')
  }
}
addError(WorkflowRunCancelledError, {
  status: 409,
  message: 'Workflow was cancelled.',
})

/**
 * The approval gate already has a recorded outcome, so a second decision is refused. Responds 409.
 */
export class WorkflowApprovalResolvedError extends PikkuError {
  public payload: {
    reason: string
    outcome: ApprovalOutcome<unknown>['status'] | 'cancelled'
  }
  constructor(
    reason: string,
    outcome: ApprovalOutcome<unknown>['status'] | 'cancelled'
  ) {
    super(`Approval already ${outcome}: ${reason}`)
    this.payload = { reason, outcome }
  }
}
addError(WorkflowApprovalResolvedError, {
  status: 409,
  message: 'Approval has already been resolved.',
})

/**
 * A queued step named a different function from the one the workflow recorded
 * when it dispatched the step, so the worker refuses to run it. Responds 409.
 */
export class WorkflowStepFunctionMismatchError extends PikkuError {
  constructor(
    public readonly runId: string,
    public readonly stepName: string
  ) {
    super(
      `Workflow step '${stepName}' (run ${runId}) was dispatched with a different function`
    )
  }
}
addError(WorkflowStepFunctionMismatchError, {
  status: 409,
  message: 'Workflow step was dispatched with a different function.',
})

/**
 * The step's worker was lost and nothing will run the step again: it has no
 * attempts left to hand out, or its run was stopped. Failing here is the loud end
 * of the loop: without it the step would be re-claimed and abandoned forever.
 */
export class WorkflowStepLeaseExpiredError extends PikkuError {
  constructor(
    public readonly runId: string,
    public readonly stepName: string,
    public readonly attemptCount: number,
    outOfAttempts = true
  ) {
    super(
      outOfAttempts
        ? `Workflow step '${stepName}' (run ${runId}) lost its worker on every one of its ${attemptCount} attempts: the last lease expired with the step still running`
        : `Workflow step '${stepName}' (run ${runId}) lost its worker on attempt ${attemptCount} and is not run again, because the run was stopped: the lease expired with the step still running`
    )
  }
}
addError(WorkflowStepLeaseExpiredError, {
  status: 500,
  message: 'Workflow step lost its worker and is not run again.',
})

/**
 * A write from a dispatch that no longer owns its step: another dispatch claimed
 * it as a newer attempt, or the step has already moved on. Whoever moved it owns
 * the outcome, so the late one is dropped rather than recorded over it.
 */
export class WorkflowStepSupersededError extends PikkuError {
  constructor(
    public readonly stepId: string,
    public readonly attempt?: number
  ) {
    super(
      attempt === undefined
        ? `Workflow step ${stepId}: the write was superseded, because the step has moved on`
        : `Workflow step ${stepId}: attempt ${attempt} was superseded, because the step has moved on`
    )
  }
}
addError(WorkflowStepSupersededError, {
  status: 409,
  message: 'Workflow step was claimed by a newer attempt.',
})

/**
 * The abort reason of a step's `signal` once its run has been cancelled.
 * Responds 409.
 */
export class WorkflowStepCancelledError extends PikkuError {
  constructor(public readonly runId: string) {
    super(`Workflow run ${runId} was cancelled`)
  }
}
addError(WorkflowStepCancelledError, {
  status: 409,
  message: 'Workflow was cancelled.',
})

/**
 * An attempt of a step ran past its `timeout`. It is the abort reason of the
 * step's `signal`, and the error the attempt fails with.
 */
export class WorkflowStepTimeoutError extends PikkuError {
  constructor(
    public readonly runId: string,
    public readonly stepName: string,
    public readonly timeoutMs: number
  ) {
    super(
      `Workflow step '${stepName}' (run ${runId}) timed out after ${timeoutMs}ms`
    )
  }
}
addError(WorkflowStepTimeoutError, {
  status: 500,
  message: 'Workflow step timed out.',
})

/** A step that was not started because its run had been stopped. */
export class WorkflowRunStoppedError extends PikkuError {
  constructor(
    public readonly runId: string,
    public readonly stepName: string
  ) {
    super(
      `Workflow step '${stepName}' (run ${runId}) was not run: the run had been stopped`
    )
  }
}
addError(WorkflowRunStoppedError, {
  status: 409,
  message: 'Workflow run was stopped.',
})

/** A step's dispatch ends this way when a child run will complete the step. */
export class ChildWorkflowStartedException extends Error {
  name = 'ChildWorkflowStartedException'
  constructor(
    public parentRunId: string,
    public stepId: string,
    public childRunId: string
  ) {
    super(`Child workflow started: ${childRunId}`)
  }
}

export class WorkflowStepNameNotString extends Error {
  constructor(stepName: unknown) {
    super(`Workflow step name must be a string. Received: ${typeof stepName}`)
  }
}
