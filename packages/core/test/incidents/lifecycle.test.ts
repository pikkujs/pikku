import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BadRequestError, ConflictError } from '../../src/errors/index.js'
import { getErrorResponse } from '../../src/errors/error-handler.js'
import {
  IncidentManager,
  MemoryIncidentStore,
  IncidentSinks,
  defineIncidentPolicy,
} from '../../src/incidents/index.js'
const scope = { organizationId: 'org', projectId: 'shop', stageId: 'prod' }
const policies = {
  rapidFailures: defineIncidentPolicy({
    name: 'Rapid failures',
    description: 'Escalate repeated failures.',
    rules: [
      {
        id: 'burst',
        when: { errors: 10, within: '30s' },
        action: 'incident',
        severity: 'high',
      },
    ],
    recovery: {
      within: '1m',
      consecutive: 2,
      minRequests: 2,
      errorRateBelow: 0.01,
    },
  }),
}
const settings = {
  scope,
  subject: 'checkout',
  policies,
  policyVersion: 'v1',
  now: () => 20000,
}
const burst = Array.from({ length: 10 }, (_, i) => ({
  eventId: 'e' + i,
  operationId: 'op' + i,
  at: i * 1000,
  outcome: 'fault' as const,
  cause: 'Invoice ' + i + ' failed',
}))
test('competing responders receive a conflict and invalid requests never consume a command', async () => {
  const store = new MemoryIncidentStore()
  const boot = () => new IncidentManager(store, settings)
  await boot().issues.report(burst[0])
  const issue = (await boot().issues.list()).items[0]
  const cmd = {
    principalId: 'primary',
    commandId: 'one',
    reason: 'investigating',
    expectedVersion: issue.version,
  }
  await assert.rejects(boot().issues.list({ cursor: 'bad' }), BadRequestError)
  await assert.rejects(boot().issues.ignore(issue.id, cmd, 1), BadRequestError)
  const incident = await boot().incidents.declare(issue.id, cmd, 'high')
  await assert.rejects(boot().issues.resolve(issue.id, cmd), ConflictError)
  const ack = (principalId: string) =>
    boot().incidents.acknowledge(incident.id, {
      ...cmd,
      commandId: principalId,
      principalId,
      expectedVersion: incident.version,
    })
  const results = await Promise.allSettled([ack('primary'), ack('backup')])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  const refused = results.find((r) => r.status === 'rejected')
  assert.ok(
    refused?.status === 'rejected' && refused.reason instanceof ConflictError
  )
  assert.equal(getErrorResponse(refused.reason)?.status, 409)
  const current = (await boot().incidents.list()).items[0]
  const again = { ...cmd, commandId: 'next', expectedVersion: current.version }
  await assert.rejects(
    boot().incidents.acknowledge(current.id, again),
    ConflictError
  )
  await assert.rejects(
    boot().incidents.escalate(current.id, again, 'high'),
    ConflictError
  )
  assert.equal(
    (await boot().incidents.escalate(current.id, again, 'critical')).severity,
    'critical'
  )
})
test('concurrent reports, delivery replay, isolation and verified recovery', async () => {
  const store = new MemoryIncidentStore()
  const sinks = new IncidentSinks()
  let calls = 0
  const ids: string[] = []
  sinks.add(
    {
      id: 'oncall',
      idempotent: true,
      write: async (_, id) => {
        ids.push(id)
        if (++calls === 1) throw new Error('offline')
      },
    },
    { 'runtime.degraded': ['incident.declared'] }
  )
  let now = 20000
  const service = new IncidentManager(store, {
    ...settings,
    now: () => now,
    sinks,
  })
  await Promise.all(
    burst.flatMap((s) => [
      service.issues.report(s),
      service.issues.report({ ...s, eventId: 'copy' + s.eventId }),
    ])
  )
  const issues = await service.issues.list()
  assert.equal(issues.items.length, 1)
  assert.equal(issues.items[0].occurrences, 10)
  const incident = (await service.incidents.list()).items[0]
  assert.equal(incident.severity, 'high')
  assert.equal((await service.inbox()).length, 1)
  assert.equal(
    (
      await new IncidentManager(store, {
        ...settings,
        scope: { ...scope, tenantId: 'other' },
      }).incidents.list()
    ).items.length,
    0
  )
  await service.flush()
  assert.equal(calls, 1)
  now += 10000
  await new IncidentManager(store, {
    ...settings,
    sinks,
    now: () => now,
  }).flush()
  assert.equal(calls, 2)
  assert.equal(ids[0], ids[1])
  const cmd = {
    principalId: 'operator',
    commandId: 'one',
    reason: 'checking',
    expectedVersion: incident.version,
  }
  const ack = await service.incidents.acknowledge(incident.id, cmd)
  assert.deepEqual(await service.incidents.acknowledge(incident.id, cmd), ack)
  await assert.rejects(service.incidents.resolve(incident.id, cmd))
  await assert.rejects(
    service.incidents.resolve(incident.id, { ...cmd, commandId: 'two' })
  )
  now = 180000
  await service.advance(now, false)
  assert.equal(
    (await service.incidents.get(incident.id))?.state,
    'acknowledged'
  )
  for (const at of [61000, 62000, 121000, 122000])
    await service.issues.report({
      eventId: String(at),
      operationId: String(at),
      at,
      outcome: 'success',
    })
  await service.advance(now, true)
  assert.equal((await service.incidents.get(incident.id))?.recovery, 'verified')
  await service.issues.report(burst[0])
  assert.equal((await service.incidents.list()).items.length, 1)
})

test('out-of-order multi-cause burst, escalation, stale delivery suppression and manual resolution', async () => {
  const store = new MemoryIncidentStore()
  const sinks = new IncidentSinks()
  let sent = 0
  sinks.add(
    {
      id: 'respond',
      write: async () => {
        sent++
      },
    },
    { 'runtime.degraded': ['incident.declared'] }
  )
  const service = new IncidentManager(store, { ...settings, sinks })
  await service.reportBatch(
    [...burst].reverse().map((s, i) => ({
      ...s,
      cause: i % 2 ? 'Payment error' : 'Inventory error',
    }))
  )
  const [current] = await service.inbox()
  assert.equal(current.issueIds.length, 2)
  const cmd = {
    principalId: 'owner',
    commandId: 'resolve',
    expectedVersion: current.version,
    reason: 'operator confirmed',
  }
  const escalated = await service.incidents.escalate(
    current.id,
    { ...cmd, commandId: 'escalate' },
    'critical'
  )
  assert.equal(escalated.severity, 'critical')
  const resolved = await service.incidents.resolve(current.id, {
    ...cmd,
    expectedVersion: escalated.version,
  })
  assert.equal(resolved.recovery, 'unknown')
  await service.flush()
  assert.equal(sent, 0)
  assert.equal((await service.inbox()).length, 0)
  await assert.rejects(
    service.issues.report({ ...burst[0], outcome: 'success' })
  )
})
test('latency alone opens an incident only with sufficient coverage', async () => {
  const p = defineIncidentPolicy({
    name: 'Latency',
    description: 'Page if slow',
    rules: [
      {
        id: 'p95',
        when: { p95: '1s', within: '1m', minRequests: 4 },
        action: 'incident',
        severity: 'warning',
      },
    ],
  })
  const service = new IncidentManager(new MemoryIncidentStore(), {
    ...settings,
    policies: { p },
  })
  await service.reportBatch(
    burst.map((s) => ({ ...s, outcome: 'success', durationMs: 1100 }))
  )
  assert.equal((await service.inbox()).length, 0)
  await service.advance(20000, true)
  assert.equal((await service.inbox()).length, 1)
  assert.equal((await service.issues.list()).items[0].type, 'runtime.latency')
})
test('ambiguous writes require manual reconciliation and retain the provider reference', async () => {
  const store = new MemoryIncidentStore()
  const sinks = new IncidentSinks()
  let attempts = 0
  sinks.add(
    {
      id: 'ticket',
      idempotent: false,
      async write() {
        if (++attempts === 1) throw new Error('unknown receipt')
        return { reference: 'ref-123' }
      },
    },
    { 'runtime.degraded': ['incident.declared'] }
  )
  const service = new IncidentManager(store, { ...settings, sinks })
  await service.reportBatch(burst)
  await service.flush()
  const [failed] = await service.deliveries()
  assert.equal(failed.status, 'failed')
  await assert.rejects(service.retry(failed.id))
  await service.retry(failed.id, {
    principalId: 'ops',
    reason: 'provider confirmed no ticket was created',
  })
  await service.flush()
  const history = await service.deliveryHistory()
  assert.deepEqual(
    history.map((entry) => entry.status),
    ['ambiguous', 'replayed', 'delivered']
  )
  assert.equal(history.at(-1)?.reference, 'ref-123')
  assert.equal(history.at(-1)?.deliveryId, failed.id)
})
test('unverified or stale watermarks never overwrite a later breach', async () => {
  let now = 10000
  const service = new IncidentManager(new MemoryIncidentStore(), {
    ...settings,
    now: () => now,
  })
  await service.reportBatch(burst)
  now = 200000
  const facts = [61000, 62000, 121000, 122000].map((at) => ({
    eventId: 's' + at,
    operationId: 's' + at,
    at,
    outcome: 'success' as const,
  }))
  await service.reportBatch([
    ...facts,
    { eventId: 'recent', operationId: 'recent', at: 190000, outcome: 'fault' },
  ])
  await service.advance(180000, true)
  assert.equal((await service.inbox()).length, 1)
  await service.advance(200000, false)
  await service.advance(180000, true)
  assert.equal((await service.inbox()).length, 1)
})

test('a sink without an explicit deduplication guarantee cannot be retried after a timeout', async () => {
  const sinks = new IncidentSinks()
  let calls = 0
  sinks.add(
    {
      id: 'ticket',
      async write() {
        calls++
        throw new Error('timeout')
      },
    },
    { 'runtime.degraded': ['incident.declared'] }
  )
  let now = 20000
  const service = new IncidentManager(new MemoryIncidentStore(), {
    ...settings,
    sinks,
    now: () => now,
  })
  await service.reportBatch(burst)
  await service.flush()
  now += 61000
  await service.flush()
  assert.equal(calls, 1)
  const [job] = await service.deliveries()
  assert.equal(job.ambiguous, true)
  await assert.rejects(service.retry(job.id), /provider outcome/)
})

test('changing the sink after a lost receipt cannot retroactively make the original send safe to repeat', async () => {
  const store = new MemoryIncidentStore()
  const save = store.compareAndSet.bind(store)
  let loseReceipt = true
  let now = 20000
  let calls = 0
  store.compareAndSet = async (...args) => {
    if (loseReceipt && calls) throw new Error('lost receipt')
    return save(...args)
  }
  const restart = (idempotent: boolean) => {
    const sinks = new IncidentSinks()
    sinks.add(
      {
        id: 'ticket',
        idempotent,
        async write() {
          calls++
        },
      },
      { 'runtime.degraded': ['incident.declared'] }
    )
    return new IncidentManager(store, { ...settings, sinks, now: () => now })
  }
  const first = restart(false)
  await first.reportBatch(burst)
  await assert.rejects(first.flush(), /lost receipt/)
  loseReceipt = false
  now += 61000
  const replacement = restart(true)
  await replacement.flush()
  assert.equal(calls, 1)
  assert.equal(
    (await replacement.deliveryHistory()).at(-1)?.status,
    'ambiguous'
  )
})

test('one timestamp in a complete batch has one denominator regardless of ordering', async () => {
  const data = burst.map((s, i) => ({
    ...s,
    at: 19000,
    outcome: i < 2 ? ('fault' as const) : ('success' as const),
  }))
  for (const facts of [data, [...data].reverse()]) {
    const service = new IncidentManager(new MemoryIncidentStore(), {
      ...settings,
      complete: true,
      policies: {
        rate: {
          name: 'High rate',
          description: 'Page above half',
          rules: [
            {
              id: 'rate',
              action: 'incident',
              severity: 'high',
              when: { errorRate: 0.5, minRequests: 2, within: '30s' },
            },
          ],
        },
      },
    })
    await service.reportBatch(facts)
    assert.equal((await service.issues.list()).items[0].occurrences, 2)
    assert.equal((await service.incidents.list()).items.length, 0)
  }
})

test('new count thresholds require fresh matching traffic and retain the original episode on restart', async () => {
  const store = new MemoryIncidentStore()
  const original = new IncidentManager(store, settings)
  await original.reportBatch(burst.slice(0, 3))
  const update = {
    policy: 'rapidFailures',
    rule: 'burst',
    metric: 'errors' as const,
    threshold: 3,
    effectiveAt: 5000,
    version: 'v2',
  }
  const manager = () =>
    new IncidentManager(store, { ...settings, thresholdRevisions: [update] })
  await manager().reportBatch([burst[3], { ...burst[7], outcome: 'success' }])
  assert.equal((await manager().inbox()).length, 0)
  await manager().reportBatch([burst[5]])
  const [incident] = await manager().inbox()
  assert.equal(incident.decision.matches[0].thresholdVersion, 'v2')
  assert.equal(incident.decision.matches[0].faults, 5)
  const later = new IncidentManager(store, {
    ...settings,
    thresholdRevisions: [
      update,
      { ...update, version: 'v3', effectiveAt: 8000, threshold: 2 },
    ],
  })
  const result = await later.reportBatch([burst[8]])
  assert.equal(result.matches[0].thresholdVersion, 'v3')
  assert.deepEqual(await later.inbox(), [incident])
  assert.equal(
    (await later.history()).filter((e) => e.event === 'incident.declared')
      .length,
    1
  )
  for (const bad of [
    { version: 'v2', effectiveAt: 6000 },
    { version: 'v3', effectiveAt: 4000 },
    { version: 'v3', effectiveAt: 6000, threshold: 0 },
    { version: 'v3', effectiveAt: 6000, policy: 'constructor' },
  ]) {
    assert.throws(
      () =>
        new IncidentManager(store, {
          ...settings,
          thresholdRevisions: [update, { ...update, ...bad }],
        })
    )
  }
})

test('definite rejections survive restart, honor cooldowns and stop after five attempts', async () => {
  const store = new MemoryIncidentStore()
  const sinks = new IncidentSinks()
  let now = 20000
  const sent: string[] = []
  sinks.add(
    {
      id: 'limited',
      idempotent: false,
      async write(_, id) {
        sent.push(id)
        return {
          status: 'rejected' as const,
          retryable: true,
          retryAfterMs: 120000,
        }
      },
    },
    { 'runtime.degraded': ['incident.declared'] }
  )
  const start = () =>
    new IncidentManager(store, { ...settings, now: () => now, sinks })
  await start().reportBatch(burst)
  for (let i = 1; i <= 5; i++) {
    await start().flush()
    const [delivery] = await start().deliveries()
    assert.equal(delivery.status, i === 5 ? 'failed' : 'pending')
    assert.equal(delivery.attempts, i)
    assert.equal(delivery.ambiguous, undefined)
    if (i < 5) {
      assert(delivery.nextAt >= now + 120000)
      now = delivery.nextAt - 1
      await start().flush()
      assert.equal(sent.length, i)
      now++
    }
  }
  const [last] = await start().deliveries()
  assert.equal(last.retryNotBefore, now + 120000)
  await start().retry(last.id)
  await start().flush()
  assert.equal(sent.length, 5)
  now += 119999
  await start().flush()
  assert.equal(sent.length, 5)
  assert.equal(new Set(sent).size, 1)
  assert.deepEqual(
    (await start().deliveryHistory()).map((r) => r.status),
    ['retry', 'retry', 'retry', 'retry', 'failed', 'replayed']
  )
})

test('permanent rejections stop immediately and untrusted receipt shapes cannot permit retries', async () => {
  const sinks = new IncidentSinks()
  const map = { 'runtime.degraded': ['incident.declared'] as const }
  sinks.add(
    {
      id: 'bad-request',
      async write() {
        return { status: 'rejected' as const, retryable: false }
      },
    },
    map
  )
  sinks.add(
    {
      id: 'invalid',
      async write() {
        return {
          status: 'rejected' as const,
          retryable: true,
          retryAfterMs: -1,
        }
      },
    },
    map
  )
  const manager = new IncidentManager(new MemoryIncidentStore(), {
    ...settings,
    sinks,
  })
  await manager.reportBatch(burst)
  await manager.flush()
  const deliveries = await manager.deliveries()
  assert.equal(deliveries.length, 2)
  const rejected = deliveries.find((i) => i.destination === 'bad-request')!
  const uncertain = deliveries.find((i) => i.destination === 'invalid')!
  assert.equal(rejected.status, 'failed')
  assert.equal(rejected.ambiguous, undefined)
  assert.equal(uncertain.ambiguous, true)
  await assert.rejects(manager.retry(uncertain.id), /provider outcome/)
  await manager.retry(rejected.id)
  assert.deepEqual(await manager.due(), [rejected.id])
})

test('acknowledging a leased page suppresses it across restart but keeps case creation ordered', async () => {
  const store = new MemoryIncidentStore()
  const sinks = new IncidentSinks()
  const sent: string[] = []
  for (const id of ['pager', 'case']) {
    sinks.add(
      {
        id,
        paging: id === 'pager',
        async write(event) {
          sent.push(id + ':' + event.event)
        },
      },
      { 'runtime.degraded': ['incident.declared', 'incident.acknowledged'] }
    )
  }
  const boot = () => new IncidentManager(store, { ...settings, sinks })
  await boot().reportBatch(burst)
  const [incident] = await boot().inbox()
  const [page] = await boot().due()
  const lease = await boot().claim(page)
  await boot().incidents.acknowledge(incident.id, {
    principalId: 'oncall',
    commandId: 'ack',
    expectedVersion: incident.version,
    reason: 'investigating',
  })
  await boot().dispatch(page, lease)
  assert.deepEqual(sent, [])
  assert.equal((await boot().deliveryHistory())[0].status, 'obsolete')
  await boot().flush()
  await boot().flush()
  assert.deepEqual(sent, [
    'case:incident.declared',
    'pager:incident.acknowledged',
    'case:incident.acknowledged',
  ])
})

test('reviewed replay cannot page or acknowledge a superseded severity', async () => {
  const store = new MemoryIncidentStore()
  const sinks = new IncidentSinks()
  const sent: string[] = []
  sinks.add(
    {
      id: 'pager',
      paging: true,
      async write(event) {
        sent.push(event.event + ':' + event.severity)
        if (sent.length === 1) throw new Error('lost receipt')
      },
    },
    {
      'runtime.degraded': [
        'incident.declared',
        'incident.acknowledged',
        'incident.escalated',
      ],
    }
  )
  const boot = () => new IncidentManager(store, { ...settings, sinks })
  await boot().reportBatch(burst)
  await boot().flush()
  const [failed] = await boot().deliveries()
  const [incident] = await boot().inbox()
  const review = { principalId: 'oncall', reason: 'checked with provider' }
  const ack = await boot().incidents.acknowledge(incident.id, {
    ...review,
    commandId: 'ack',
    expectedVersion: incident.version,
  })
  const higher = await boot().incidents.escalate(
    incident.id,
    {
      ...review,
      commandId: 'raise',
      expectedVersion: ack.version,
    },
    'critical'
  )
  await boot().incidents.requestFix(higher.id, {
    ...review,
    commandId: 'fix',
    expectedVersion: higher.version,
  })
  await boot().retry(failed.id, review)
  for (let i = 0; i < 3; i++) await boot().flush()
  assert.deepEqual(sent, [
    'incident.declared:high',
    'incident.escalated:critical',
  ])
  assert.deepEqual(
    (await boot().deliveryHistory()).map((r) => r.status),
    ['ambiguous', 'replayed', 'obsolete', 'obsolete', 'delivered']
  )
})

test('lifecycle events preserve opaque scope and causation across delivery, commands and restart', async () => {
  const store = new MemoryIncidentStore()
  const sinks = new IncidentSinks()
  sinks.add(
    { id: 'events', write: async () => {} },
    { 'runtime.degraded': ['incident.declared'] }
  )
  const boot = (tenantId = 'private-tenant') =>
    new IncidentManager(store, {
      ...settings,
      sinks,
      scope: { ...scope, tenantId },
    })
  await Promise.all([boot().reportBatch(burst), boot().reportBatch(burst)])
  const [issue, event] = await boot().history()
  assert.equal(event.schemaVersion, 1)
  assert.equal(event.aggregateId, event.incidentId)
  assert.equal(issue.aggregateId, issue.issueId)
  assert.equal(issue.episode, null)
  assert.equal(event.episode, 1)
  assert.equal(event.policyVersion, 'v1')
  assert.match(event.scopeRef, /^[a-f0-9-]{36}$/)
  assert.equal(event.scopeRef, issue.scopeRef)
  assert.match(event.causationId, /^[a-f0-9-]{36}$/)
  assert.equal(event.causationId, issue.causationId)
  assert.deepEqual((await boot().deliveries())[0].event, event)
  const command = {
    commandId: 'private-command',
    expectedVersion: event.version,
    principalId: 'human',
    reason: 'saw it',
  }
  await boot().incidents.acknowledge(event.aggregateId, command)
  await boot().incidents.acknowledge(event.aggregateId, command)
  const history = await boot().history()
  assert.equal(history.length, 3)
  assert.equal(history[2].scopeRef, event.scopeRef)
  assert.notEqual(history[2].causationId, event.causationId)
  assert.doesNotMatch(JSON.stringify(history), /private-(command|tenant)/)
  await boot('other').reportBatch(burst)
  assert.notEqual((await boot('other').history())[1].scopeRef, event.scopeRef)
})

test('outcomes may have application input but only the domain overload takes two arguments', async () => {
  const manager = new IncidentManager(new MemoryIncidentStore(), settings)
  const fact = { ...burst[0], input: 'private request body' }
  assert.equal((await manager.issues.report(fact)).action, 'monitor')
  assert.equal((await manager.issues.list()).items.length, 1)
  await assert.rejects(
    manager.issues.report(burst[1] as never, {
      eventId: 'extra',
      occurredAt: 1,
      data: {},
    }),
    /Expected a domain finding/
  )
  assert.equal((await manager.issues.list()).items[0].occurrences, 1)
})

test('crossed operation and transport IDs reject atomically in either order and after restart', async () => {
  for (const pair of [burst.slice(0, 2), burst.slice(0, 2).reverse()]) {
    const store = new MemoryIncidentStore()
    const boot = () => new IncidentManager(store, settings)
    for (const fact of pair) await boot().issues.report(fact)
    await assert.rejects(
      boot().issues.report({ ...burst[0], eventId: burst[1].eventId }),
      /Conflicting terminal outcome/
    )
    const alias = { ...burst[0], eventId: 'redelivered' }
    await boot().issues.report(alias)
    await boot().issues.report(alias)
    await assert.rejects(
      boot().reportBatch([burst[2], { ...burst[3], eventId: alias.eventId }]),
      /Conflicting terminal outcome/
    )
    assert.equal((await boot().issues.list()).items[0].occurrences, 2)
  }
})

test('invalid durations cannot enter a durable batch or affect the denominator', async () => {
  const manager = new IncidentManager(new MemoryIncidentStore(), settings)
  for (const durationMs of [NaN, Infinity, -1]) {
    await assert.rejects(
      manager.reportBatch([
        burst[0],
        { ...burst[1], outcome: 'success', durationMs },
      ]),
      /Invalid terminal outcome/
    )
  }
  assert.deepEqual(await manager.issues.list(), { items: [] })
})

test('issue pages use last activity, stable ties and an exclusive boundary after restart', async () => {
  const store = new MemoryIncidentStore()
  const boot = (stageId = 'prod') =>
    new IncidentManager(store, {
      ...settings,
      policies: {},
      scope: { ...scope, stageId },
    })
  const causes = ['payment', 'inventory', 'delivery', 'inventory']
  await boot().reportBatch(causes.map((cause, i) => ({ ...burst[i], cause })))
  const page = await boot().issues.list({ limit: 2 })
  assert.deepEqual(
    page.items.map((row) => row.cause),
    ['inventory', 'delivery']
  )
  const cursor = page.nextCursor
  assert.ok(cursor && !cursor.includes(page.items[1].id))
  await boot().issues.report({ ...burst[4], cause: 'delivery' })
  const rest = await boot().issues.list({ cursor })
  assert.deepEqual(
    rest.items.map((row) => row.cause),
    ['payment']
  )
  assert.equal(rest.nextCursor, undefined)
  await boot().issues.resolve(rest.items[0].id, {
    principalId: 'owner',
    reason: 'checked',
    commandId: 'resolve',
    expectedVersion: 1,
  })
  assert.equal((await boot().issues.list()).items[0].cause, 'payment')
  await boot('test').reportBatch(
    causes.map((cause, i) => ({ ...burst[i], cause }))
  )
  await assert.rejects(
    boot('test').issues.list({ cursor }),
    /Invalid incident page/
  )
  await assert.rejects(
    boot().incidents.list({ cursor }),
    /Invalid incident page/
  )
  for (const invalid of [
    '',
    page.items[1].id,
    cursor + '!',
    'x'.repeat(1000),
  ]) {
    await assert.rejects(
      boot().issues.list({ cursor: invalid }),
      /Invalid incident page/
    )
  }
  for (const limit of [0, 1.5, 101])
    await assert.rejects(boot().issues.list({ limit }), /Invalid incident page/)
})

test('equal activity uses ascending IDs and default pages contain 25 summaries', async () => {
  const service = new IncidentManager(new MemoryIncidentStore(), {
    ...settings,
    policies: {},
  })
  await service.reportBatch(
    Array.from('abcdefghijklmnopqrstuvwxyz', (cause) => ({
      cause,
      eventId: cause,
      operationId: cause,
      outcome: 'fault',
      at: 10,
    }))
  )
  const first = await service.issues.list()
  assert.equal(first.items.length, 25)
  assert.ok(first.nextCursor)
  const second = await service.issues.list({ cursor: first.nextCursor })
  const ids = [...first.items, ...second.items].map((row) => row.id)
  assert.equal(new Set(ids).size, 26)
  assert.deepEqual(ids, [...ids].sort())
  assert.equal(
    (await service.issues.list({ limit: 100 })).nextCursor,
    undefined
  )
})

test('incident pages retain the episode boundary across new declarations', async () => {
  let now = 20000
  const service = new IncidentManager(new MemoryIncidentStore(), {
    ...settings,
    now: () => now,
  })
  const episode = async (label: string) => {
    await service.reportBatch(
      burst.map((fact) => ({
        ...fact,
        operationId: label + fact.operationId,
        eventId: label + fact.eventId,
        at: now,
      }))
    )
    const [opened] = await service.inbox()
    ++now
    await service.incidents.resolve(opened.id, {
      principalId: 'owner',
      reason: 'confirmed',
      commandId: label,
      expectedVersion: opened.version,
    })
    ++now
  }
  await episode('first')
  await episode('second')
  const page = await service.incidents.list({ limit: 1 })
  assert.equal(page.items[0].episode, 2)
  assert.ok(page.nextCursor && page.nextCursor !== page.items[0].id)
  await episode('third')
  const rest = await service.incidents.list({ cursor: page.nextCursor })
  assert.deepEqual(
    rest.items.map((row) => row.episode),
    [1]
  )
})

test('closing an incident, unmuting or reopening an issue cannot revive an earlier investigation', async () => {
  for (const action of ['declare', 'ignore', 'resolve'] as const) {
    const store = new MemoryIncidentStore()
    const sinks = new IncidentSinks()
    const sent: string[] = []
    sinks.add(
      {
        id: 'review',
        write: async (e) => {
          sent.push(e.id)
        },
      },
      { 'runtime.fault': ['investigation.requested'] }
    )
    let now = 20000
    const boot = () =>
      new IncidentManager(store, { ...settings, sinks, now: () => now })
    await boot().issues.report(burst[0])
    const [issue] = (await boot().issues.list()).items
    const cmd = (commandId: string, expectedVersion: number) => ({
      commandId,
      expectedVersion,
      principalId: 'ops',
      reason: 'review',
    })
    const requested = await boot().issues.requestInvestigation(
      issue.id,
      cmd('request', issue.version)
    )
    const [job] = await boot().deliveries()
    assert.ok(job)
    if (action === 'declare') {
      const incident = await boot().incidents.declare(
        issue.id,
        cmd('declare', requested.version),
        'high'
      )
      await boot().incidents.resolve(
        incident.id,
        cmd('close', incident.version)
      )
    } else {
      if (action === 'ignore')
        await boot().issues.ignore(
          issue.id,
          cmd('ignore', requested.version),
          now + 10
        )
      else
        await boot().issues.resolve(issue.id, cmd('resolve', requested.version))
      now += 100
      await boot().issues.report({ ...burst[1], at: now })
    }
    const current = await boot().issues.get(issue.id)
    assert.equal(current?.state, 'open')
    await boot().flush()
    assert.deepEqual(sent, [], action)
    assert.equal((await boot().deliveryHistory())[0].status, 'obsolete')
    await boot().issues.requestInvestigation(
      issue.id,
      cmd('fresh', current!.version)
    )
    await boot().flush()
    assert.equal(sent.length, 1)
    assert.notEqual(sent[0], job.event.id)
  }
})

test('automatic investigation requires a current match and a manual request can follow an expired window', async () => {
  const store = new MemoryIncidentStore()
  let now = 20000
  const sinks = new IncidentSinks()
  const sent: string[] = []
  sinks.add(
    {
      id: 'review',
      write: async (e) => {
        sent.push(e.principalId)
      },
    },
    { 'runtime.fault': ['investigation.requested'] }
  )
  const manager = () =>
    new IncidentManager(store, {
      ...settings,
      now: () => now,
      sinks,
      policies: {
        review: defineIncidentPolicy({
          name: 'Review',
          description: 'review recurring failures',
          rules: [
            {
              id: 'review',
              action: 'investigate',
              when: { errors: 2, within: '30s' },
            },
          ],
        }),
      },
    })
  await manager().reportBatch(burst.slice(0, 2))
  assert.equal((await manager().deliveries()).length, 1)
  now += 40000
  await manager().issues.report({ ...burst[2], at: now })
  await manager().flush()
  assert.deepEqual(sent, [])
  const [issue] = (await manager().issues.list()).items
  await manager().issues.requestInvestigation(issue.id, {
    commandId: 'manual',
    principalId: 'ops',
    reason: 'review',
    expectedVersion: issue.version,
  })
  now += 40000
  await manager().issues.report({ ...burst[3], at: now })
  await manager().flush()
  assert.deepEqual(sent, ['ops'])
})

test('invalid stage defaults cannot bypass healthy traffic requirements', () => {
  for (const invalid of [
    { consecutive: 0 },
    { minRequests: 0 },
    { errorRateBelow: 1e-14 },
    { within: '25h' as const },
  ]) {
    assert.throws(
      () =>
        new IncidentManager(new MemoryIncidentStore(), {
          ...settings,
          defaultRecovery: { ...policies.rapidFailures.recovery, ...invalid },
        })
    )
  }
})

test('an invalid stored recovery check stays unknown after a restart and allows manual resolution', async () => {
  const store = new MemoryIncidentStore()
  const save = store.compareAndSet.bind(store)
  store.compareAndSet = async (key, revision, state) => {
    if (state.recovery.rapidFailures)
      state.recovery.rapidFailures.consecutive = 0
    return save(key, revision, state)
  }
  await new IncidentManager(store, settings).reportBatch(burst)
  store.compareAndSet = save
  const restarted = new IncidentManager(store, {
    ...settings,
    now: () => 180000,
  })
  await restarted.advance(180000, true)
  const [incident] = (await restarted.incidents.list()).items
  assert.equal(incident.state, 'open')
  assert.equal(incident.recovery, 'unknown')
  const resolved = await restarted.incidents.resolve(incident.id, {
    commandId: 'close',
    principalId: 'owner',
    reason: 'Confirmed in person',
    expectedVersion: incident.version,
  })
  assert.equal(resolved.recovery, 'unknown')
  assert.equal(resolved.state, 'resolved')
})
