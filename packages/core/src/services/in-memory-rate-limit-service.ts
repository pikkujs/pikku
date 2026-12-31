import {
  assertRateLimitArgs,
  RATE_LIMIT_REFUSAL_DAYS,
  type RateLimitRefusals,
  type RateLimitResult,
  type RateLimitService,
} from './rate-limit-service.js'

/** Entries kept before expired ones are swept out on the next hit. */
const SWEEP_THRESHOLD = 10_000
const HOUR_MS = 60 * 60_000
const KEEP_MS = RATE_LIMIT_REFUSAL_DAYS * 24 * HOUR_MS

type Window = { count: number; resetAt: number }

/**
 * Counts in this process only: the counts reset on restart and are not shared
 * between instances. Use a store-backed service wherever either matters.
 */
export class InMemoryRateLimitService implements RateLimitService {
  private windows = new Map<string, Window>()
  /** Hour to scope to how many hits it refused. */
  private refused = new Map<number, Map<string, number>>()

  readonly refusalsSince: number

  constructor(private now: () => number = Date.now) {
    this.refusalsSince = now()
  }

  async hit(
    key: string,
    limit: number,
    windowMs: number,
    scope?: string
  ): Promise<RateLimitResult> {
    assertRateLimitArgs(limit, windowMs)
    const now = this.now()
    if (this.windows.size >= SWEEP_THRESHOLD) this.sweep(now)

    let current = this.windows.get(key)
    if (!current || current.resetAt <= now) {
      current = { count: 0, resetAt: now + windowMs }
      this.windows.set(key, current)
    }

    const allowed = current.count < limit
    if (allowed) current.count++
    else if (scope) this.refuse(scope, now)

    return {
      allowed,
      count: current.count,
      limit,
      resetAt: new Date(current.resetAt),
      retryAfterMs: current.resetAt - now,
    }
  }

  async refusals({ since }: { since: number }): Promise<RateLimitRefusals[]> {
    const from = Math.max(since, this.now() - KEEP_MS)
    return [...this.refused]
      .filter(([hour]) => hour + HOUR_MS > from)
      .sort(([a], [b]) => a - b)
      .flatMap(([hour, scopes]) =>
        [...scopes].map(([scope, count]) => ({ scope, hour, count }))
      )
  }

  private refuse(scope: string, now: number): void {
    const hour = now - (now % HOUR_MS)
    let scopes = this.refused.get(hour)
    if (!scopes) {
      scopes = new Map()
      this.refused.set(hour, scopes)
      for (const old of this.refused.keys())
        if (old <= now - KEEP_MS) this.refused.delete(old)
    }
    scopes.set(scope, (scopes.get(scope) ?? 0) + 1)
  }

  private sweep(now: number): void {
    for (const [key, window] of this.windows) {
      if (window.resetAt <= now) this.windows.delete(key)
    }
  }
}
