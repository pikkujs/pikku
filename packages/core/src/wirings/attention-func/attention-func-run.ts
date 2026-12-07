import { pikkuState } from '../../pikku-state.js'
import { attentionSettings } from './attention-config.js'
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
export const getAttention = async <Widget extends string = string>(
  services: any,
  input: { projectKey: string; widget: Widget }
): Promise<AttentionResult<Widget> | undefined> => {
  registered(input.widget)
  return attentionResultStore(services).get(
    input.projectKey,
    input.widget
  ) as Promise<AttentionResult<Widget> | undefined>
}

/**
 * Checks one project and stores what came of it: the outcome, or `failed` with
 * the error. A failed check is not retried; the next due tick is the retry.
 */
const checkProject = async (
  services: any,
  wire: any,
  widget: string,
  projectKey: string,
  run: (check: Promise<AttentionOutcome>) => Promise<AttentionOutcome> = (
    check
  ) => check
): Promise<AttentionResult> => {
  let outcome: AttentionOutcome
  try {
    outcome = await run(
      checkAttention(registered(widget), services, { projectKey }, wire)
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
export const refreshAttention = async <Widget extends string = string>(
  services: any,
  wire: { rpc?: PikkuWire['rpc']; pikkuUserId?: string },
  input: { projectKey: string; widget: Widget }
): Promise<AttentionResult<Widget> | undefined> => {
  registered(input.widget)
  const app = appServices(services)
  await attentionResultStore(app).watch(input.projectKey, input.widget)
  return checkProject(app, wire, input.widget, input.projectKey) as Promise<
    AttentionResult<Widget>
  >
}

const UNIT_MS = { m: 60_000, h: 3_600_000, d: 86_400_000 } as const

const everyMs = (every: string): number | undefined => {
  const match = /^(\d+)(m|h|d)$/.exec(every)
  return match
    ? Number(match[1]) * UNIT_MS[match[2] as keyof typeof UNIT_MS]
    : undefined
}

/**
 * A result is stamped when its check finishes, a little after the tick that
 * started it, so one counts as due this much early. Without it a `1m` func on a
 * one-minute timer would run every other minute.
 */
const DUE_EARLY_MS = 30_000

/** The most one check may take: its own `timeout`, else `every` capped by the setting. */
const checkTimeoutMs = (
  attention: PikkuAttentionFunc,
  checkMaxTimeoutMs: number
): number => {
  if (typeof attention.timeout === 'number' && attention.timeout >= 1) {
    return Math.min(Math.floor(attention.timeout), 2_147_483_647)
  }
  return Math.min(
    everyMs(attention.every) ?? checkMaxTimeoutMs,
    checkMaxTimeoutMs
  )
}

/** Checks queued or running in this process, so a later tick does not start them again. */
const inFlight = new Set<string>()

let busy = 0
const waiting: Array<() => void> = []

/** One limit for the whole process, shared by ticks that overlap. */
const takeSlot = async (limit: number) => {
  while (busy >= limit) {
    await new Promise<void>((resolve) => waiting.push(resolve))
  }
  busy++
}

const freeSlot = () => {
  busy--
  waiting.splice(0).forEach((wake) => wake())
}

/**
 * Runs one due check under its timeout. A check that overruns is stored as
 * `failed` and its signal aborted; it stays in flight until it really settles,
 * but gives up its slot so a func that ignores the signal cannot stall the rest.
 * One that never settles is not checked again until the process restarts.
 */
const checkDue = async (
  services: any,
  wire: Pick<PikkuWire, 'rpc'>,
  widget: string,
  projectKey: string,
  key: string,
  timeoutMs: number
) => {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let abandoned: Promise<unknown> | undefined
  const release = () => void inFlight.delete(key)
  try {
    await checkProject(
      services,
      { ...wire, signal: controller.signal },
      widget,
      projectKey,
      (check) => {
        return Promise.race([
          check,
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              abandoned = check
              const error = new Error(
                `Attention check '${widget}' did not finish within ${timeoutMs}ms`
              )
              reject(error)
              controller.abort(error)
            }, timeoutMs)
          }),
        ])
      }
    )
  } finally {
    clearTimeout(timer)
    // Only once the result is stored, and for an abandoned check once it
    // settles: released earlier, a later tick would start a second copy.
    if (abandoned) abandoned.then(release, release)
    else release()
  }
}

/**
 * The one attention timer's body. For every widget and every project that has
 * asked for it, checks those whose stored run is older than the func's `every`
 * (or that have none yet), at most `refreshConcurrency` at once across the
 * process. Returns how many it checked and stored.
 */
export const refreshDueAttention = async (
  services: any,
  wire: Pick<PikkuWire, 'rpc'>
): Promise<number> => {
  const app = appServices(services)
  const store = attentionResultStore(app)
  const settings = await attentionSettings(app)
  const logFailure = (widget: string, error: unknown) =>
    app.logger?.error(
      `[pikku] Attention check '${widget}' could not be read or stored`,
      error
    )
  const checks: Array<Promise<number>> = []

  for (const [widget, attention] of pikkuState(null, 'attention', 'funcs')) {
    const interval = everyMs(attention.every) ?? 0
    const timeoutMs = checkTimeoutMs(attention, settings.checkMaxTimeoutMs)
    try {
      for (const projectKey of await store.projectKeys(widget)) {
        const key = `${widget}\u0000${projectKey}`
        if (inFlight.has(key)) continue
        const last = await store.get(projectKey, widget)
        if (
          last &&
          Date.now() - new Date(last.updatedAt).getTime() <
            interval - DUE_EARLY_MS
        ) {
          continue
        }
        if (inFlight.has(key)) continue
        inFlight.add(key)
        checks.push(
          (async () => {
            await takeSlot(settings.refreshConcurrency)
            try {
              await checkDue(app, wire, widget, projectKey, key, timeoutMs)
              return 1
            } catch (error) {
              logFailure(widget, error)
              return 0
            } finally {
              freeSlot()
            }
          })()
        )
      }
    } catch (error) {
      logFailure(widget, error)
    }
  }

  return (await Promise.all(checks)).reduce<number>((a, b) => a + b, 0)
}
