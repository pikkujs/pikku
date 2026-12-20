import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readIncidentFailures } from '../../src/incidents/index.js'
import type {
  SpanRecord,
  TelemetryStore,
} from '../../src/telemetry-store/index.js'

const scope = { project: 'shop', stage: 'test' }
const now = 90_000
const span = (i: number, at: number = now - 1): SpanRecord => ({
  traceId: 'trace' + i,
  spanId: 'span' + i,
  name: 'checkout',
  kind: 'server',
  startAt: at,
  endAt: at + 1,
  durationMs: 1,
  status: 'ok',
  attributes: {
    'pikku.function.id': 'checkout',
    'pikku.wire.type': 'http',
    'http.response.status_code': 503,
  },
})

test('scoped store reads accept returned 5xx, reject nonterminal evidence and isolate tenants', async () => {
  const withAttrs = (extra: SpanRecord['attributes']) => ({
    ...span(0),
    attributes: { ...span(0).attributes, ...extra },
  })
  const { groups, coverage } = await readIncidentFailures(
    {
      async rootSpans(s, q) {
        assert.deepEqual(s, scope)
        assert.equal(q.wireType, 'http')
        assert.equal(q.status, undefined)
        return [
          { ...span(1), statusMessage: 'private' },
          withAttrs({ 'pikku.org.id': 'other' }),
          withAttrs({ 'pikku.org.id': '' }),
          withAttrs({ 'pikku.trace.unrecorded_parent_span_id': 'parent' }),
          { ...span(2), parentSpanId: 'parent' },
          span(3, now),
          span(4, now - 61_000),
          withAttrs({ 'http.response.status_code': 404 }),
          withAttrs({ 'http.response.status_code': 600 }),
          withAttrs({ 'pikku.wire.type': 'rpc' }),
          span(5),
        ]
      },
    },
    scope,
    { now, accept: (row) => row.traceId !== 'trace5' }
  )
  assert.equal(coverage, 'partial')
  assert.equal(groups.length, 2)
  assert.deepEqual(
    groups.map((g) => g.facts.length),
    [1, 1]
  )
  assert.equal(
    groups.find((g) => g.tenantId === 'other')?.facts[0]?.operationId,
    'trace0'
  )
  assert.equal(groups.find((g) => !g.tenantId)?.facts[0]?.operationId, 'trace1')
  assert.ok(!JSON.stringify(groups).includes('private'))
})

test('a saturated read splits half-open intervals and flags an indivisible burst', async () => {
  const rows = Array.from({ length: 1200 }, (_, i) =>
    span(i, now - 29000 - i * 2)
  )
  let calls = 0
  const store: Pick<TelemetryStore, 'rootSpans'> = {
    async rootSpans(_, q) {
      calls++
      return rows
        .filter((s) => s.startAt >= q.since && s.startAt < q.until!)
        .slice(0, q.limit)
    },
  }
  const split = await readIncidentFailures(store, scope, { now })
  assert.equal(split.truncated, false)
  assert.equal(split.groups[0]?.facts.length, 1200)
  assert.equal(
    new Set(split.groups[0]?.facts.map((f) => f.operationId)).size,
    1200
  )
  calls = 0
  rows.forEach((s) => {
    s.startAt = now - 1
    s.endAt = now
  })
  const hot = await readIncidentFailures(store, scope, { now })
  assert.equal(hot.truncated, true)
  assert.ok(calls <= 7)
  assert.equal(hot.groups[0]?.facts.length, 1000)
})
test('failed reads propagate instead of suggesting a healthy stage', async () => {
  await assert.rejects(
    readIncidentFailures(
      {
        async rootSpans() {
          throw Error('offline')
        },
      },
      scope,
      { now }
    ),
    /offline/
  )
})
