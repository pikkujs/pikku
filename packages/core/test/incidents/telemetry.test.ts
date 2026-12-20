import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  readIncidentFailures,
  readIncidentRecovery,
  IncidentManager,
  MemoryIncidentStore,
} from '../../src/incidents/index.js'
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
          throw new Error('offline')
        },
      },
      scope,
      { now }
    ),
    /offline/
  )
})

const terminal = (i: number, end: number, status = 200, producer = 'a') => {
  const row = span(i, end - 1)
  Object.assign(row.attributes, {
    'pikku.outcome.sequence': i,
    'pikku.outcome.producer': producer,
    'http.response.status_code': status,
  })
  return row
}
const read = (rows: SpanRecord[], producers = ['a']) =>
  readIncidentRecovery({ rootSpans: async () => rows }, scope, {
    now: 180100,
    until: 180000,
    producers,
  })

test('recovery requires a bounded contiguous interval from every enrolled producer', async () => {
  const a = [
    terminal(1, 1000),
    terminal(2, 61000),
    terminal(3, 121000),
    terminal(4, 180000),
  ]
  const b = [terminal(5, 2000, 404, 'b'), terminal(6, 180001, 200, 'b')]
  const proof = await read([...a, ...b, ...a].reverse(), ['a', 'b'])
  assert.equal(proof?.since, 2001)
  assert.equal(proof?.groups[0].facts.length, 5)
  assert.equal(await read(a, ['a', 'b']), undefined)
  assert.equal(await read([...a, ...b]), undefined)
  assert.equal(await read(a.slice(0, 3)), undefined)
  assert.equal(await read([...a, terminal(2, 61000, 500)]), undefined)
  assert.equal(await read([...a, terminal(5, 179999)]), undefined)
  assert.equal(await read([...a, span(6)]), undefined)
  assert.equal(await read([...a, terminal(5, 180010, 600)]), undefined)
  assert.equal(await read(Array(1000).fill(a[0])), undefined)
  assert.equal((await read([a[0], a[2], a[3]]))?.since, 121001)
})

test('only covered windows after the breach close an incident and replay is idempotent', async () => {
  const manager = new IncidentManager(new MemoryIncidentStore(), {
    scope: {
      organizationId: 'org',
      projectId: scope.project,
      stageId: scope.stage,
    },
    subject: 'checkout',
    policyVersion: 'deployment',
    now: () => time,
    policies: {
      burst: {
        name: 'Burst',
        description: 'Fail',
        rules: [
          {
            id: 'one',
            when: { errors: 1, within: '30s' },
            action: 'incident',
            severity: 'high',
          },
        ],
        recovery: {
          within: '1m',
          consecutive: 2,
          minRequests: 1,
          errorRateBelow: 0.01,
        },
      },
    },
  })
  let time = 1000
  const rows = [
    terminal(1, 1000, 500),
    terminal(2, 61000),
    terminal(3, 121000),
    terminal(4, 180000),
  ]
  const complete = await read(rows)
  assert.ok(complete)
  await manager.reportBatch(complete.groups[0].facts.slice(0, 1))
  time = 180100
  const status = async () => (await manager.incidents.list()).items[0].state
  for (const input of [
    [rows[0], rows[2], rows[3]],
    [rows[0], terminal(2, 61000, 404), ...rows.slice(2)],
    [...rows, terminal(5, 180010, 503)],
    [rows[0], terminal(2, 61000, 500), ...rows.slice(2)],
    rows.map((r, i) =>
      i === 1
        ? { ...r, attributes: { ...r.attributes, 'pikku.org.id': 'other' } }
        : r
    ),
  ]) {
    const proof = await read(input)
    assert.ok(proof)
    await manager.advanceFromTelemetry(proof)
    assert.equal(await status(), 'open')
  }
  const silent = await read([
    rows[0],
    rows[1],
    terminal(3, 121000, 404),
    rows[3],
  ])
  assert.ok(silent)
  await manager.advanceFromTelemetry(silent)
  assert.equal((await manager.incidents.list()).items[0].recovery, 'unknown')
  await assert.rejects(
    manager.advanceFromTelemetry({
      ...complete,
      scope: { ...scope, stage: 'other' },
    })
  )
  await manager.advanceFromTelemetry(complete)
  await manager.advanceFromTelemetry(complete)
  assert.equal(await status(), 'resolved')
  assert.equal((await manager.issues.list()).items[0].state, 'resolved')
  assert.deepEqual((await manager.incidents.list()).items[0].verifiedWindow, {
    since: 1001,
    until: 180000,
  })
  await manager.issues.report({
    operationId: 'late',
    eventId: 'late',
    at: 180000,
    outcome: 'fault',
  })
  assert.equal(await status(), 'open')
})
