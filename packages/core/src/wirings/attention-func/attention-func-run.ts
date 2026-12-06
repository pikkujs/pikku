import { pikkuState } from '../../pikku-state.js'
import { mapConcurrent } from '../../utils/map-concurrent.js'
import type { PikkuWire } from '../../types/core.types.js'
import { attentionResultStore } from './attention-func-store.js'
import type {
  AttentionFuncInput,
  AttentionResult,
  AttentionScore,
  PikkuAttentionFunc,
} from './attention-func.types.js'

/** How many times the check is tried before the run stores "couldn't check". */
export const ATTENTION_CHECK_RETRIES = 3
/** How long to wait between two tries of the check. */
export const ATTENTION_RETRY_DELAY_MS = 1000

/** The most a single try of the check may take, whatever `every` says. */
export const ATTENTION_CHECK_MAX_TIMEOUT_MS = 5 * 60 * 1000
/** How many projects a scheduled tick checks at once. */
export const ATTENTION_REFRESH_CONCURRENCY = 4

const UNIT_MS = { m: 60_000, h: 3_600_000, d: 86_400_000 } as const

/** How long one try may run: the `every` interval, capped. */
const checkTimeoutMs = (every: string): number => {
  const match = /^(\d+)(m|h|d)$/.exec(every)
  const interval = match
    ? Number(match[1]) * UNIT_MS[match[2] as keyof typeof UNIT_MS]
    : ATTENTION_CHECK_MAX_TIMEOUT_MS
  return Math.min(interval, ATTENTION_CHECK_MAX_TIMEOUT_MS)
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

/** The (widget, project) pairs being checked right now in this process. */
const inFlight = new Set<string>()
const flightKey = (widget: string, projectKey: string) =>
  `${widget}\u0000${projectKey}`

/**
 * Checks a widget for a project as plain function calls: the check (tried
 * {@link ATTENTION_CHECK_RETRIES} times, a second apart), then the store. A
 * check that still fails is stored as `failed`. No workflow run is created.
 *
 * @internal
 */
export const runAttention = async (
  services: any,
  wire: any,
  input: { projectKey: string; widget: string },
  options: { retryDelayMs?: number } = {}
): Promise<AttentionResult> => {
  const attention = registered(input.widget)
  const delay = options.retryDelayMs ?? ATTENTION_RETRY_DELAY_MS
  const timeoutMs = checkTimeoutMs(attention.every)
  let outcome: AttentionOutcome = { status: 'quiet' }
  for (let attempt = 1; attempt <= ATTENTION_CHECK_RETRIES; attempt++) {
    try {
      let timer: ReturnType<typeof setTimeout> | undefined
      const timedOut = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error(
                `Attention func '${input.widget}' did not finish within ${Math.round(timeoutMs / 1000)}s`
              )
            ),
          timeoutMs
        )
      })
      try {
        outcome = await Promise.race([
          checkAttention(
            attention,
            services,
            { projectKey: input.projectKey },
            wire
          ),
          timedOut,
        ])
      } finally {
        clearTimeout(timer)
      }
      break
    } catch (error: any) {
      outcome = { status: 'failed', error: error?.message ?? String(error) }
      if (attempt < ATTENTION_CHECK_RETRIES) await sleep(delay)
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
  const key = flightKey(input.widget, input.projectKey)
  const wasInFlight = inFlight.has(key)
  inFlight.add(key)
  try {
    await runAttention(services, wire, input)
  } finally {
    if (!wasInFlight) inFlight.delete(key)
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
  const checks = await mapConcurrent(
    projectKeys,
    async (projectKey) => {
      const key = flightKey(widget, projectKey)
      if (inFlight.has(key)) return 0
      inFlight.add(key)
      try {
        await runAttention(services, wire, { projectKey, widget })
        return 1
      } catch (error) {
        services.logger?.error(
          `[pikku] Attention check '${widget}' failed to store`,
          error
        )
        return 0
      } finally {
        inFlight.delete(key)
      }
    },
    { concurrency: ATTENTION_REFRESH_CONCURRENCY }
  )
  return checks.reduce<number>((a, b) => a + b, 0)
}
