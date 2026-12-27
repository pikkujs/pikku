import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ConflictError } from '@pikku/core/errors'
import { defineIncidentPolicy, evaluateIncidents } from '@pikku/core/incidents'

const rapidFailures = defineIncidentPolicy({
  name: 'Rapid failures',
  description: 'Detect repeated failures.',
  rules: [
    {
      id: 'investigate',
      when: { errors: 5, within: '10m' },
      action: 'investigate',
    },
    {
      id: 'burst',
      when: { errors: 10, within: '30s' },
      action: 'incident',
      severity: 'high',
    },
  ],
})
test('checkout reaches emergency without an investigator or an open dashboard', () => {
  const samples = Array.from({ length: 10 }, (_, i) => ({
    at: 1000 * i,
    outcome: 'fault' as const,
  }))
  const decide = (count: number) =>
    evaluateIncidents({ rapidFailures }, samples.slice(0, count), 9000, true)
  assert.equal(decide(1).action, 'monitor')
  assert.equal(decide(5).action, 'investigate')
  assert.equal(decide(10).action, 'incident')
  assert.equal(decide(10).severity, 'high')
})

import { readFile } from 'node:fs/promises'
import { rapidFailures as exportedPolicy } from './policies.js'
test('inspection follows an alias and records the defining export and literal policy', async () => {
  const functions = JSON.parse(
    await readFile(
      new URL(
        '../.pikku/function/pikku-functions-meta-verbose.gen.json',
        import.meta.url
      ),
      'utf8'
    )
  )
  assert.deepEqual(functions.checkout.incidentPolicy, {
    rapidFailures: exportedPolicy,
  })
})

import type { ScopeId } from '../.pikku/scopes/pikku-scopes.gen.js'
import type { SystemRoleName } from '../.pikku/scopes/pikku-roles.gen.js'

test('scaffold separates direct RPC commands from confirmed MCP tools', async () => {
  const functions = JSON.parse(
    await readFile(
      new URL(
        '../.pikku/function/pikku-functions-meta-verbose.gen.json',
        import.meta.url
      ),
      'utf8'
    )
  )
  const roles = JSON.parse(
    await readFile(
      new URL('../.pikku/scopes/pikku-roles-meta.gen.json', import.meta.url),
      'utf8'
    )
  )
  const scope: ScopeId = 'pikku:incidents:read'
  const role: SystemRoleName = 'pikkuIncidentViewer'
  assert.deepEqual(functions.getIncident.scopes, [scope])
  assert.equal(functions.getIncident.permissions[0].name, 'canGetIncident')
  assert.deepEqual(roles[role].scopes, ['pikku:issues:read', scope])
  assert.equal(functions.getIncident.mcp, true)
  assert.equal(functions.resolveIncident.mcp, undefined)
  const manifest = JSON.parse(
    await readFile(
      new URL('../.pikku/mcp/mcp.gen.json', import.meta.url),
      'utf8'
    )
  )
  const enabled: ScopeId = 'pikku:incidentTools:acknowledgeIncident'
  assert.ok(!roles.pikkuIncidentAdmin.scopes.includes(enabled))
  for (const tool of [
    'requestInvestigation',
    'declareIncident',
    'acknowledgeIncident',
    'escalateIncident',
    'resolveIncident',
    'requestFix',
  ]) {
    const name = 'confirmed' + tool[0]!.toUpperCase() + tool.slice(1)
    assert.equal(functions[tool].mcp, undefined)
    assert.equal(functions[tool].expose, true)
    assert.ok(functions[tool].scopes.includes('pikku:incidents:direct'))
    assert.equal(functions[name].mcp, true)
    assert.equal(functions[name].auth, true)
    assert.equal(functions[name].expose, undefined)
    assert.deepEqual(functions[name].scopes, [
      functions[tool].scopes[0],
      'pikku:incidentTools:' + tool,
    ])
    const def = manifest.tools.find((t: { name: string }) => t.name === name)
    assert.deepEqual(Object.keys(def.parameters.properties).sort(), [
      'confirmationId',
      'id',
      'projectId',
      'stageId',
      'subject',
    ])
    assert.equal(def.parameters.additionalProperties, false)
    assert.deepEqual(Object.keys(def.returns.properties).sort(), [
      'id',
      'version',
    ])
  }
  for (const id of [
    'pikkuIncidentResponse',
    'pikkuClaimIncident',
    'pikkuDispatchIncident',
    'pikkuIncidentRecovery',
    'pikkuIncidentWorkflows',
    'checkoutReview',
    'onCheckoutIncident',
    'reviewCheckoutIncident',
  ]) {
    assert.equal(functions[id].sessionless, true, id)
    assert.equal(functions[id].expose, undefined, id)
    assert.equal(functions[id].mcp, undefined, id)
  }
  assert.deepEqual(functions.resolveIncident.scopes, [
    'pikku:incidents:respond',
    'pikku:incidents:direct',
  ])
})

import {
  IncidentManager,
  MemoryIncidentStore,
  IncidentSinks,
  createIncidentHost,
} from '@pikku/core/incidents'
test('the inspected checkout policy survives a restart and an incomplete recovery window', async () => {
  const functions = JSON.parse(
    await readFile(
      new URL(
        '../.pikku/function/pikku-functions-meta.gen.json',
        import.meta.url
      ),
      'utf8'
    )
  )
  const store = new MemoryIncidentStore()
  const sinks = new IncidentSinks()
  const sent = new Set<string>()
  sinks.add(
    {
      id: 'inbox',
      write: async (_, delivery) => {
        sent.add(delivery)
      },
    },
    { 'runtime.degraded': ['incident.declared'] }
  )
  const scope = { organizationId: 'shop', projectId: 'store', stageId: 'prod' }
  let time = 20_000
  const launch = (version: string) =>
    new IncidentManager(store, {
      scope,
      subject: 'checkout',
      policyVersion: version,
      policies: functions.checkout.incidentPolicy,
      defaultRecovery: {
        within: '1m',
        consecutive: 2,
        minRequests: 2,
        errorRateBelow: 0.01,
      },
      now: () => time,
      sinks,
    })
  const service = launch('one')
  const faults = Array.from({ length: 10 }, (_, i) => ({
    eventId: 'evt' + i,
    operationId: 'request' + i,
    at: i * 1000,
    outcome: 'fault' as const,
  }))
  const checkout = { ...faults[0], input: { order: 'private' } }
  await service.issues.report(checkout)
  await service.issues.report({ ...checkout, eventId: 'retry' })
  await assert.rejects(
    launch('one').issues.report({ ...faults[1], eventId: 'retry' }),
    /Conflicting terminal outcome/
  )
  assert.equal((await service.issues.list()).items.length, 1)
  assert.deepEqual(await service.inbox(), [])
  await Promise.all([
    service.reportBatch(faults.slice(4).reverse()),
    launch('one').reportBatch(faults.slice(0, 6)),
  ])
  const restart = launch('two')
  assert.equal((await restart.issues.list()).items[0].occurrences, 10)
  const [incident] = await restart.inbox()
  assert.equal(incident.policyVersion, 'one')
  const host = createIncidentHost(
    async () => [restart],
    async () => false
  )
  const jobs = await host.due()
  assert.equal(jobs.length, 1)
  const [id] = jobs
  await host.dispatch(id, await host.claim(id))
  assert.equal(sent.size, 1)
  time = 180_000
  await restart.advance(time, false)
  assert.equal((await restart.inbox())[0].recovery, 'unknown')
  await restart.reportBatch(
    [61_000, 62_000, 121_000, 122_000].map((at) => ({
      eventId: String(at),
      operationId: String(at),
      at,
      outcome: 'success',
    }))
  )
  await restart.advance(time, true)
  assert.equal((await restart.incidents.get(incident.id))?.recovery, 'verified')
  assert.deepEqual(await host.due(), [])
})

test('messaging inspection excludes configuration, sends, retries and workers from MCP', async () => {
  const meta = async (path: string) =>
    JSON.parse(
      await readFile(new URL('../.pikku/' + path, import.meta.url), 'utf8')
    )
  const functions = await meta('function/pikku-functions-meta-verbose.gen.json')
  const roles = await meta('scopes/pikku-roles-meta.gen.json')
  const scope: ScopeId = 'messaging:read'
  const role: SystemRoleName = 'pikkuMessagingViewer'
  assert.deepEqual(roles[role].scopes, [scope])
  assert.deepEqual(roles.pikkuMessagingSender.scopes, ['messaging:send'])
  const reviewer: SystemRoleName = 'pikkuMessagingReviewer'
  const reconcile: ScopeId = 'messaging:reconcile'
  assert.deepEqual(roles[reviewer].scopes, [scope, reconcile])
  assert.ok(!roles.pikkuMessagingAdmin.scopes.includes(reconcile))
  assert.deepEqual(functions.reconcileMessageDelivery.scopes, [reconcile])
  for (const id of [
    'listMessages',
    'listMessagingProviders',
    'listMessageDeliveries',
    'getMessageDelivery',
  ]) {
    assert.deepEqual(functions[id].scopes, [scope])
    assert.equal(functions[id].mcp, true)
    assert.ok(functions[id].permissions.length)
  }
  for (const id of [
    'sendMessage',
    'getMessagingConfiguration',
    'configureMessaging',
    'retryMessageDelivery',
    'reconcileMessageDelivery',
  ]) {
    assert.equal(functions[id].mcp, undefined)
    assert.ok(functions[id].permissions.length)
  }
  assert.equal(functions.pikkuMessageDispatch.expose, undefined)
})

test('a human investigation is idempotent and stays superseded after incident closure', async () => {
  const store = new MemoryIncidentStore()
  const scope = { organizationId: 'shop', projectId: 'store', stageId: 'prod' }
  const manager = () =>
    new IncidentManager(store, {
      scope,
      subject: 'checkout',
      policyVersion: 'one',
      policies: { rapidFailures },
      now: () => 1000,
    })
  const host = createIncidentHost(
    async () => [manager()],
    async (_, access, session) =>
      session.userId === 'operator' && access === 'investigations:request'
  )
  await manager().issues.report({
    eventId: 'r',
    operationId: 'one',
    outcome: 'fault',
    at: 1000,
  })
  const [issue] = (await manager().issues.list()).items
  const command = (commandId: string, expectedVersion: number) => ({
    commandId,
    expectedVersion,
    principalId: 'system',
    reason: 'review',
  })
  const binding = await host.bind(
    { ...scope, subject: 'checkout' },
    { userId: 'operator' }
  )
  const request = async (id: string, version: number) =>
    binding.issues.requestInvestigation(issue.id, command(id, version))
  const result = await request('first', issue.version)
  assert.deepEqual(await request('first', issue.version), result)
  assert.deepEqual(await request('another', result.version), result)
  const events = (await manager().history()).filter(
    (e) => e.event === 'investigation.requested'
  )
  assert.equal(events.length, 1)
  assert.equal(events[0].principalId, 'operator')
  const incident = await manager().incidents.declare(
    issue.id,
    command('declare', result.version),
    'high'
  )
  await assert.rejects(request('late', result.version), ConflictError)
  await manager().incidents.resolve(
    incident.id,
    command('close', incident.version)
  )
  const trigger = createIncidentHost(
    async () => [manager()],
    async () => false,
    async () => ({
      since: 0,
      workflow: { name: 'review', graphHash: 'review-v1' },
    })
  )
  const offered: string[] = []
  await trigger.subscribe(
    { event: 'investigation.requested', type: 'runtime.fault' },
    ({ assignmentId }) => offered.push(assignmentId),
    'review'
  )
  await trigger.subscribe(
    { event: 'investigation.requested', type: 'runtime.latency' },
    () => {
      throw new Error('fault routed to a latency subscriber')
    },
    'latency'
  )
  await trigger.pollWorkflows()
  assert.deepEqual(offered, [])
  await request('fresh', result.version)
  await trigger.pollWorkflows()
  assert.equal(offered.length, 1)
})

test('an automatic workflow waits for a current investigation rule', async () => {
  let now = 1000
  const manager = new IncidentManager(new MemoryIncidentStore(), {
    scope: { organizationId: 'shop', projectId: 'store', stageId: 'prod' },
    subject: 'checkout',
    policyVersion: 'one',
    policies: { rapidFailures },
    now: () => now,
  })
  const host = createIncidentHost(
    async () => [manager],
    async () => false,
    async () => ({ since: 0, workflow: { name: 'review', graphHash: 'v1' } })
  )
  const seen: string[] = []
  await host.subscribe(
    { event: 'investigation.requested', type: 'runtime.fault' },
    ({ assignmentId }) => seen.push(assignmentId),
    'review'
  )
  await manager.reportBatch(
    Array.from({ length: 5 }, (_, i) => ({
      eventId: 'event' + i,
      operationId: 'op' + i,
      at: now,
      outcome: 'fault' as const,
    }))
  )
  await host.pollWorkflows()
  assert.equal(seen.length, 1)
  now += 700000
  await manager.issues.report({
    eventId: 'last',
    operationId: 'recent',
    at: now,
    outcome: 'fault',
  })
  await host.pollWorkflows()
  assert.equal(seen.length, 1)
  assert.equal((await manager.deliveryHistory())[0]?.status, 'obsolete')
})

test('the inspected policy inherits a stable recovery requirement through restart', async () => {
  const functions = JSON.parse(
    await readFile(
      new URL(
        '../.pikku/function/pikku-functions-meta-verbose.gen.json',
        import.meta.url
      ),
      'utf8'
    )
  )
  const store = new MemoryIncidentStore()
  const defaultRecovery = {
    within: '1m' as const,
    minRequests: 1,
    consecutive: 1,
    errorRateBelow: 0.01,
  }
  let now = 10000
  const boot = () =>
    new IncidentManager(store, {
      scope: { organizationId: 'shop', projectId: 'store', stageId: 'prod' },
      subject: 'checkout',
      policyVersion: '1',
      policies: functions.checkout.incidentPolicy,
      defaultRecovery,
      now: () => now,
    })
  const manager = boot()
  defaultRecovery.consecutive = 0
  await manager.reportBatch(
    Array.from({ length: 10 }, (_, i) => ({
      eventId: 'error' + i,
      operationId: 'request' + i,
      at: i * 1000,
      outcome: 'fault' as const,
    }))
  )
  defaultRecovery.consecutive = 1
  now = 120000
  const next = boot()
  await next.advance(now, true)
  const [incident] = (await next.incidents.list()).items
  assert.equal(incident!.state, 'open')
  now = 180000
  await next.issues.report({
    eventId: 'ok',
    operationId: 'success',
    at: 130000,
    outcome: 'success',
  })
  await next.advance(now, true)
  assert.equal((await next.incidents.get(incident!.id))?.recovery, 'verified')
})

test('covered checkout latency uses the pre-breach median across process restarts', async () => {
  const store = new MemoryIncidentStore()
  const scope = { project: 'store', stage: 'prod' }
  const width = 300000
  const latency = defineIncidentPolicy({
    name: 'Checkout delay',
    description: 'Sustained slowdown against the last week of covered requests',
    rules: [
      {
        id: 'slow',
        action: 'incident',
        severity: 'high',
        when: {
          within: '5m',
          consecutive: 3,
          minRequests: 100,
          p95: '1s',
          baselineMultiple: 2,
        },
      },
    ],
  })
  const coverage = { latencyCoverage: 'roster-v1' }
  const restart = (now: number) =>
    new IncidentManager(store, {
      ...coverage,
      scope: {
        organizationId: 'shop',
        projectId: scope.project,
        stageId: scope.stage,
      },
      subject: 'checkout',
      policies: { latency },
      policyVersion: 'deployment',
      now: () => now,
    })
  for (let i = 1; i <= 27; i++) {
    const until = i * width
    const manager = restart(until)
    const durationMs = i <= 12 ? 400 : i <= 24 ? 600 : 1000
    const facts = Array.from({ length: 100 }, (_, j) => ({
      operationId: String(until + j),
      eventId: String(until + j),
      outcome: 'success' as const,
      durationMs,
      at: until - 1000 + j,
    }))
    await manager.advanceFromTelemetry({
      scope,
      since: until - width,
      until,
      groups: [{ subject: 'checkout', facts }],
    })
    if (i < 27) assert.deepEqual(await manager.inbox(), [])
  }
  const inbox = await restart(27 * width).inbox()
  assert.equal(inbox.length, 1)
  assert.equal(inbox[0].decision.matches[0].p95Ms, 1000)
  assert.deepEqual(inbox[0].decision.matches[0], {
    policy: 'latency',
    rule: 'slow',
    requests: 100,
    faults: 0,
    windowMs: width,
    p95Ms: 1000,
    baselineMs: 500,
  })
})

test('an inspected checkout burst includes returned 503s after ninety-second requests', async () => {
  const { readIncidentFailures } = await import('@pikku/core/incidents')
  const options = { now: 200000, startLookbackMs: 600000 }
  const scope = { project: 'shop', stage: 'prod' }
  const { groups } = await readIncidentFailures(
    {
      async rootSpans(_, q) {
        return Array.from({ length: 10 }, (_, i) => ({
          traceId: 'trace' + i,
          spanId: 'span' + i,
          kind: 'server',
          name: 'checkout',
          startAt: 100000 + i,
          endAt: 190000 + i,
          durationMs: 90000,
          status: 'ok' as const,
          attributes: {
            'pikku.function.id': 'checkout',
            'pikku.wire.type': 'http',
            'http.response.status_code': 503,
          },
        })).filter((s) => s.startAt >= q.since && s.startAt < q.until!)
      },
    },
    scope,
    options
  )
  assert.equal(groups.length, 1)
  const service = new IncidentManager(new MemoryIncidentStore(), {
    scope: {
      organizationId: 'org',
      projectId: scope.project,
      stageId: scope.stage,
    },
    subject: 'checkout',
    policyVersion: 'deployment',
    policies: { rapidFailures: exportedPolicy },
    now: () => options.now,
  })
  await service.reportBatch(groups[0].facts)
  await service.reportBatch(groups[0].facts)
  assert.equal((await service.inbox()).length, 1)
  assert.equal((await service.issues.list()).items[0].occurrences, 10)
})
