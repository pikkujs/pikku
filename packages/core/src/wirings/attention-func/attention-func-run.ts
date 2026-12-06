import { pikkuState } from '../../pikku-state.js'
import { attentionSettings } from './attention-config.js'
import { mapConcurrent } from '../../utils/map-concurrent.js'
import type { PikkuWire } from '../../types/core.types.js'
import { attentionResultStore } from './attention-func-store.js'
import type {
  AttentionFuncInput,
  AttentionResult,
  AttentionScore,
  PikkuAttentionFunc,
} from './attention-func.types.js'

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
 * outside 0..1, throws.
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

/**
 * Checks one project and stores what came of it: the outcome, or `failed` with
 * the error. A failed check is not retried; the next tick is the retry.
 */
const checkProject = async (
  services: any,
  wire: any,
  widget: string,
  projectKey: string
): Promise<AttentionResult> => {
  let outcome: AttentionOutcome
  try {
    outcome = await checkAttention(
      registered(widget),
      services,
      { projectKey },
      wire
    )
  } catch (error: any) {
    outcome = { status: 'failed', error: error?.message ?? String(error) }
  }
  return storeAttention(services, widget, { projectKey, outcome })
}

/** The app's services, as the scheduler runs with them, over the ones the caller holds. */
const appServices = (services: any) => {
  const app = pikkuState(null, 'package', 'singletonServices')
  return app ? { ...services, ...app } : services
}

/**
 * Checks the widget for a project now, and returns what it stored.
 * The project is remembered, so the schedule keeps it fresh from here on.
 * It runs with the app's singleton services (config, database, logger), the
 * same ones the scheduled refresh gets, even when called from an addon.
 */
export const refreshAttention = async (
  services: any,
  wire: { rpc?: PikkuWire['rpc']; pikkuUserId?: string },
  input: { projectKey: string; widget: string }
): Promise<AttentionResult | undefined> => {
  registered(input.widget)
  const app = appServices(services)
  await attentionResultStore(app).watch(input.projectKey, input.widget)
  return checkProject(app, wire, input.widget, input.projectKey)
}

/**
 * The scheduled task body: checks the widget for every project that has asked
 * for it, a few at a time. The task's `timeout` and `overlap: false` (see
 * {@link attentionTaskOptions}) bound the tick and skip it while the last one
 * runs. Returns how many projects were checked.
 */
export const refreshWatchedAttention = async (
  services: any,
  wire: Pick<PikkuWire, 'rpc' | 'signal'>,
  widget: string
): Promise<number> => {
  const projectKeys = await attentionResultStore(services).projectKeys(widget)
  const settings = await attentionSettings(services)
  const checks = await mapConcurrent(
    projectKeys,
    async (projectKey) => {
      try {
        await checkProject(services, wire, widget, projectKey)
        return 1
      } catch (error) {
        services.logger?.error(
          `[pikku] Attention check '${widget}' failed to store`,
          error
        )
        return 0
      }
    },
    { concurrency: settings.refreshConcurrency, signal: wire.signal }
  )
  return checks.reduce<number>((a, b) => a + b, 0)
}

const UNIT_MS = { m: 60_000, h: 3_600_000, d: 86_400_000 } as const

/**
 * The scheduler options an attention task runs with: no overlapping ticks, and
 * a timeout of the func's own `timeout`, else `every` capped by the
 * `checkMaxTimeoutMs` setting.
 */
export const attentionTaskOptions = (attention: PikkuAttentionFunc) => ({
  overlap: false,
  timeout: async (services: any) => {
    if (typeof attention.timeout === 'number' && attention.timeout >= 1) {
      return Math.floor(attention.timeout)
    }
    const { checkMaxTimeoutMs } = await attentionSettings(services)
    const match = /^(\d+)(m|h|d)$/.exec(attention.every)
    const every = match
      ? Number(match[1]) * UNIT_MS[match[2] as keyof typeof UNIT_MS]
      : checkMaxTimeoutMs
    return Math.min(every, checkMaxTimeoutMs)
  },
})
