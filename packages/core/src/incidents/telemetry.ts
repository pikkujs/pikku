import type {
  SpanRecord,
  TelemetryScope,
  TelemetryStore,
} from '../telemetry-store/index.js'
import type { TerminalOutcome } from './contracts.js'

export interface IncidentFailureGroup {
  subject: string
  tenantId?: string
  facts: TerminalOutcome[]
}

const identifier = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-zA-Z0-9._:/@-]{1,160}$/.test(value)

const limit = 1000
const maxReads = 7

type Source = Pick<TelemetryStore, 'rootSpans'>
type Options = { now: number; accept?: (span: SpanRecord) => boolean }

async function readRoots(
  store: Source,
  scope: TelemetryScope,
  { now, accept }: Options,
  lookback: number,
  consume: (
    row: SpanRecord,
    subject: string,
    tenantId: string | undefined,
    status: number
  ) => void,
  startLookbackMs?: number
) {
  if (!Number.isSafeInteger(now) || now < 0 || !Number.isSafeInteger(now + 1))
    throw new RangeError('Invalid incident read time')
  if (
    startLookbackMs !== undefined &&
    (!Number.isSafeInteger(startLookbackMs) ||
      startLookbackMs < lookback ||
      startLookbackMs > 86400000)
  )
    throw new RangeError('Invalid incident start lookback')
  const since = Math.max(0, now - lookback)
  let invalid = false
  let truncated = false
  async function visit(
    from: number,
    until: number,
    budget: number
  ): Promise<void> {
    const start =
      startLookbackMs === undefined ? from : Math.max(0, now - startLookbackMs)
    const rows = await store.rootSpans(scope, {
      since: start,
      ...(startLookbackMs !== undefined && {
        completed: { since: from, until },
      }),
      until,
      wireType: 'http',
      limit,
    })
    if (rows.length >= limit) {
      if (until - from > 1 && budget >= 3) {
        const mid = from + Math.floor((until - from) / 2)
        const left = Math.floor((budget - 1) / 2)
        await visit(from, mid, left)
        return visit(mid, until, budget - left - 1)
      }
      truncated = true
    }
    for (const span of rows) {
      if (accept && !accept(span)) continue
      const { traceId, spanId, startAt, endAt, attributes } = span
      const subject = attributes['pikku.function.id']
      const status = attributes['http.response.status_code']
      const tenantId = attributes['pikku.org.id']
      if (
        span.parentSpanId !== undefined ||
        attributes['pikku.trace.unrecorded_parent_span_id'] !== undefined ||
        attributes['pikku.wire.type'] !== 'http' ||
        !identifier(subject) ||
        !identifier(traceId) ||
        !identifier(spanId) ||
        (tenantId !== undefined && !identifier(tenantId)) ||
        typeof status !== 'number' ||
        !Number.isInteger(status) ||
        status < 200 ||
        status >= 600 ||
        !Number.isSafeInteger(startAt) ||
        startAt < start ||
        startAt >= until ||
        !Number.isSafeInteger(endAt) ||
        endAt < startAt ||
        endAt > now ||
        (startLookbackMs !== undefined && (endAt < from || endAt >= until))
      ) {
        invalid = true
        continue
      }
      consume(span, subject, tenantId, status)
    }
  }
  await visit(since, now + 1, maxReads)
  return { truncated, invalid }
}

function append(
  groups: Map<string, IncidentFailureGroup>,
  span: SpanRecord,
  subject: string,
  tenantId: string | undefined,
  status: number
) {
  const { traceId, spanId, endAt } = span
  const key = JSON.stringify([subject, tenantId])
  let group = groups.get(key)
  if (!group) {
    group = { subject, tenantId, facts: [] }
    groups.set(key, group)
  }
  group.facts.push({
    at: endAt,
    eventId: traceId + ':' + spanId,
    operationId: traceId,
    ...(status >= 500
      ? { outcome: 'fault' as const, cause: 'HTTP server error' }
      : { outcome: 'success' as const, durationMs: endAt - span.startAt }),
  })
}

function ordered(groups: Map<string, IncidentFailureGroup>) {
  const result: IncidentFailureGroup[] = []
  for (const key of [...groups.keys()].sort()) {
    const group = groups.get(key)!
    group.facts.sort(
      (a, b) =>
        a.at - b.at ||
        (a.eventId < b.eventId ? -1 : a.eventId === b.eventId ? 0 : 1)
    )
    result.push(group)
  }
  return result
}

export function failureLookback(ms = 60_000) {
  if (!Number.isSafeInteger(ms) || ms < 1 || ms > 86_400_000)
    throw new RangeError('Invalid incident failure lookback')
  return ms
}

/** Read recent HTTP 5xx evidence. Even an untruncated result cannot prove recovery. */
export async function readIncidentFailures(
  store: Source,
  scope: TelemetryScope,
  options: Options & { startLookbackMs?: number; failureLookbackMs?: number }
) {
  const groups = new Map<string, IncidentFailureGroup>()
  const { truncated } = await readRoots(
    store,
    scope,
    options,
    failureLookback(options.failureLookbackMs),
    (span, subject, tenant, status) => {
      if (status >= 500) append(groups, span, subject, tenant, status)
    },
    options.startLookbackMs
  )
  return { groups: ordered(groups), truncated, coverage: 'partial' as const }
}

export interface IncidentRecoveryEvidence {
  scope: TelemetryScope
  since: number
  until: number
  groups: IncidentFailureGroup[]
}

/** Prove the contiguous suffix shared by every independently enrolled producer. */
export async function readIncidentRecovery(
  store: Source,
  scope: TelemetryScope,
  options: Options & { producers: readonly string[]; until: number }
): Promise<IncidentRecoveryEvidence | undefined> {
  const { producers, until, now } = options
  if (
    !Number.isSafeInteger(until) ||
    until <= 0 ||
    until > now ||
    now - until > 60_000 ||
    !producers.length ||
    producers.length > 64 ||
    new Set(producers).size !== producers.length ||
    !producers.every(identifier)
  )
    return
  const streams = new Map(
    producers.map((id) => [id, new Map<number, number>()])
  )
  const operations = new Map<string, string>()
  const groups = new Map<string, IncidentFailureGroup>()
  let conflict = false
  const { truncated, invalid } = await readRoots(
    store,
    scope,
    options,
    600_000,
    (span, subject, tenant, status) => {
      const producer = span.attributes['pikku.outcome.producer']
      const seq = span.attributes['pikku.outcome.sequence']
      const stream = typeof producer === 'string' && streams.get(producer)
      if (
        !stream ||
        typeof seq !== 'number' ||
        !Number.isSafeInteger(seq) ||
        seq < 1
      ) {
        conflict = true
        return
      }
      const identity = JSON.stringify([
        producer,
        seq,
        span.spanId,
        span.startAt,
        span.endAt,
        subject,
        tenant,
        status,
      ])
      const old = operations.get(span.traceId)
      if (old === identity) return
      if (old !== undefined || stream.has(seq)) {
        conflict = true
        return
      }
      operations.set(span.traceId, identity)
      stream.set(seq, span.endAt)
      if (status < 400 || status >= 500)
        append(groups, span, subject, tenant, status)
    }
  )
  if (truncated || invalid || conflict) return
  let since = 0
  for (const stream of streams.values()) {
    const rows = [...stream].sort(([a], [b]) => a - b)
    if (!rows.length || rows[rows.length - 1][1] < until) return
    let previous = 0
    let last = -1
    for (const [seq, at] of rows) {
      if (at < last) return
      // Earlier completions can share this millisecond with a missing outcome.
      if (!previous || seq !== previous + 1) since = Math.max(since, at + 1)
      last = at
      previous = seq
    }
  }
  if (since >= until) return
  return { scope: { ...scope }, since, until, groups: ordered(groups) }
}
