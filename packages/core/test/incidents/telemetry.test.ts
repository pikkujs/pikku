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
  const { items } = await manager.incidents.list()
  assert.equal(items.length, 2)
  assert.equal(items.find((row) => row.episode === 1)?.recovery, 'verified')
  assert.equal(items.find((row) => row.episode === 2)?.state, 'open')
  assert.ok(items[0].id < items[1].id)
})

test('covered latency opens once from successful traffic, survives gaps and needs clean windows', async () => {
  let clock = 180100
  const store = new MemoryIncidentStore()
  const create = () =>
    new IncidentManager(store, {
      scope: {
        organizationId: 'org',
        projectId: scope.project,
        stageId: scope.stage,
      },
      subject: 'checkout',
      policyVersion: 'deployment',
      now: () => clock,
      policies: {
        slow: {
          name: 'Slow requests',
          description: 'Page on a sustained latency breach',
          rules: [
            {
              id: 'p95',
              action: 'incident',
              severity: 'high',
              when: { p95: '1s', within: '1m', consecutive: 2, minRequests: 2 },
            },
          ],
          recovery: {
            within: '1m',
            minRequests: 2,
            errorRateBelow: 0.01,
            p95Below: '1s',
            consecutive: 2,
          },
        },
      },
    })
  const slow = (i: number, at: number) => ({
    ...terminal(i, at),
    startAt: at - 1500,
    durationMs: 1500,
  })
  const rows = [
    terminal(1, 1000),
    slow(2, 62000),
    slow(3, 65000),
    slow(4, 122000),
    slow(5, 125000),
    terminal(6, 180000),
  ]
  const proof = await read(rows)
  assert.ok(proof)
  const monitor = create()
  await monitor.advanceFromTelemetry({ ...proof, since: 60001 })
  await monitor.advance(180000, false)
  assert.equal((await monitor.issues.list()).items.length, 0)
  await Promise.all([
    monitor.advanceFromTelemetry(proof),
    create().advanceFromTelemetry(proof),
  ])
  assert.equal((await monitor.inbox()).length, 1)
  assert.equal((await monitor.issues.list()).items[0].occurrences, 1)
  assert.equal(
    (await monitor.incidents.list()).items[0].decision.matches[0].p95Ms,
    1500
  )
  clock = 360100
  const healthy = await readIncidentRecovery(
    {
      rootSpans: async () => [
        ...rows,
        terminal(7, 241000),
        terminal(8, 242000),
        terminal(9, 301000),
        terminal(10, 302000),
        terminal(11, 360000),
      ],
    },
    scope,
    { now: clock, until: 360000, producers: ['a'] }
  )
  assert.ok(healthy)
  await monitor.advanceFromTelemetry({ ...healthy, since: 240001 })
  assert.equal((await monitor.incidents.list()).items[0].state, 'open')
  await monitor.advanceFromTelemetry(healthy)
  assert.equal((await monitor.incidents.list()).items[0].recovery, 'verified')
  await monitor.advanceFromTelemetry(proof)
  assert.equal((await monitor.incidents.list()).items.length, 1)
})

test('verified rates use the whole eligible denominator and never include the boundary twice', async () => {
  const create = () =>
    new IncidentManager(new MemoryIncidentStore(), {
      scope: {
        organizationId: 'org',
        projectId: scope.project,
        stageId: scope.stage,
      },
      subject: 'checkout',
      policyVersion: 'deployment',
      now: () => 180100,
      policies: {
        rate: {
          name: 'Errors',
          description: 'Page on high error rate',
          rules: [
            {
              id: 'rate',
              action: 'incident',
              severity: 'critical',
              when: { errorRate: 0.5, minRequests: 4, within: '1m' },
            },
          ],
        },
      },
    })
  const proof = await read([
    terminal(1, 1000),
    terminal(2, 120000, 500),
    terminal(3, 123000, 503),
    terminal(4, 130000),
    terminal(5, 131000),
    terminal(6, 132000, 404),
    terminal(7, 180000),
  ])
  assert.ok(proof)
  const m = create()
  await m.advanceFromTelemetry(proof)
  assert.equal((await m.inbox()).length, 0)
  await m.reportBatch(
    proof.groups[0].facts.filter((f) => f.outcome === 'fault')
  )
  assert.equal((await m.inbox()).length, 0)
  await m.advanceFromTelemetry({ ...proof, since: 120001 })
  assert.equal((await m.inbox()).length, 0)
  await m.advanceFromTelemetry(proof)
  assert.equal((await m.inbox()).length, 1)
  const match = (await m.incidents.list()).items[0].decision.matches[0]
  assert.equal(match.requests, 4)
  assert.equal(match.faults, 2)
})

test('a later fault blocks recovery without hiding a proven earlier breach', async () => {
  const manager = new IncidentManager(new MemoryIncidentStore(), {
    scope: {
      organizationId: 'org',
      projectId: scope.project,
      stageId: scope.stage,
    },
    subject: 'checkout',
    policyVersion: 'deployment',
    now: () => 180100,
    policies: {
      rate: {
        name: 'Errors',
        description: 'High rate',
        rules: [
          {
            id: 'rate',
            action: 'incident',
            severity: 'high',
            when: { errorRate: 0.5, minRequests: 2, within: '1m' },
          },
        ],
      },
    },
  })
  const proof = await read([
    terminal(1, 1000),
    terminal(2, 122000, 500),
    terminal(3, 150000),
    terminal(4, 180000, 500),
  ])
  assert.ok(proof)
  await manager.reportBatch(
    proof.groups[0].facts.filter((f) => f.outcome === 'fault')
  )
  await manager.advanceFromTelemetry(proof)
  const incidents = (await manager.incidents.list()).items
  assert.equal(incidents.length, 1)
  assert.equal(incidents[0].decision.matches[0].requests, 2)
})

test('extended start lookback captures recent completions without paging for stale or future evidence', async () => {
  const options = { now: 1_000_000, startLookbackMs: 600_000 }
  const stamps = [939999, 940000, 999999, 1000000, 1000001]
  const rows = stamps.map((endAt, i) => ({
    ...span(i, 400000),
    endAt,
    durationMs: endAt - 400000,
  }))
  rows.push({ ...span(10, 399999), endAt: 999999, durationMs: 600000 })
  let query: unknown
  const result = await readIncidentFailures(
    {
      async rootSpans(_, q) {
        query = q
        return rows
      },
    },
    scope,
    options
  )
  assert.deepEqual(
    result.groups[0]?.facts.map((f) => f.at),
    [940000, 999999, 1000000]
  )
  assert.deepEqual(query, {
    since: 400000,
    until: 1000001,
    completed: { since: 940000, until: 1000001 },
    wireType: 'http',
    limit: 1000,
  })
  assert.equal(result.coverage, 'partial')
})
test('extended reads split by completion so simultaneous starts cannot hide a burst', async () => {
  const options = { now: 1_000_000, startLookbackMs: 600000 }
  const rows = Array.from({ length: 1200 }, (_, i) => ({
    ...span(i, 500000),
    endAt: 940000 + 50 * i,
    durationMs: 440000 + 50 * i,
  }))
  let calls = 0
  const result = await readIncidentFailures(
    {
      async rootSpans(_, q) {
        calls++
        return rows
          .filter(
            (s) =>
              s.startAt >= q.since &&
              s.startAt < q.until! &&
              (!q.completed ||
                (s.endAt >= q.completed.since && s.endAt < q.completed.until))
          )
          .slice(0, q.limit)
      },
    },
    scope,
    options
  )
  assert.equal(result.groups[0]?.facts.length, 1200)
  assert.equal(result.truncated, false)
  assert.equal(calls, 3)
})
test('invalid completion lookbacks never open a store read', async () => {
  for (const startLookbackMs of [59999, 60000.5, 86400001, NaN]) {
    const options = { now, startLookbackMs }
    await assert.rejects(
      readIncidentFailures(
        {
          async rootSpans() {
            throw new Error('unexpected read')
          },
        },
        scope,
        options
      ),
      RangeError
    )
  }
})

test('overlapping scans can declare a late burst exactly once without expanding the rule window', async () => {
  const clock = 180000
  const lookback = 90000
  const rows = [
    span(1, clock - lookback - 2),
    span(2, clock - lookback - 1),
    span(3, clock - 75001),
  ]
  const store = {
    async rootSpans() {
      return rows
    },
  }
  const read = (failureLookbackMs?: number) =>
    readIncidentFailures(store, scope, {
      now: clock,
      startLookbackMs: 600000,
      failureLookbackMs,
    })
  assert.equal((await read()).groups.length, 0)
  const { groups } = await read(lookback)
  const facts = groups[0].facts
  assert.deepEqual(
    facts.map((f) => f.at),
    [90000, 105000]
  )
  const create = (failureLookbackMs?: number) =>
    new IncidentManager(new MemoryIncidentStore(), {
      scope: {
        organizationId: 'org',
        projectId: scope.project,
        stageId: scope.stage,
      },
      subject: 'checkout',
      policyVersion: '1',
      now: () => clock,
      failureLookbackMs,
      policies: {
        burst: {
          name: 'Burst',
          description: 'Fail',
          rules: [
            {
              id: 'two',
              when: { errors: 2, within: '30s' },
              action: 'incident',
              severity: 'high',
            },
          ],
        },
      },
    })
  const manager = create(lookback)
  await manager.reportBatch(facts)
  await manager.reportBatch(facts)
  assert.equal((await manager.incidents.list()).items.length, 1)
  assert.equal((await manager.inbox()).length, 1)
  assert.equal((await manager.issues.list()).items[0].occurrences, 2)
  const standard = create()
  await standard.reportBatch(facts)
  assert.equal((await standard.incidents.list()).items.length, 0)
  const apart = create(lookback)
  await apart.reportBatch([facts[0], { ...facts[1], at: facts[0].at + 30001 }])
  assert.equal((await apart.incidents.list()).items.length, 0)
  for (const invalid of [0, -1, NaN, 1.5, 86400001]) {
    assert.throws(() => create(invalid), /lookback/)
    await assert.rejects(read(invalid), /lookback/)
  }
})
