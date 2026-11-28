import type { AbortScope } from '../../function/abort-scope.js'
import type { Logger } from '../../services/logger.js'
import { pikkuState } from '../../pikku-state.js'
import { getDurationInMilliseconds } from '../../time-utils.js'
import { DEADLINE_RUN_READ_MS, isRunCancelled } from './workflow-constants.js'
import {
  WorkflowStepCancelledError,
  WorkflowStepTimeoutError,
} from './workflow-errors.js'
import { resolveWorkflowMeta } from './workflow-meta-resolver.js'
import type { RunContext } from './workflow-run-engine.types.js'
import type {
  StepState,
  WorkflowRun,
  WorkflowRpcStepOptions,
} from './workflow.types.js'

/** One attempt of a step: the signal its function is given, and how to end it. */
export type StepAttempt = {
  signal: AbortSignal
  abort(reason: unknown): void
  /** Stops watching for a cancel. Safe to call more than once. */
  close(): void
}

type StepAttemptSource = {
  runId: string
  /** `false` for a compensation, which a cancel never stops. */
  forward: boolean
  /** How often to read the run, for a cancel made by another process. */
  cancelCheckMs: number
  readRun: () => Promise<WorkflowRun | null>
  /** Registers for a cancel made in this process; returns how to deregister. */
  onCancel: (cancel: () => void) => () => void
  /** Aborts if the lease the attempt runs under is lost. */
  leaseLost?: AbortSignal
  logger: () => Logger | undefined
}

/** Adds a step's cancel to its run's context; returns how to remove it. */
export const trackStepCancel = (
  context: Pick<RunContext, 'stepCancels'>,
  cancel: () => void,
  onRemoved: () => void
): (() => void) => {
  const cancels = (context.stepCancels ??= new Set())
  cancels.add(cancel)
  return () => {
    cancels.delete(cancel)
    onRemoved()
  }
}

const watchForCancel = (
  { runId, cancelCheckMs, readRun, logger }: StepAttemptSource,
  cancel: () => void
): (() => void) => {
  let stopped = false
  let timer: ReturnType<typeof setTimeout>
  const schedule = () => {
    timer = setTimeout(() => void check(), cancelCheckMs)
    timer.unref?.()
  }
  const check = async () => {
    const run = await readRun().catch((error) => {
      logger()?.warn(
        `Workflow run ${runId}: could not check for a cancel; checking again`,
        error
      )
      return null
    })
    if (stopped) return
    if (run && isRunCancelled(run)) return cancel()
    schedule()
  }
  schedule()
  return () => {
    stopped = true
    clearTimeout(timer)
  }
}

export const openStepAttempt = (source: StepAttemptSource): StepAttempt => {
  const controller = new AbortController()
  const abort = (reason: unknown) => controller.abort(reason)
  const cleanups: Array<() => void> = []

  if (source.forward) {
    const cancel = () => abort(new WorkflowStepCancelledError(source.runId))
    cleanups.push(source.onCancel(cancel), watchForCancel(source, cancel))
  }

  const { leaseLost } = source
  if (leaseLost) {
    const lose = () => abort(leaseLost.reason)
    if (leaseLost.aborted) lose()
    leaseLost.addEventListener('abort', lose)
    cleanups.push(() => leaseLost.removeEventListener('abort', lose))
  }

  return {
    signal: controller.signal,
    abort,
    close: () => {
      for (const cleanup of cleanups.splice(0)) cleanup()
    },
  }
}

/**
 * Wait `ms` inside a pass, ending early once the run is cancelled or the run
 * lease is lost. Resolves `true` when it was cancelled.
 */
export const waitUnlessCancelled = async (
  source: Omit<StepAttemptSource, 'forward'>,
  ms: number
): Promise<boolean> => {
  const watch = openStepAttempt({ ...source, forward: true })
  const { signal } = watch
  try {
    // A cancel may have landed before the watch began.
    const run = await source.readRun().catch(() => null)
    if (run && isRunCancelled(run)) return true
    await new Promise<void>((resolve) => {
      if (signal.aborted) return resolve()
      const done = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', done)
        resolve()
      }
      const timer = setTimeout(done, ms)
      signal.addEventListener('abort', done)
    })
    return signal.reason instanceof WorkflowStepCancelledError
  } finally {
    watch.close()
  }
}

/**
 * Run the function a step's signal is handed to, saving the step `cancelling`
 * once the signal has fired for a cancel. Only the owner of the attempt knows
 * that its function has been told, so no one else writes it, and a step with no
 * signal stays `running`. The write is best effort, and has ended by the time
 * the function's outcome is returned.
 */
export const runSavingCancelling = async <T>(
  store: {
    setStepCancelling(stepId: string, attempt: number): Promise<unknown>
  },
  { stepId, attemptCount }: Pick<StepState, 'stepId' | 'attemptCount'>,
  signal: AbortSignal | undefined,
  work: () => Promise<T>
): Promise<T> => {
  if (!signal) return work()
  let saved: Promise<unknown> | undefined
  const save = () => {
    if (!(signal.reason instanceof WorkflowStepCancelledError)) return
    // Started once every listener of the signal has been told.
    saved = Promise.resolve()
      .then(() => store.setStepCancelling(stepId, attemptCount))
      .catch((error) =>
        pikkuState(null, 'package', 'singletonServices')?.logger?.warn(
          `Workflow step ${stepId}: could not save that it is cancelling`,
          error
        )
      )
  }
  if (signal.aborted) save()
  else signal.addEventListener('abort', save, { once: true })
  try {
    return await work()
  } finally {
    signal.removeEventListener('abort', save)
    await saved
  }
}

/** What a step's signal adds to the wire besides `workflowStep.signal`. */
export const stepSignalWire = (
  signal: AbortSignal | undefined
): { abortScope?: AbortScope } =>
  signal
    ? {
        abortScope: {
          get abandoned() {
            return signal.aborted
          },
          get reason() {
            return (signal.reason as Error | undefined)?.message
          },
        },
      }
    : {}

/** The longest delay a timer holds; a longer one fires at once. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1

/** A step's `timeout` as every store can hold it, refusing one that cannot be timed. */
const normalizeStepTimeout = (timeout: string | number): string => {
  const ms = getDurationInMilliseconds(timeout)
  if (!Number.isInteger(ms) || ms <= 0 || ms > MAX_TIMEOUT_MS) {
    throw new Error(
      `Invalid step timeout ${JSON.stringify(timeout)}: it must be a whole number of milliseconds from 1 to ${MAX_TIMEOUT_MS}`
    )
  }
  return `${ms}ms`
}

/** A function-closure step cannot be timed, whatever an untyped caller passes. */
export const assertNoClosureTimeout = (
  stepName: string,
  options: object | undefined
): void => {
  if (options && 'timeout' in options && options.timeout !== undefined) {
    throw new Error(
      `Workflow step '${stepName}': a timeout is not supported on a function step`
    )
  }
}

/** The deadline a `workflow.do()` of an RPC asked for, if it can be applied. */
export const rpcStepTimeout = (
  stepName: string,
  rpcName: string,
  options: WorkflowRpcStepOptions | undefined
): string | undefined => {
  if (options?.timeout === undefined) return undefined
  if (resolveWorkflowMeta(rpcName)) {
    throw new Error(
      `Workflow step '${stepName}': a timeout is not supported on a child workflow step ('${rpcName}')`
    )
  }
  return normalizeStepTimeout(options.timeout)
}

/** The run, or `null` if it cannot be read within `DEADLINE_RUN_READ_MS`. */
const readRunInTime = async (
  readRun: () => Promise<WorkflowRun | null>
): Promise<WorkflowRun | null> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      readRun().catch(() => null),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), DEADLINE_RUN_READ_MS)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Run one attempt of a step against its deadline. Past it the attempt is
 * aborted and fails without waiting for `work`, whose late outcome is dropped.
 * On a run that is `cancelling` when the deadline passes, the attempt is only
 * aborted: `work` is waited for, so nothing is undone beside it.
 */
export const runWithStepDeadline = async <T>(
  {
    runId,
    stepName,
    timeout,
    attempt,
    readRun,
  }: {
    runId: string
    stepName: string
    timeout: string | number | undefined
    attempt: StepAttempt | undefined
    readRun: () => Promise<WorkflowRun | null>
  },
  work: () => Promise<T>
): Promise<T> => {
  if (timeout === undefined) return work()
  const timeoutMs = getDurationInMilliseconds(timeout)
  let expired: WorkflowStepTimeoutError | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let ended = false
  const expire = async (reject: (error: Error) => void): Promise<void> => {
    const run = await readRunInTime(readRun)
    if (ended) return
    if (run?.status === 'cancelling') {
      attempt?.abort(new WorkflowStepCancelledError(runId))
      return
    }
    expired = new WorkflowStepTimeoutError(runId, stepName, timeoutMs)
    reject(expired)
    attempt?.abort(expired)
  }
  // Left referenced: a hung function may hold nothing else that keeps the
  // process alive until its deadline.
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => void expire(reject), timeoutMs)
  })
  const running = (async () => work())()
  running.catch(() => {})
  try {
    const result = await Promise.race([running, deadline])
    if (expired) throw expired
    return result
  } catch (error) {
    // A function that rejects as its signal aborts still timed out.
    throw expired ?? error
  } finally {
    ended = true
    clearTimeout(timer)
  }
}
