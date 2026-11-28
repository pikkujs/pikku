import type { SerializedError } from '../../errors/serialized-error.js'
import type { PikkuRPC } from '../rpc/rpc-types.js'
import type { CompensatingFor } from './dsl/workflow-dsl.types.js'
import {
  DEFAULT_STEP_RETRIES,
  NO_COMPENSATE_STATE_PREFIX,
  RUN_STATUS_SOURCES,
  STEP_SOURCES,
  DRIVEN_RUN_STATUSES,
  UNWIND_ENTRY_STATUSES,
  WORKFLOW_CANCELLED_CODE,
  WORKFLOW_TERMINAL_STATES,
  isRunStopped,
  compensationStepName,
} from './workflow-constants.js'
import { pikkuState } from '../../pikku-state.js'
import type { Logger } from '../../services/logger.js'
import { resolveNamespace } from '../rpc/rpc-runner.js'
import { runningStepLease } from './workflow-step-lease.js'
import { isQueuedFunction } from './workflow-queue-routing.js'
import { throwIfLeaseLost, throwIfNotOwned } from './workflow-lost-lease.js'
import type { StepAttempt } from './workflow-step-signal.js'
import { isWorkflowName } from './workflow-meta-resolver.js'
import { planUnwind, type UnwindRecord } from './workflow-unwind-plan.js'
import type {
  StepState,
  WorkflowRun,
  StepStatus,
  WorkflowStatus,
  WorkflowStepOptions,
} from './workflow.types.js'

export type CompensationStepOutcome = 'done' | 'waiting' | 'stuck'

export interface UnwindHost {
  /** Aborts if the run lease this unwind is driven under is lost. */
  leaseLost?: AbortSignal
  getRun(runId: string): Promise<WorkflowRun | null>
  getRunSteps(runId: string): Promise<UnwindRecord[]>
  getRunState(runId: string): Promise<Record<string, unknown>>
  hasCompensation(record: UnwindRecord): boolean
  isChildWorkflow(record: UnwindRecord): boolean
  runCompensationStep(
    runId: string,
    forward: UnwindRecord,
    compensatingFor: CompensatingFor
  ): Promise<CompensationStepOutcome>
  finish(
    run: WorkflowRun,
    from: readonly WorkflowStatus[],
    status: WorkflowStatus,
    output: unknown,
    error: SerializedError | undefined
  ): Promise<void>
  /**
   * Cancel the children of a cancelled run, and end whatever of it can be ended
   * at once: its steps not started yet, and its gates. Safe to repeat, and to
   * call without the run's lease.
   */
  stopCancelledSteps(runId: string): Promise<void>
  /** The outcome of a child step that ends the unwind of its parent. */
  failedChildCompensation(
    runId: string
  ): Promise<ChildCompensationInfo | undefined>
  /** Move a cancelling run on to undo what it did. */
  enterCompensation(run: WorkflowRun): Promise<void>
  /**
   * Settle the awaited forward steps that nothing else will. Resolves `true` if
   * the unwind is to be planned again.
   */
  settleInFlight(runId: string, stepNames: string[]): Promise<boolean>
}

const UNWINDING: readonly WorkflowStatus[] = ['compensating']
const CANCELLING: readonly WorkflowStatus[] = ['cancelling']

export const compensatingForStep = (
  forward: Pick<UnwindRecord, 'status' | 'result' | 'error' | 'stepName'>
): CompensatingFor =>
  forward.status === 'succeeded'
    ? { ok: true, output: forward.result, stepName: forward.stepName }
    : {
        ok: false,
        output: null,
        error: forward.error ?? {
          message:
            forward.status === 'cancelled' ? 'step cancelled' : 'step failed',
        },
        stepName: forward.stepName,
      }

export const skippedSteps = (state: Record<string, unknown>): Set<string> =>
  new Set(
    Object.keys(state)
      .filter((k) => k.startsWith(NO_COMPENSATE_STATE_PREFIX) && state[k])
      .map((k) => k.slice(NO_COMPENSATE_STATE_PREFIX.length))
  )

/**
 * A compensation run here that is `failed` with retries left lost its driver
 * before the next attempt was created. The queue spends a queued one's.
 */
const failedCompensationResumes = ({
  rpcName,
  attemptCount,
  retries = DEFAULT_STEP_RETRIES,
}: Pick<UnwindRecord, 'rpcName' | 'attemptCount' | 'retries'>): boolean =>
  !!rpcName &&
  attemptCount !== undefined &&
  attemptCount <= retries &&
  !isQueuedFunction(rpcName)

const readUnwindPlan = async (host: UnwindHost, runId: string) => {
  const [records, state] = await Promise.all([
    host.getRunSteps(runId),
    host.getRunState(runId),
  ])
  return planUnwind({
    records,
    skip: skippedSteps(state),
    hasCompensation: host.hasCompensation,
    isChildWorkflow: host.isChildWorkflow,
    resumesFailed: failedCompensationResumes,
  })
}

/**
 * Finish a run with the outcome of a child that left nothing for it to undo: one
 * whose compensation failed, or that rested at a milestone of its own.
 */
const finishWithChild = async (
  host: UnwindHost,
  run: WorkflowRun,
  from: readonly WorkflowStatus[],
  child: ChildCompensationInfo,
  cause: SerializedError | undefined
): Promise<void> => {
  if (child.status === 'compensation_failed') {
    await host.finish(
      run,
      from,
      'compensation_failed',
      { stuckSteps: child.stuckSteps },
      cause
    )
  } else {
    await host.finish(
      run,
      from,
      'compensated',
      { restedAt: child.restedAt },
      cause
    )
  }
}

export const wouldCompensate = async (
  host: UnwindHost,
  runId: string
): Promise<boolean> => {
  const plan = await readUnwindPlan(host, runId)
  return (
    plan.candidates.length > 0 || plan.inFlight.length > 0 || !!plan.restedAt
  )
}

const endsUnwind = (
  child: ChildCompensationInfo | undefined
): child is ChildCompensationInfo =>
  child?.status === 'compensation_failed' ||
  (child?.status === 'compensated' && !!child.restedAt)

export const driveUnwind = async (
  host: UnwindHost,
  runId: string
): Promise<'waiting' | 'finished'> => {
  for (;;) {
    const run = await host.getRun(runId)
    if (!run || WORKFLOW_TERMINAL_STATES.has(run.status)) return 'finished'
    const cancelling = run.status === 'cancelling'
    if (cancelling) await host.stopCancelledSteps(runId)

    const plan = await readUnwindPlan(host, runId)

    throwIfLeaseLost(host.leaseLost)
    if (plan.inFlight.length > 0) {
      const settled =
        DRIVEN_RUN_STATUSES.includes(run.status) &&
        (await host.settleInFlight(
          runId,
          plan.inFlight.map((step) => step.stepName)
        ))
      if (settled) continue
      return 'waiting'
    }

    if (cancelling) {
      const child = await host.failedChildCompensation(runId)
      throwIfLeaseLost(host.leaseLost)
      if (endsUnwind(child)) {
        await finishWithChild(host, run, CANCELLING, child, run.error)
        return 'finished'
      }
      if (plan.candidates.length === 0 && !plan.restedAt) {
        await host.finish(run, CANCELLING, 'cancelled', undefined, run.error)
        return 'finished'
      }
      await host.enterCompensation(run)
      continue
    }

    // Held back by `beginUnwind` while forward steps were in flight.
    const child = (run.error as UnwindCause | undefined)?.childCompensation
    if (run.status === 'compensating' && endsUnwind(child)) {
      await finishWithChild(host, run, UNWINDING, child, run.error)
      return 'finished'
    }

    if (plan.ready.length > 0) {
      let progressed = false
      for (const forward of plan.ready) {
        throwIfLeaseLost(host.leaseLost)
        const outcome = await host.runCompensationStep(
          runId,
          forward,
          compensatingForStep(forward)
        )
        if (outcome !== 'waiting') progressed = true
      }
      if (progressed) continue
      return 'waiting'
    }

    if (!plan.settled) return 'waiting'

    if (plan.stuck.length > 0) {
      await host.finish(
        run,
        UNWINDING,
        'compensation_failed',
        { stuckSteps: plan.stuck },
        run.error
      )
    } else if (plan.compensated || plan.restedAt) {
      const restedAt = plan.childRestedAt ?? plan.restedAt
      await host.finish(
        run,
        UNWINDING,
        'compensated',
        restedAt ? { restedAt } : undefined,
        run.error
      )
    } else {
      // A cancelled run with nothing to undo is still cancelled, not failed.
      const status =
        run.error?.code === WORKFLOW_CANCELLED_CODE ? 'cancelled' : 'failed'
      await host.finish(run, UNWINDING, status, undefined, run.error)
    }
    return 'finished'
  }
}

export const compensationRpcName = (rpcName: string): string =>
  `${rpcName}:compensate`

export interface CompensationApi {
  settleInFlight: UnwindHost['settleInFlight']
  /** `UnwindHost.stopCancelledSteps`, given how to cancel a child run. */
  stopCancelledSteps(
    runId: string,
    cancelChild: (childRunId: string) => Promise<unknown>
  ): Promise<void>
  logger(): Logger | undefined
  /** Aborts if the run lease the caller holds is lost. */
  leaseLost?: AbortSignal
  getRun(runId: string): Promise<WorkflowRun | null>
  getRunSteps(runId: string): Promise<UnwindRecord[]>
  getRunState(runId: string): Promise<Record<string, unknown>>
  transitionRunStatus(
    runId: string,
    from: readonly WorkflowStatus[],
    status: WorkflowStatus,
    output?: unknown,
    error?: SerializedError
  ): Promise<boolean>
  loadStep(
    runId: string,
    stepName: string,
    create: () => Promise<StepState>
  ): Promise<StepState>
  insertStepState(
    runId: string,
    stepName: string,
    rpcName: string | null,
    data: unknown,
    options: WorkflowStepOptions,
    fromStepName: string
  ): Promise<StepState>
  dispatchStep(
    runId: string,
    stepName: string,
    rpcName: string,
    data: unknown,
    options: WorkflowStepOptions,
    fromStepName: string
  ): Promise<boolean>
  setStepScheduled(stepId: string): Promise<void>
  createRetryAttempt(
    failedStepId: string,
    status: 'pending' | 'running',
    attempt?: number
  ): Promise<StepState>
  /** A row left `running` was lost mid-way, and is retried as a new attempt. */
  runInline(
    runId: string,
    stepName: string,
    stepState: StepState,
    retries: number,
    retryDelay: WorkflowStepOptions['retryDelay'],
    work: (current: StepState, attempt?: StepAttempt) => Promise<unknown>
  ): Promise<unknown>
  invoke(
    runId: string,
    stepName: string,
    stepState: StepState,
    rpcName: string,
    data: unknown,
    compensatingFor: CompensatingFor,
    signal?: AbortSignal
  ): Promise<unknown>
  failOrUnwind(run: WorkflowRun, error: Error): Promise<unknown>
  /** Whether a pass or driver in this process is working the step. */
  isStepOpen(runId: string, stepName: string): boolean
  holdOpenStep<T>(
    runId: string,
    stepName: string,
    work: () => Promise<T>
  ): Promise<T>
  /** `driveUnwind` under the run's lease, taken here unless the caller holds it. */
  drive(runId: string): Promise<'waiting' | 'finished'>
  setStepResult(
    stepId: string,
    result: unknown,
    attempt?: number,
    from?: readonly StepStatus[]
  ): Promise<void>
  setStepError(
    stepId: string,
    error: Error,
    attempt?: number,
    from?: readonly StepStatus[]
  ): Promise<void>
  notifyParent(run: WorkflowRun, error: Error): Promise<void>
  hasCompensation(record: UnwindRecord): boolean
  isChildWorkflow(record: UnwindRecord): boolean
}

export const createUnwindHost = (api: CompensationApi): UnwindHost => ({
  leaseLost: api.leaseLost,
  getRun: (id) => api.getRun(id),
  getRunSteps: (id) => api.getRunSteps(id),
  getRunState: (id) => api.getRunState(id),
  hasCompensation: (r) => api.hasCompensation(r),
  isChildWorkflow: (r) => api.isChildWorkflow(r),
  settleInFlight: (...args) => api.settleInFlight(...args),
  stopCancelledSteps: (runId) => stopSteps(api, runId),
  failedChildCompensation: (runId) => failedChildCompensation(api, runId),
  enterCompensation: async (run) => {
    await api.transitionRunStatus(
      run.id,
      CANCELLING,
      'compensating',
      undefined,
      run.error
    )
  },
  runCompensationStep: (runId, forward, compensatingFor) =>
    api.isChildWorkflow(forward)
      ? compensateChildStep(api, runId, forward)
      : compensateFunctionStep(api, runId, forward, compensatingFor),
  finish: async (run, from, status, output, error) => {
    // Refused: another writer settled the run, and tells the parent itself.
    if (!(await api.transitionRunStatus(run.id, from, status, output, error))) {
      return
    }
    const settled = (await api.getRun(run.id)) ?? run
    await api.notifyParent(
      settled,
      (status === 'cancelled' && childRunFailure(settled)) ||
        childCompensationError(status, output, error)
    )
  },
})

/** A cancelled child's parent has a say in its reason, which the child keeps. */
const stopSteps = (api: CompensationApi, runId: string): Promise<void> =>
  api.stopCancelledSteps(runId, async (childRunId) => {
    const reason = (await api.getRun(runId))?.error?.message
    await cancelRunAndDrive(api, childRunId, reason)
  })

export const childCompensationError = (
  status: WorkflowStatus,
  output: unknown,
  error: SerializedError | undefined
): Error & { childCompensation: ChildCompensationInfo } => {
  const source = output as
    { restedAt?: string; stuckSteps?: Array<{ stepName: string }> } | undefined
  const message =
    status === 'compensation_failed'
      ? `Sub-workflow compensation failed at ${source?.stuckSteps?.map((s) => s.stepName).join(', ')}`
      : error?.message || 'Sub-workflow failed'
  return Object.assign(new Error(message), {
    childCompensation: { status, ...(source ?? {}) } as ChildCompensationInfo,
  })
}

const compensateFunctionStep = async (
  api: CompensationApi,
  runId: string,
  forward: UnwindRecord,
  compensatingFor: CompensatingFor
): Promise<CompensationStepOutcome> => {
  const stepName = compensationStepName(forward.stepName)
  const rpcName = compensationRpcName(forward.rpcName!)
  const options: WorkflowStepOptions = {
    retries: forward.retries ?? DEFAULT_STEP_RETRIES,
  }
  const state = await api.loadStep(runId, stepName, () =>
    api.insertStepState(
      runId,
      stepName,
      rpcName,
      forward.data,
      options,
      forward.stepName
    )
  )
  if (state.status === 'succeeded') return 'done'
  if (
    state.status === 'failed' &&
    !failedCompensationResumes({ ...state, rpcName, retries: options.retries })
  ) {
    return 'stuck'
  }
  if (state.status === 'scheduled') return 'waiting'
  if (api.isStepOpen(runId, stepName)) return 'waiting'
  const lease = runningStepLease(state)
  if (lease === 'held') return 'waiting'

  const dispatched = await api.dispatchStep(
    runId,
    stepName,
    rpcName,
    forward.data,
    options,
    forward.stepName
  )
  if (dispatched) {
    if (lease !== 'lapsed') await api.setStepScheduled(state.stepId)
    return 'waiting'
  }

  return api.holdOpenStep(runId, stepName, async () => {
    // Outside the try: `stuck` for a row the plan still sees retries on would
    // bring the drive straight back to it.
    const current =
      state.status === 'failed'
        ? await api.createRetryAttempt(
            state.stepId,
            'pending',
            state.attemptCount
          )
        : state

    try {
      await api.runInline(
        runId,
        stepName,
        current,
        options.retries!,
        undefined,
        (current, attempt) =>
          api.invoke(
            runId,
            stepName,
            current,
            rpcName,
            forward.data,
            compensatingFor,
            attempt?.signal
          )
      )
      return 'done'
    } catch (error) {
      throwIfNotOwned(error, api.leaseLost)
      return 'stuck'
    }
  })
}

const compensateChildStep = async (
  api: CompensationApi,
  runId: string,
  forward: UnwindRecord
): Promise<CompensationStepOutcome> => {
  const stepName = compensationStepName(forward.stepName)
  const state = await api.loadStep(runId, stepName, () =>
    api.insertStepState(
      runId,
      stepName,
      null,
      { childRunId: forward.childRunId },
      { retries: 0 },
      forward.stepName
    )
  )
  if (state.status === 'succeeded') return 'done'
  if (state.status === 'failed') return 'stuck'
  // A child's row has no function of its own, so it is settled as it stands.
  const settle = (result: unknown) =>
    api.setStepResult(
      state.stepId,
      result,
      state.attemptCount,
      STEP_SOURCES.unsettled
    )
  if (!forward.childRunId) {
    await settle(undefined)
    return 'done'
  }

  const child = await api.getRun(forward.childRunId)
  if (child?.status === 'completed') {
    await api.failOrUnwind(child, new Error('unwind'))
  }
  const after = await api.getRun(forward.childRunId)
  throwIfLeaseLost(api.leaseLost)
  switch (after?.status) {
    case 'compensated': {
      const restedAt = (after.output as { restedAt?: string } | undefined)
        ?.restedAt
      await settle(restedAt ? { restedAt } : undefined)
      return 'done'
    }
    case 'compensation_failed':
      await api.setStepError(
        state.stepId,
        new Error('child compensation failed'),
        state.attemptCount,
        STEP_SOURCES.unsettled
      )
      return 'stuck'
    case 'failed':
    case 'cancelled':
      await settle(undefined)
      return 'done'
    default:
      return 'waiting'
  }
}

export const functionHasCompensation = (rpcName: string): boolean => {
  const funcId = pikkuState(null, 'rpc', 'meta')[rpcName]
  const local = pikkuState(null, 'function', 'meta')[
    typeof funcId === 'string' ? funcId : rpcName
  ]
  if (local) return local.compensate === true
  const resolved = resolveNamespace(rpcName)
  return resolved
    ? pikkuState(resolved.package, 'function', 'meta')[resolved.function]
        ?.compensate === true
    : false
}

export const isChildWorkflowRecord = (record: UnwindRecord): boolean =>
  !!record.rpcName && isWorkflowName(record.rpcName)

export const recordHasCompensation = (record: UnwindRecord): boolean =>
  isChildWorkflowRecord(record)
    ? !!record.childRunId
    : !!record.rpcName && functionHasCompensation(record.rpcName)

export interface ChildCompensationInfo {
  status: WorkflowStatus
  restedAt?: string
  stuckSteps?: Array<{ stepName: string; error: string }>
}

export type UnwindCause = SerializedError & {
  childCompensation?: ChildCompensationInfo
}

export const childRunFailure = (childRun: WorkflowRun): Error | null => {
  switch (childRun.status) {
    case 'failed':
      return new Error(childRun.error?.message || 'Sub-workflow failed')
    case 'cancelled':
      return new Error('Sub-workflow was cancelled')
    case 'compensated':
    case 'compensation_failed':
      return childCompensationError(
        childRun.status,
        childRun.output,
        childRun.error
      )
    default:
      return null
  }
}

/**
 * The error carrying a child's compensation outcome does not survive a step
 * boundary, so a queued parent finds it again from the failed child step.
 */
const failedChildCompensation = async (
  api: CompensationApi,
  runId: string
): Promise<ChildCompensationInfo | undefined> => {
  const steps = await api.getRunSteps(runId)
  let rested: ChildCompensationInfo | undefined
  for (const step of steps) {
    const unfinished = step.status === 'failed' || step.status === 'cancelled'
    if (!unfinished || !step.childRunId) continue
    const child = await api.getRun(step.childRunId)
    if (child?.status === 'compensation_failed') {
      return childCompensationError(child.status, child.output, child.error)
        .childCompensation
    }
    if (child?.status === 'compensated') {
      rested ??= childCompensationError(
        child.status,
        child.output,
        child.error
      ).childCompensation
    }
  }
  return rested
}

export const beginUnwind = async (
  api: CompensationApi,
  host: UnwindHost,
  run: WorkflowRun,
  cause: UnwindCause
): Promise<'unwinding' | 'finished' | 'not-needed'> => {
  const child =
    cause.childCompensation ?? (await failedChildCompensation(api, run.id))
  const { inFlight } = await readUnwindPlan(host, run.id)
  throwIfLeaseLost(api.leaseLost)
  if (endsUnwind(child) && inFlight.length === 0) {
    await finishWithChild(host, run, UNWIND_ENTRY_STATUSES, child, cause)
    return 'finished'
  }
  const recorded = endsUnwind(child)
    ? { ...cause, childCompensation: child }
    : cause
  if (!endsUnwind(child) && !(await wouldCompensate(host, run.id))) {
    return 'not-needed'
  }
  throwIfLeaseLost(api.leaseLost)

  const entered = await api.transitionRunStatus(
    run.id,
    UNWIND_ENTRY_STATUSES,
    'compensating',
    undefined,
    recorded
  )
  if (!entered) return 'finished'
  return (await api.drive(run.id)) === 'waiting' ? 'unwinding' : 'finished'
}

export const isUnwound = (status: string | undefined): boolean =>
  status === 'compensating' ||
  status === 'compensated' ||
  status === 'compensation_failed'

/**
 * The status of a run that can no longer take an outcome from a pass of its
 * own. An unwind that stopped to wait on the steps in flight is finished here:
 * those steps were this pass's, and nothing else will wake an inline run.
 */
export const settleStoppedRun = async (
  api: CompensationApi,
  runId: string
): Promise<WorkflowStatus | undefined> => {
  const status = (await api.getRun(runId))?.status
  if (!status || !isRunStopped(status)) return undefined
  if (DRIVEN_RUN_STATUSES.includes(status)) {
    await api.drive(runId)
  }
  return status
}

export const failRunOrUnwind = async (
  api: CompensationApi,
  run: WorkflowRun,
  error: Error & { code?: string; childCompensation?: ChildCompensationInfo },
  onFailed: () => Promise<void>
): Promise<'unwinding' | 'finished' | 'failed'> => {
  const cause: UnwindCause = {
    message: error.message,
    stack: error.stack,
    code: error.code,
    ...(error.childCompensation
      ? { childCompensation: error.childCompensation }
      : {}),
  }
  const outcome = await beginUnwind(api, createUnwindHost(api), run, cause)
  if (outcome !== 'not-needed') return outcome
  throwIfLeaseLost(api.leaseLost)
  const failed = await api.transitionRunStatus(
    run.id,
    run.status === 'completed'
      ? [...RUN_STATUS_SOURCES.failed, 'completed']
      : RUN_STATUS_SOURCES.failed,
    'failed',
    undefined,
    cause
  )
  if (!failed) return 'finished'
  await onFailed()
  return 'failed'
}

type FailingService = {
  getRun(runId: string): Promise<WorkflowRun | null>
  failOrUnwind(
    run: WorkflowRun,
    error: Error,
    rpcService: PikkuRPC,
    leaseHeld?: boolean,
    leaseLost?: AbortSignal
  ): Promise<unknown>
}

/** Fail a run that is still open, undoing first whatever it completed. */
export const failOpenRun = async (
  service: FailingService,
  runId: string,
  error: SerializedError,
  rpcService: PikkuRPC
): Promise<void> => {
  const run = await service.getRun(runId)
  if (!run || isRunStopped(run.status)) return
  const cause = Object.assign(new Error(error.message), error)
  await service.failOrUnwind(run, cause, rpcService)
}

/** `failOrUnwind` over a run its pass had already written `completed`. */
export const failCompletedRun = async (
  service: FailingService,
  runId: string,
  error: Error,
  rpcService: PikkuRPC,
  leaseLost?: AbortSignal
): Promise<void> => {
  const run = (await service.getRun(runId))!
  await service.failOrUnwind(run, error, rpcService, true, leaseLost)
}

/** The status of a run whose cancel could not be driven on. */
const statusAfterFailedDrive = async (
  api: CompensationApi,
  runId: string
): Promise<WorkflowStatus | undefined> => {
  try {
    return (await api.getRun(runId))?.status
  } catch {
    return 'cancelling'
  }
}

/**
 * Move a run to `cancelling`, from which only its unwind moves it on. Resolves
 * `false` for a run that something else has stopped.
 */
export const acceptCancel = (
  store: Pick<CompensationApi, 'transitionRunStatus'>,
  runId: string,
  reason?: string
): Promise<boolean> =>
  store.transitionRunStatus(
    runId,
    RUN_STATUS_SOURCES.cancelling,
    'cancelling',
    undefined,
    {
      message: reason || 'Workflow cancelled',
      stack: '',
      code: WORKFLOW_CANCELLED_CODE,
    }
  )

/**
 * Accept a cancel and drive it as far as it goes. Once the run is `cancelling`
 * the cancel has taken effect, so nothing here throws after that: whatever is
 * left is for a driver. A run already cancelling or going back is left as it is.
 */
export const cancelRunAndDrive = async (
  api: CompensationApi,
  runId: string,
  reason?: string
): Promise<WorkflowStatus | undefined> => {
  const run = await api.getRun(runId)
  if (!run) return undefined
  if (!RUN_STATUS_SOURCES.cancelling.includes(run.status)) return run.status
  const cancelled = await acceptCancel(api, runId, reason)
  if (!cancelled) return (await api.getRun(runId))?.status
  try {
    // Read after the write above, which `startLinkedChildRun` and every step
    // start rely on.
    await stopSteps(api, runId)
    await api.drive(runId)
    return (await api.getRun(runId))?.status
  } catch (error) {
    api
      .logger()
      ?.error(
        `Workflow run ${runId}: cancelled, but could not be driven to its end`,
        error
      )
    return statusAfterFailedDrive(api, runId)
  }
}
