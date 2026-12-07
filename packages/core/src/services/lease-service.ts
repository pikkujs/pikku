/**
 * A held lease. `token` increases each time the key changes hands, so a stale
 * holder can be told apart from the current one.
 */
export type Lease = {
  key: string
  holder: string
  token: number
  expiresAt: Date
}

/**
 * Named leases shared by every process on the same store. A lease is held until
 * it is released or runs out, so it is not a mutex: a holder that stalls past
 * its expiry loses the key without knowing. `token` rises every time the key
 * changes hands, and a write that must not come from a stale holder checks it.
 */
export interface LeaseService {
  acquire(key: string, holder: string, ttlMs: number): Promise<Lease | null>
  refresh(lease: Lease, ttlMs: number): Promise<Lease | null>
  release(lease: Lease): Promise<void>
  get(key: string): Promise<Lease | null>
  /**
   * Delete the row of a lease this holder has released, so a key that is
   * rarely taken again (a finished run) leaves nothing behind. A no-op once
   * anyone else holds the key. A service that keeps no row for a released
   * lease need not implement it.
   *
   * A key can still be taken after this, at any moment (a parent unwinding a
   * finished child run), so `acquire` must treat a row deleted under it as a
   * free key, never as a taken one.
   */
  forget?(lease: Lease): Promise<void>
  /**
   * Delete the rows of these keys that no one holds right now, whoever held
   * them last, in one batch. For a key that is rarely taken again but whose
   * lease ended elsewhere than this holder's release (a cancelled run). The
   * same rule as `forget` holds for `acquire`.
   */
  forgetReleased?(keys: string[]): Promise<void>
  /**
   * Up to `limit` keys starting with `prefix` that no one holds right now, in
   * key order and strictly after `after`, so a sweep can walk them in pages.
   */
  listReleased?(
    prefix: string,
    after: string | undefined,
    limit: number
  ): Promise<string[]>
}

/** Thrown by `holdLease` when another holder already has the key. */
export class LeaseTakenError extends Error {
  constructor(public readonly key: string) {
    super(`Lease ${key} is held by another holder`)
    this.name = 'LeaseTakenError'
  }
}

/**
 * Thrown by `holdLease` when the lease lapsed or passed to another holder while
 * the body ran, so its result was not produced under the lease. The body's
 * `signal` is aborted with it as soon as the loss is seen.
 */
export class LeaseLostError extends Error {
  constructor(public readonly key: string) {
    super(`Lease ${key} was lost before the body finished`)
    this.name = 'LeaseLostError'
  }
}

/** Resolves after `ms`, or as soon as `signal` aborts. */
const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve()
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    timer.unref?.()
    signal.addEventListener('abort', done)
  })

/** How many renewals fit in one lease, so a failed one still leaves others before it runs out. */
export const RENEWALS_PER_LEASE = 3

/** How long a holder waits between renewals of a `ttlMs` lease. */
export const leaseRenewalIntervalMs = (ttlMs: number) =>
  Math.max(1, ttlMs / RENEWALS_PER_LEASE)

export type LeaseRenewal = {
  /** Aborts with `LeaseLostError` once the lease is no longer this holder's. */
  signal: AbortSignal
  /** Stops renewing, after waiting for a renewal already in flight. */
  stop: () => Promise<void>
}

/**
 * Renews a held lease every third of `ttlMs` until stopped, so a renewal that
 * fails still leaves two more before the lease runs out.
 *
 * `renew` resolves `true` while the lease is still this holder's and `false`
 * once another holder has it. A throw proves neither, so the lease is only
 * counted lost once renewals have kept failing past its expiry on this
 * process's clock.
 *
 * `stop` waits for a renewal in flight, so a release made after it cannot be
 * undone by a late one.
 */
export const keepLeaseAlive = (
  key: string,
  ttlMs: number,
  renew: () => Promise<boolean>
): LeaseRenewal => {
  const lost = new AbortController()
  const stopped = new AbortController()

  const renewing = (async () => {
    let heldUntil = Date.now() + ttlMs
    while (!lost.signal.aborted) {
      await sleep(leaseRenewalIntervalMs(ttlMs), stopped.signal)
      if (stopped.signal.aborted) return
      const renewedAt = Date.now()
      const held = await renew().catch(() => undefined)
      if (held) {
        heldUntil = renewedAt + ttlMs
      } else if (held === false || Date.now() >= heldUntil) {
        lost.abort(new LeaseLostError(key))
      }
    }
  })()

  return {
    signal: lost.signal,
    stop: async () => {
      stopped.abort()
      await renewing
    },
  }
}

/** How often the closing check of `holdLease` retries a renewal that threw. */
const FINAL_RENEW_ATTEMPTS = 3
const FINAL_RENEW_BACKOFF_MS = 100

export type HoldLeaseOptions = {
  /** How long a crashed holder keeps the key from everyone else. */
  ttlMs?: number
  /**
   * Runs once the lease has been released, whatever the body did, with the
   * lease as it was held. A failure here is ignored: it is housekeeping.
   */
  afterRelease?: (lease: Lease) => Promise<void>
}

/**
 * Runs `fn` holding `key` on `leases`, renewing the lease every third of
 * `ttlMs` until it settles. `ttlMs` is how long a crashed holder keeps the key
 * from everyone else. Never waits for a taken key: that throws
 * `LeaseTakenError`.
 *
 * Before vouching for the body, one last renewal checks the lease is still
 * held. A renewal that throws (a locked database, a dropped connection) proves
 * neither way, so it is retried a few times before the lease counts as lost.
 * A store that stays unreachable cannot vouch for the body, so it is lost.
 */
export const holdLease = async <T>(
  leases: LeaseService,
  key: string,
  fn: (lease: Lease, signal: AbortSignal) => Promise<T>,
  ttlOrOptions: number | HoldLeaseOptions = 30_000
): Promise<T> => {
  const { ttlMs = 30_000, afterRelease } =
    typeof ttlOrOptions === 'number' ? { ttlMs: ttlOrOptions } : ttlOrOptions
  const acquired = await leases.acquire(key, crypto.randomUUID(), ttlMs)
  if (!acquired) throw new LeaseTakenError(key)
  let lease = acquired

  const renew = async () => {
    const next = await leases.refresh(lease, ttlMs)
    if (next) lease = next
    return next !== null
  }
  const confirmHeld = async () => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await renew()
      } catch {
        if (attempt >= FINAL_RENEW_ATTEMPTS) return false
        await new Promise((resolve) =>
          setTimeout(resolve, FINAL_RENEW_BACKOFF_MS * attempt)
        )
      }
    }
  }
  const renewal = keepLeaseAlive(key, ttlMs, renew)

  try {
    const result = await fn(lease, renewal.signal)
    await renewal.stop()
    // The last renewal can be a third of a lease old, so check once more
    // before vouching that the body ran alone.
    const stillHeld = !renewal.signal.aborted && (await confirmHeld())
    if (!stillHeld) throw new LeaseLostError(key)
    return result
  } finally {
    await renewal.stop()
    await leases.release(lease).catch(() => {})
    await afterRelease?.(lease).catch(() => {})
  }
}
