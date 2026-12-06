import {
  holdLease,
  LeaseLostError,
  LeaseTakenError,
  type Lease,
  type LeaseService,
} from '../../services/lease-service.js'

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
  fn: () => Promise<T>
): Promise<T> => {
  if (!leases) {
    throw new Error(
      `${service.constructor.name} was constructed without a leaseService, so it cannot exclude a second process from a run or step. Pass the app's leaseService to its constructor.`
    )
  }
  return holdLease(leases, key, () => fn())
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
 * `holdWorkflowLease` for a run's own key. Once the pass has released it, a run
 * that `isSettled` will never be orchestrated again, so its lease row is
 * deleted rather than left behind released.
 */
export const holdRunLease = async <T>(
  service: object,
  leases: LeaseService | undefined,
  key: string,
  fn: () => Promise<T>,
  isSettled: () => Promise<boolean>
): Promise<T> => {
  let held: Lease | undefined
  const forgetWhenSettled = async () => {
    if (!held || !leases?.forget) return
    try {
      if (await isSettled()) await leases.forget(held)
    } catch {
      // Housekeeping only: a row left behind is swept later and harms nothing.
    }
  }
  if (!leases) return holdWorkflowLease(service, leases, key, fn)
  try {
    return await holdLease(leases, key, (lease) => {
      held = lease
      return fn()
    })
  } finally {
    await forgetWhenSettled()
  }
}
