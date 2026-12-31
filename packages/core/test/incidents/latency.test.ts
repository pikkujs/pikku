import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  IncidentManager,
  MemoryIncidentStore,
} from '../../src/incidents/index.js'

const width = 300_000
function fixture() {
  const store = new MemoryIncidentStore()
  const scope = { project: 'shop', stage: 'test' }
  let clock = 0
  const manager = (
    tenantId = 'a',
    latencyCoverage = 'roster',
    policyVersion = 'one'
  ) =>
    new IncidentManager(store, {
      scope: {
        organizationId: 'org',
        projectId: scope.project,
        stageId: scope.stage,
        tenantId,
      },
      subject: 'checkout',
      policyVersion,
      now: () => clock,
      latencyCoverage,
      policies: {
        slow: {
          name: 'Checkout',
          description: 'Relative p95',
          rules: [
            {
              id: 'slow',
              when: {
                p95: '1s',
                within: '5m',
                consecutive: 3,
                minRequests: 100,
                baselineMultiple: 2,
              },
              action: 'incident',
              severity: 'high',
            },
          ],
          recovery: {
            within: '5m',
            consecutive: 1,
            minRequests: 100,
            errorRateBelow: 0.01,
            p95Below: '1s',
          },
        },
      },
    })
  const tick = async (
    n: number,
    ms = 500,
    count = 100,
    skip = 0,
    tenant = 'a',
    coverage = 'roster',
    version = 'one',
    offset = 0
  ) => {
    clock = n * width + offset
    const facts = Array.from({ length: count }, (_, i) => ({
      eventId: String(clock + i),
      operationId: String(clock + i),
      at: n * width - 2000 + i,
      outcome: 'success' as const,
      durationMs: ms,
    }))
    await manager(tenant, coverage, version).advanceFromTelemetry({
      scope,
      since: n * width - width + skip,
      until: clock,
      groups: [{ subject: 'checkout', tenantId: tenant, facts }],
    })
  }
  const warm = async (n = 24) => {
    for (let i = 1; i <= n; i++) await tick(i)
  }
  return {
    manager,
    tick,
    warm,
    store,
    setClock: (time: number) => {
      clock = time
    },
  }
}

test('one proven window per tick builds a weekly reference and freezes it across sustained degradation', async () => {
  const { manager, tick, warm } = fixture()
  await warm()
  for (let i = 25; i <= 26; i++) await tick(i, 1000)
  assert.deepEqual(await manager().inbox(), [])
  await Promise.all([tick(27, 1000), tick(27, 1000)])
  assert.equal((await manager().inbox()).length, 1)
  for (let i = 28; i <= 60; i++) await tick(i, 1000)
  const [issue] = (await manager().issues.list()).items
  assert.equal(issue.occurrences, 34)
  assert.equal((await manager().inbox()).length, 1)
  await tick(61, 499)
  assert.equal((await manager().incidents.list()).items[0].recovery, 'verified')
})

test('warmup excludes the evaluation windows, sparse and partial buckets, duplicate ticks and other tenants', async () => {
  const { manager, tick, warm } = fixture()
  await warm(23)
  await tick(23)
  await tick(24, 500, 99)
  await tick(25, 500, 100, 1)
  await tick(26, 500, 100, 0, 'b')
  for (let i = 27; i <= 29; i++) await tick(i, 1000)
  assert.deepEqual(await manager().inbox(), [])
  await tick(30, 500)
  for (let i = 31; i <= 33; i++) await tick(i, 1000)
  assert.equal((await manager().inbox()).length, 1)
})

test('coverage gaps break consecutive latency windows and replays cannot fill the missing interval', async () => {
  const { manager, tick, warm } = fixture()
  await warm()
  await tick(25, 1000)
  await tick(26, 1000, 100, 1)
  await tick(27, 1000)
  await tick(28, 1000)
  assert.deepEqual(await manager().inbox(), [])
  await tick(29, 1000)
  assert.equal((await manager().inbox()).length, 1)
})
for (const reset of ['week', 'roster', 'version', 'tenant'])
  test('relative latency discards unrelated history on ' + reset, async () => {
    const { manager, tick, warm } = fixture()
    await warm()
    const tenant = reset === 'tenant' ? 'b' : 'a'
    const coverage = reset === 'roster' ? 'roster2' : 'roster'
    const version = reset === 'version' ? 'two' : 'one'
    for (let i = 25; i <= 27; i++)
      await tick(
        i + (reset === 'week' ? 2016 : 0),
        1000,
        100,
        0,
        tenant,
        coverage,
        version
      )
    assert.deepEqual(await manager(tenant, coverage, version).inbox(), [])
  })

test('a later poll of the same completed interval cannot count a second latency occurrence', async () => {
  const { manager, tick, warm } = fixture()
  await warm()
  for (let i = 25; i <= 27; i++) await tick(i, 1000)
  await tick(27, 1000, 100, 0, 'a', 'roster', 'one', 10000)
  assert.equal((await manager().issues.list()).items[0].occurrences, 1)
})

test('manual resolution retires the previous three evaluation windows', async () => {
  const { manager, tick, warm } = fixture()
  await warm()
  for (let i = 25; i <= 27; i++) await tick(i, 1000)
  const [incident] = await manager().inbox()
  await manager().incidents.resolve(incident.id, {
    commandId: 'manual',
    principalId: 'ops',
    reason: 'user verified',
    expectedVersion: incident.version,
  })
  await tick(28, 1000)
  await tick(29, 1000)
  assert.deepEqual(await manager().inbox(), [])
  await tick(30, 1000)
  assert.deepEqual(await manager().inbox(), [])
  await tick(31, 1000)
  assert.equal((await manager().inbox()).length, 1)
})

test('one slow interval cannot freeze an obsolete baseline across a week of lost coverage', async () => {
  const { manager, tick, warm } = fixture()
  await warm(26)
  await tick(27, 1000)
  for (let i = 2044; i <= 2046; i++) await tick(i, 1000)
  assert.deepEqual(await manager().inbox(), [])
})

test('a repeated stored clean bucket cannot supply the entire reference', async () => {
  const { store, tick, warm, manager } = fixture()
  await warm(1)
  const read = store.read.bind(store)
  store.read = async (key) => {
    const row = await read(key)
    if (row?.state.latency)
      row.state.latency.clean = Array(24).fill(row.state.latency.clean[0])
    return row
  }
  for (let i = 2; i <= 4; i++) await tick(i, 1000)
  assert.deepEqual(await manager().inbox(), [])
})

test('inconsistent proof for a completed bucket prevents a future three-window breach', async () => {
  const { tick, warm, manager } = fixture()
  await warm()
  await tick(25, 1000)
  await tick(25, 400, 100, 0, 'a', 'roster', 'one', 10000)
  await tick(26, 1000)
  await tick(27, 1000)
  assert.deepEqual(await manager().inbox(), [])
  await tick(28, 1000)
  assert.equal((await manager().inbox()).length, 1)
})

test('preview has the same pre-breach median and does not change the live snapshot', async () => {
  const { store, tick, warm, manager } = fixture()
  let key = ''
  const read = store.read.bind(store)
  store.read = async (k) => {
    key = k
    return read(k)
  }
  await warm()
  for (let i = 25; i <= 27; i++) await tick(i, 1000)
  const row = await read(key)
  assert.ok(row?.state.latency)
  const api = await import('../../src/incidents/index.js')
  const preview = api.previewIncidentLatency(row.state.latency, 27 * width)
  assert.equal(preview.latency?.recent.length, 2)
  assert.equal(preview.latency?.clean.length, 24)
  assert.deepEqual(preview.incidents, [])
  assert.deepEqual(preview.issues, [])
  assert.equal(row.state.latency.baselineMs, 500)
  assert.deepEqual(await read(key), row)
  assert.equal((await manager().inbox()).length, 1)
})

test('covered recovery must match the recorded duration of each success', async () => {
  const { manager, tick, warm, setClock } = fixture()
  await warm()
  for (let i = 25; i <= 27; i++) await tick(i, 1000)
  const monitor = manager()
  assert.equal((await monitor.inbox()).length, 1)
  const end = 28 * width
  setClock(end)
  const facts = Array.from({ length: 100 }, (_, i) => ({
    eventId: String(end + i),
    operationId: String(end + i),
    at: end - 2000 + i,
    outcome: 'success' as const,
    durationMs: 1250,
  }))
  await monitor.reportBatch(facts)
  await tick(28, 100)
  assert.equal((await monitor.incidents.list()).items[0].recovery, 'unknown')
  assert.equal((await monitor.inbox()).length, 1)
  await tick(28, 1250)
  assert.equal((await monitor.inbox()).length, 1)
  await tick(29, 100)
  assert.equal((await monitor.incidents.list()).items[0].recovery, 'verified')
})
