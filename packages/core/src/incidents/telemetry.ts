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

/** Read recent HTTP 5xx evidence. Even an untruncated result cannot prove recovery. */
export async function readIncidentFailures(
  store: Pick<TelemetryStore, 'rootSpans'>,
  scope: TelemetryScope,
  options: { now: number; accept?: (span: SpanRecord) => boolean }
) {
  const { now, accept } = options
  if (!Number.isSafeInteger(now) || now < 0 || !Number.isSafeInteger(now + 1))
    throw new RangeError('Invalid incident read time')
  const since = Math.max(0, now - 60_000)
  const groups = new Map<string, IncidentFailureGroup>()
  let truncated = false
  async function visit(
    from: number,
    until: number,
    budget: number
  ): Promise<void> {
    const rows = await store.rootSpans(scope, {
      since: from,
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
        status < 500 ||
        status >= 600 ||
        !Number.isSafeInteger(startAt) ||
        startAt < from ||
        startAt >= until ||
        !Number.isSafeInteger(endAt) ||
        endAt < startAt ||
        endAt > now ||
        (accept && !accept(span))
      )
        continue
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
        outcome: 'fault',
        cause: 'HTTP server error',
      })
    }
  }
  await visit(since, now + 1, maxReads)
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
  return { groups: result, truncated, coverage: 'partial' as const }
}
