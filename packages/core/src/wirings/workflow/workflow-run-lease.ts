import { pikkuState } from '../../pikku-state.js'
import { mapConcurrent } from '../../utils/map-concurrent.js'
import {
  RUN_LEASE_RETRY_MS,
  WORKFLOW_TERMINAL_STATES,
} from './workflow-constants.js'
import {
  holdLease,
  type HoldLeaseOptions,
  LeaseLostError,
  LeaseTakenError,
  type LeaseService,
} from '../../services/lease-service.js'
import {
  isRunLeaseKey,
  RUN_LEASE_PREFIX,
  runLeaseKey,
  throwIfLeaseLost,
} from './workflow-lost-lease.js'

export { runLeaseKey }

/** The run is, or was meanwhile, orchestrated by someone else. */
export const isRunLeaseError = (error: unknown): boolean =>
  error instanceof LeaseTakenError || error instanceof LeaseLostError

/**
 * Run `fn` holding `key` on the lease service a workflow service was built
 * with. It never waits: a key held elsewhere throws `LeaseTakenError`.
 */
export const holdWorkflowLease = <T>(
  service: object,
  leases: LeaseService | undefined,
  key: string,
  fn: (lost: AbortSignal) => Promise<T>,
  options: Pick<HoldLeaseOptions, 'afterRelease'> = {}
): Promise<T> => {
  if (!leases) {
    throw new Error(
      `${service.constructor.name} was constructed without a leaseService, so it cannot exclude a second process from a run or step. Pass the app's leaseService to its constructor.`
    )
  }
  return holdLease(
    leases,
    key,
    async (_lease, lost) => {
      try {
        return await fn(lost)
      } catch (error) {
        // Whatever a pass threw after losing its run, the loss is the news. A
        // step's lock covers a gate, whose own exception is how the run suspends.
        if (isRunLeaseKey(key)) throwIfLeaseLost(lost)
        throw error
      }
    },
    options
  )
}

/** A step whose lease is held elsewhere belongs to another dispatch. */
export const nullWhenStepHeld = async <T>(
  claim: () => Promise<T>
): Promise<T | null> => {
  try {
    return await claim()
  } catch (error) {
    if (error instanceof LeaseTakenError) {
      return null
    }
    throw error
  }
}

/**
 * `holdWorkflowLease` for a run's own key. Once the pass has released it, the
 * lease row of a run that is over or gone (by `service.getRun`) is deleted
 * rather than left behind released. Rows this misses (a crash, a run ended
 * elsewhere) are cleared by `sweepRunLeases`. A finished run can still be
 * unwound later, by a parent undoing it; that pass takes the key afresh.
 */
export const holdRunLease = <T>(
  service: { getRun(runId: string): Promise<{ status: string } | null> },
  leases: LeaseService | undefined,
  runId: string,
  fn: (lost: AbortSignal) => Promise<T>
): Promise<T> =>
  holdWorkflowLease(service, leases, runLeaseKey(runId), fn, {
    afterRelease: async (lease) => {
      if (leases?.forget && isRunGone((await service.getRun(runId))?.status)) {
        await leases.forget(lease)
      }
    },
  })

/** A run that ended or never existed, whose lease row need not be kept. */
export const isRunGone = (status: string | undefined): boolean =>
  status === undefined || WORKFLOW_TERMINAL_STATES.has(status)

/** Delete the unheld lease rows of runs that ended outside a leased pass. */
export const forgetRunLeases = async (
  leases: LeaseService | undefined,
  runIds: string[]
): Promise<void> => {
  try {
    await leases?.forgetReleased?.(runIds.map(runLeaseKey))
  } catch {
    // Housekeeping only: `sweepRunLeases` clears what this misses.
  }
}

/** How many released run rows one sweep step reads, and one pass walks. */
export const RUN_LEASE_SWEEP_BATCH = 200
export const RUN_LEASE_SWEEP_MAX = 1_000
/** How many run statuses one sweep step looks up at once. */
export const RUN_LEASE_SWEEP_LOOKUPS = 8

/**
 * Deletes released `workflow-run:` rows whose run is terminal or missing, a
 * batch at a time, reading at most `RUN_LEASE_SWEEP_MAX` rows. Rows of runs
 * still going are skipped and stay put, so the key to resume after is returned
 * (`undefined` once every row has been seen) for the next pass to pick up.
 */
export const sweepRunLeases = async (
  leases: LeaseService | undefined,
  statusOf: (runId: string) => Promise<string | undefined>,
  after?: string
): Promise<{ forgotten: number; next: string | undefined }> => {
  let forgotten = 0
  if (!leases?.listReleased || !leases.forgetReleased) {
    return { forgotten, next: undefined }
  }
  for (let seen = 0; seen < RUN_LEASE_SWEEP_MAX;) {
    const keys = await leases.listReleased(
      RUN_LEASE_PREFIX,
      after,
      RUN_LEASE_SWEEP_BATCH
    )
    seen += keys.length
    const statuses = await mapConcurrent(
      keys,
      (key) => statusOf(key.slice(RUN_LEASE_PREFIX.length)),
      { concurrency: RUN_LEASE_SWEEP_LOOKUPS }
    )
    const gone = keys.filter((_, i) => isRunGone(statuses[i]))
    if (gone.length) await leases.forgetReleased(gone)
    forgotten += gone.length
    if (keys.length < RUN_LEASE_SWEEP_BATCH)
      return { forgotten, next: undefined }
    after = keys[keys.length - 1]
  }
  return { forgotten, next: after }
}

/** The step attempt a wake-up waits on (see {@link LeaseRetryCoalescer}). */
export type AwaitedStep = { stepName: string; attempt: number }

/**
 * Tells a duplicate wake-up from the retry already queued for the same thing,
 * in this process.
 *
 * A wake-up that loses the run lease must be retried once the holder is done,
 * since the holder may have read its state before this wake-up's news. One
 * retry reads afresh, so a second loser inside the retry delay adds nothing.
 * Without that, every duplicate requeued itself and they never shrank.
 *
 * Entries are keyed by the run, or by the run and the step attempt a wake-up
 * awaits: a duplicate that waits on one step must not fold into a retry for
 * another. Every method takes the same `(runId, awaitedStep?)` pair.
 */
export class LeaseRetryCoalescer {
  private readonly armedAt = new Map<string, number>()

  constructor(
    private readonly now: () => number = Date.now,
    private readonly retryMs = RUN_LEASE_RETRY_MS
  ) {}

  private keyFor(runId: string, awaitedStep?: AwaitedStep) {
    return awaitedStep
      ? `${runId}|${awaitedStep.stepName}|${awaitedStep.attempt}`
      : runId
  }

  /**
   * Call on a lease or ownership error, right before requeueing. `true` means
   * this wake-up is the one to requeue (none was pending, or the pending one
   * is due, so this is it or it was lost); `false` means drop it.
   *
   * `isRetry` marks the message as the queued retry itself (it carries the
   * `leaseRetry` flag). That message is the pending one, so it always passes:
   * a queue may deliver it slightly before `retryMs` on this clock (pg-boss
   * judges `startAfter` on the database's), and it must not be taken for a
   * duplicate and dropped.
   */
  arm(runId: string, awaitedStep?: AwaitedStep, isRetry = false): boolean {
    const key = this.keyFor(runId, awaitedStep)
    const armedAt = this.armedAt.get(key)
    const now = this.now()
    if (!isRetry && armedAt !== undefined && now - armedAt < this.retryMs) {
      return false
    }
    this.armedAt.set(key, now)
    // A retry that never comes back (a lost message, a run that went away)
    // must not pin its entry for the life of the process.
    setTimeout(() => {
      if (this.armedAt.get(key) === now) this.armedAt.delete(key)
    }, 2 * this.retryMs).unref?.()
    return true
  }

  /**
   * `arm`, then `requeue` if this wake-up is the one to. A requeue that fails
   * un-arms, so the queue's retry of this message is not mistaken for a
   * duplicate.
   */
  async requeueOnce(
    requeue: () => Promise<void>,
    runId: string,
    awaitedStep?: AwaitedStep,
    isRetry = false
  ): Promise<void> {
    if (!this.arm(runId, awaitedStep, isRetry)) return
    pikkuState(null, 'package', 'singletonServices')?.logger.info(
      `Workflow run ${runId} is being orchestrated elsewhere; waking it again in ${this.retryMs}ms`
    )
    try {
      await requeue()
    } catch (error) {
      this.clear(runId, awaitedStep)
      throw error
    }
  }

  /** The pass ran or failed some other way, so no retry is owed. */
  clear(runId: string, awaitedStep?: AwaitedStep): void {
    this.armedAt.delete(this.keyFor(runId, awaitedStep))
  }

  get size(): number {
    return this.armedAt.size
  }
}
