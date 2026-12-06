import { pikkuState } from '../../pikku-state.js'
import { attentionSettings, type AttentionConfig } from './attention-config.js'
import { mapConcurrent } from '../../utils/map-concurrent.js'
import type { PikkuWire } from '../../types/core.types.js'
import { attentionResultStore } from './attention-func-store.js'
import type {
  AttentionFuncInput,
  AttentionResult,
  AttentionScore,
  PikkuAttentionFunc,
} from './attention-func.types.js'

const UNIT_MS = { m: 60_000, h: 3_600_000, d: 86_400_000 } as const

/** `setTimeout` treats anything above this as 1ms, so a timeout is clamped to it. */
const MAX_TIMER_MS = 2_147_483_647

const validOr = (override: number | undefined, min: number) =>
  typeof override === 'number' && Number.isFinite(override) && override >= min
    ? Math.floor(override)
    : undefined

/** How long one try may run: the func's `timeout`, else `every` capped by the variable. */
const checkTimeoutMs = (
  config: AttentionConfig,
  attention: PikkuAttentionFunc
): number => {
  const own = validOr(attention.timeout, 1)
  if (own !== undefined) return Math.min(own, MAX_TIMER_MS)
  const cap = Math.min(config.checkMaxTimeoutMs, MAX_TIMER_MS)
  const match = /^(\d+)(m|h|d)$/.exec(attention.every)
  const interval = match
    ? Number(match[1]) * UNIT_MS[match[2] as keyof typeof UNIT_MS]
    : cap
  return Math.min(interval, cap)
}

/** What the check hands the store: the score, or why there is none. */
export type AttentionOutcome =
  | { status: 'quiet' }
  | { status: 'attention'; score: AttentionScore }
  | { status: 'failed'; error: string }

const assertScore = (widget: string, value: unknown) => {
  const score = (value as { score?: unknown } | null)?.score
  if (typeof score !== 'number' || !(score >= 0 && score <= 1)) {
    throw new Error(
      `Attention func '${widget}' returned a score of ${JSON.stringify(score)} — a score is a number from 0 to 1`
    )
  }
}

/**
 * The check: runs the func against the project and reports what it found.
 * A func that returns nothing is `quiet`; one that throws, or returns a score
 * outside 0..1, throws, so the run retries it.
 */
export const checkAttention = async (
  attention: PikkuAttentionFunc,
  services: any,
  data: AttentionFuncInput,
  wire: PikkuWire
): Promise<AttentionOutcome> => {
  const found = await attention.func(services, data, wire)
  if (found === undefined || found === null) return { status: 'quiet' }
  assertScore(attention.widget, found)
  return { status: 'attention', score: found }
}

/** The store: keeps the outcome as the latest run, stamped with the time it finished. */
export const storeAttention = async (
  services: any,
  widget: string,
  data: AttentionFuncInput & { outcome: AttentionOutcome }
): Promise<AttentionResult> => {
  const { outcome } = data
  const result: AttentionResult = {
    projectKey: data.projectKey,
    widget,
    status: outcome.status,
    ...(outcome.status === 'attention' ? { score: outcome.score } : {}),
    ...(outcome.status === 'failed' ? { error: outcome.error } : {}),
    updatedAt: new Date(),
  }
  await attentionResultStore(services).put(result)
  return result
}

const registered = (widget: string) => {
  const attention = pikkuState(null, 'attention', 'funcs').get(widget)
  if (!attention) {
    throw new Error(
      `No attention func is registered for widget '${widget}'. Declared: ${[...pikkuState(null, 'attention', 'funcs').keys()].join(', ') || 'none'}`
    )
  }
  return attention
}

/**
 * The latest stored run of a widget for a project, or `undefined` when it has
 * never run. Reads the store only: nothing is checked at view time.
 */
export const getAttention = async (
  services: any,
  input: { projectKey: string; widget: string }
): Promise<AttentionResult | undefined> => {
  registered(input.widget)
  return attentionResultStore(services).get(input.projectKey, input.widget)
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * The (widget, project) pairs being checked right now in this process, with how
 * many holders each has: a run, and every timed-out try that is still running.
 */
const inFlight = new Map<string, number>()
const flightKey = (widget: string, projectKey: string) =>
  `${widget}\u0000${projectKey}`
const hold = (key: string): (() => void) => {
  inFlight.set(key, (inFlight.get(key) ?? 0) + 1)
  let released = false
  return () => {
    if (released) return
    released = true
    const left = (inFlight.get(key) ?? 1) - 1
    if (left <= 0) inFlight.delete(key)
    else inFlight.set(key, left)
  }
}

/**
 * Checks a widget for a project as plain function calls: the check (tried
 * `attention.checkRetries` times, `attention.retryDelayMs` apart), then the store. A
 * check that still fails is stored as `failed`. No workflow run is created.
 *
 * @internal
 */
export const runAttention = async (
  services: any,
  wire: any,
  input: { projectKey: string; widget: string },
  options: { retryDelayMs?: number; settings?: AttentionConfig } = {}
): Promise<AttentionResult> => {
  const attention = registered(input.widget)
  const config = options.settings ?? (await attentionSettings(services))
  const delay =
    options.retryDelayMs ??
    validOr(attention.retryDelay, 0) ??
    config.retryDelayMs
  const retries = validOr(attention.retries, 1) ?? config.checkRetries
  const timeoutMs = checkTimeoutMs(config, attention)
  let outcome: AttentionOutcome = { status: 'quiet' }
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const controller = new AbortController()
      let timer: ReturnType<typeof setTimeout> | undefined
      const timedOut = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const error = new Error(
            `Attention func '${input.widget}' did not finish within ${Math.round(timeoutMs / 1000)}s`
          )
          controller.abort(error)
          reject(error)
        }, timeoutMs)
      })
      const check = checkAttention(
        attention,
        services,
        { projectKey: input.projectKey },
        { ...wire, signal: controller.signal }
      )
      try {
        outcome = await Promise.race([check, timedOut])
      } catch (error) {
        if (controller.signal.aborted) {
          // The abandoned try keeps the key held until it settles, so a tick
          // cannot start another copy alongside it.
          const release = hold(flightKey(input.widget, input.projectKey))
          check.then(release, release)
        }
        throw error
      } finally {
        clearTimeout(timer)
      }
      break
    } catch (error: any) {
      outcome = { status: 'failed', error: error?.message ?? String(error) }
      if (attempt < retries) await sleep(delay)
    }
  }
  return storeAttention(services, input.widget, {
    projectKey: input.projectKey,
    outcome,
  })
}

/**
 * Checks the widget for a project now, and returns what it stored.
 * The project is remembered, so the schedule keeps it fresh from here on.
 */
export const refreshAttention = async (
  services: any,
  wire: { rpc?: PikkuWire['rpc']; pikkuUserId?: string },
  input: { projectKey: string; widget: string }
): Promise<AttentionResult | undefined> => {
  registered(input.widget)
  const store = attentionResultStore(services)
  await store.watch(input.projectKey, input.widget)
  const release = hold(flightKey(input.widget, input.projectKey))
  try {
    await runAttention(services, wire, input)
  } finally {
    release()
  }
  return store.get(input.projectKey, input.widget)
}

/**
 * The scheduled task body: checks the widget for every project that has asked
 * for it. A project whose check from an earlier tick is still running in this
 * process is skipped. Returns how many projects were checked.
 */
export const refreshWatchedAttention = async (
  services: any,
  wire: Pick<PikkuWire, 'rpc'>,
  widget: string
): Promise<number> => {
  const projectKeys = await attentionResultStore(services).projectKeys(widget)
  const settings = await attentionSettings(services)
  const checks = await mapConcurrent(
    projectKeys,
    async (projectKey) => {
      const key = flightKey(widget, projectKey)
      if (inFlight.has(key)) return 0
      const release = hold(key)
      try {
        await runAttention(services, wire, { projectKey, widget }, { settings })
        return 1
      } catch (error) {
        services.logger?.error(
          `[pikku] Attention check '${widget}' failed to store`,
          error
        )
        return 0
      } finally {
        release()
      }
    },
    { concurrency: settings.refreshConcurrency }
  )
  return checks.reduce<number>((a, b) => a + b, 0)
}
