import { LeaseTakenError } from '../../services/lease-service.js'
import type { Logger } from '../../services/logger.js'
import { isRunDriven } from './workflow-constants.js'
import { isAnotherRunsLease, isOwnershipError } from './workflow-lost-lease.js'

type UnwindOutcome = 'waiting' | 'finished'

/**
 * One unwind per run in this process, which is all that excludes a second
 * driver on a store whose run lease is a pass-through. A caller that arrives
 * while one is active never waits for it: the active driver goes round again,
 * since what the caller has to report may be newer than what it last read. It
 * does so after throwing too, and rethrows its first error once it is done.
 */
class UnwindExclusion {
  private readonly active = new Map<string, { again: boolean }>()

  isActive(runId: string): boolean {
    return this.active.has(runId)
  }

  async run(
    runId: string,
    drive: () => Promise<UnwindOutcome>,
    onLeaseTaken?: () => Promise<void>
  ): Promise<UnwindOutcome> {
    const running = this.active.get(runId)
    if (running) {
      running.again = true
      return 'waiting'
    }
    const state = { again: false }
    this.active.set(runId, state)
    let refused = false
    let failure: { error: unknown } | undefined
    let outcome: UnwindOutcome = 'waiting'
    try {
      do {
        state.again = false
        refused = false
        try {
          outcome = await drive()
        } catch (error) {
          if (onLeaseTaken && error instanceof LeaseTakenError) {
            refused = true
          } else {
            failure ??= { error }
          }
        }
      } while (state.again && outcome === 'waiting')
    } finally {
      this.active.delete(runId)
    }
    if (refused) await onLeaseTaken!()
    if (failure) throw failure.error
    return refused ? 'waiting' : outcome
  }
}

/** What driving a run's unwind needs from the workflow service. */
export type RunUnwindHost = {
  withRunLease<T>(
    runId: string,
    fn: (leaseLost?: AbortSignal) => Promise<T>
  ): Promise<T>
  getRun(runId: string): Promise<{ status: string } | null>
  logger(): Logger | undefined
  /** `driveUnwind` itself. Only to be called under the run's lease. */
  unwind(runId: string, leaseLost?: AbortSignal): Promise<UnwindOutcome>
  /** Ask for the run to be looked at again, where there is a queue to ask. */
  wake(runId: string): Promise<void>
}

/**
 * Where every compensation of one workflow service is driven from.
 *
 * knowledge: decisions/internals/a-run-unwinds-only-under-its-run-lease.md
 */
export class RunUnwinds {
  private readonly exclusion = new UnwindExclusion()

  /**
   * `leaseHeld` is for the pass that already holds the run's lease, which cannot
   * be taken twice.
   */
  drive(
    host: RunUnwindHost,
    runId: string,
    leaseHeld: boolean,
    leaseLost?: AbortSignal
  ): Promise<UnwindOutcome> {
    if (leaseHeld) {
      return this.exclusion.run(runId, () => host.unwind(runId, leaseLost))
    }
    return this.exclusion.run(
      runId,
      () => host.withRunLease(runId, (lost) => host.unwind(runId, lost)),
      () => host.wake(runId)
    )
  }

  /**
   * Drive a run nobody is known to be driving, as recovery does. Resolves
   * `false` if someone is, here or wherever its lease is held.
   */
  async redrive(host: RunUnwindHost, runId: string): Promise<boolean> {
    if (this.exclusion.isActive(runId)) return false
    let refused = false
    try {
      await this.exclusion.run(
        runId,
        () => host.withRunLease(runId, (lost) => host.unwind(runId, lost)),
        async () => {
          refused = true
        }
      )
    } catch (error) {
      if (!isOwnershipError(error)) throw error
      return false
    }
    return !refused
  }

  /**
   * One pass over a run, under its lease. A cancel that arrived too late for the
   * pass to see could not take the lease to unwind, so it is done here once the
   * lease is free.
   */
  async runPass(
    host: RunUnwindHost,
    runId: string,
    pass: (leaseLost?: AbortSignal) => Promise<void>
  ): Promise<void> {
    let held = false
    let disowned = false
    try {
      await host.withRunLease(runId, (leaseLost) => {
        held = true
        return pass(leaseLost)
      })
    } catch (error) {
      // A pass that lost the run leaves it to whoever picks it up.
      disowned = isOwnershipError(error) && !isAnotherRunsLease(error, runId)
      throw error
    } finally {
      if (held && !disowned) await this.driveLeftBehind(host, runId)
    }
  }

  private async driveLeftBehind(
    host: RunUnwindHost,
    runId: string
  ): Promise<void> {
    try {
      if (!isRunDriven((await host.getRun(runId))?.status)) return
      await this.drive(host, runId, false)
    } catch (error) {
      // Thrown from a `finally`, so it must not replace how the pass ended.
      host
        .logger()
        ?.error(
          `Workflow run ${runId}: could not continue its unwind after a pass`,
          error
        )
    }
  }
}
