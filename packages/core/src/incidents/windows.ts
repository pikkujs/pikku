import { emptyState } from './store.js'
import type {
  IncidentCondition,
  IncidentDuration,
  OutcomeSample,
} from './contracts.js'

export function duration(value: IncidentDuration) {
  if (typeof value !== 'string') throw new Error('Invalid incident duration')
  const match = /^([1-9]\d{0,5})([smh])$/.exec(value)
  if (!match) throw new Error('Invalid incident duration')
  const ms =
    Number(match[1]) *
    (match[2] === 'h' ? 3600000 : match[2] === 'm' ? 60000 : 1000)
  if (ms > 86400000) throw new Error('Incident window exceeds 24h')
  return ms
}

export function facts(
  samples: readonly OutcomeSample[],
  end: number,
  width: number,
  aligned: boolean
) {
  const values = samples.filter((s) =>
    aligned
      ? s.at >= end - width && s.at < end
      : s.at > end - width && s.at <= end
  )
  const success = values.filter((s) => s.outcome === 'success')
  const durations = success
    .map((s) => s.durationMs)
    .filter((v): v is number => v !== undefined && Number.isFinite(v) && v >= 0)
    .sort((a, b) => a - b)
  const p95Ms =
    durations.length === success.length
      ? durations[Math.ceil(success.length * 0.95) - 1]
      : undefined
  return {
    faults: values.length - success.length,
    requests: values.length,
    p95Ms,
    windowMs: width,
  }
}

const width = 300_000
const week = 7 * 86400_000

export function usesLatencyHistory(when: IncidentCondition) {
  return (
    'p95' in when &&
    when.baselineMultiple !== undefined &&
    duration(when.within) === width &&
    when.consecutive === 3 &&
    when.minRequests >= 100
  )
}

export interface IncidentLatencyHistory {
  coverage: string
  policyVersion: string
  clean: [end: number, p95Ms: number][]
  recent: (ReturnType<typeof facts> & { end: number })[]
  frozenMs?: number
  baselineMs?: number
  conflictAt?: number
}

function median(clean: IncidentLatencyHistory['clean'], before: number) {
  if (
    clean.some(
      ([end, ms], i) =>
        !Number.isSafeInteger(end) ||
        end % width !== 0 ||
        end <= 0 ||
        !Number.isFinite(ms) ||
        ms <= 0 ||
        (i > 0 && end <= clean[i - 1][0])
    )
  )
    return
  const values = clean
    .filter(([end]) => end <= before && end > before - week)
    .map(([, ms]) => ms)
    .sort((a, b) => a - b)
  if (values.length < 24) return
  const mid = Math.floor(values.length / 2)
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2
}

export function latencyWindow(
  previous: IncidentLatencyHistory | undefined,
  coverage: string,
  policyVersion: string,
  samples: readonly OutcomeSample[],
  since: number,
  until: number,
  active: boolean
) {
  const end = until - (until % width)
  if (since > end - width) return
  const history: IncidentLatencyHistory =
    previous?.coverage === coverage && previous.policyVersion === policyVersion
      ? previous
      : { coverage, policyVersion, clean: [], recent: [] }
  if (history.conflictAt !== undefined && history.conflictAt >= end) return
  const last = history.recent[0]
  if (last && last.end > end) return
  const current = facts(samples, end, width, true)
  if (last?.end === end) {
    if (
      last.requests !== current.requests ||
      last.faults !== current.faults ||
      last.p95Ms !== current.p95Ms
    ) {
      history.conflictAt = end
      history.clean = history.clean.filter(([at]) => at !== end)
      history.recent = []
      delete history.baselineMs
      if (!active) delete history.frozenMs
      return
    }
  } else {
    if (!active && last && last.end < end - width) delete history.frozenMs
    history.recent = [
      { end, ...current },
      ...history.recent.filter(
        (w, index) => index < 2 && w.end === end - (index + 1) * width
      ),
    ]
    history.clean = history.clean.filter(([at]) => at > end - 3 * width - week)
  }
  const baselineMs = history.frozenMs ?? median(history.clean, end - 3 * width)
  history.baselineMs = baselineMs
  return { history, baselineMs, end, fresh: last?.end !== end }
}

export function recordLatencyWindow(
  window: NonNullable<ReturnType<typeof latencyWindow>>,
  degraded: ReadonlySet<number>,
  active: boolean
) {
  const { history, end, baselineMs, fresh } = window
  if (!fresh) return
  const current = history.recent[0]
  if (degraded.size)
    history.clean = history.clean.filter(([at]) => !degraded.has(at))
  if (degraded.has(end) && baselineMs) {
    history.frozenMs = baselineMs
  } else if (
    !active &&
    !current.faults &&
    current.requests >= 100 &&
    current.p95Ms &&
    current.p95Ms > 0
  ) {
    delete history.frozenMs
    history.clean.push([end, current.p95Ms])
  }
}

export function previewIncidentLatency(
  history: IncidentLatencyHistory,
  until: number
) {
  const state = emptyState()
  const end = until - (until % width)
  if (
    !Number.isSafeInteger(until) ||
    end <= 0 ||
    (history.recent[0]?.end ?? 0) > end ||
    (history.conflictAt ?? 0) >= end
  )
    return state
  state.latency = structuredClone(history)
  state.latency.recent = state.latency.recent.filter((w) => w.end < end)
  state.latency.clean = state.latency.clean.filter(([at]) => at < end)
  delete state.latency.baselineMs
  return state
}
