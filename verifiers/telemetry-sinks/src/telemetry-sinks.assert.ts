import assert from 'node:assert/strict'
import { before, describe, test } from 'node:test'
import { readFileSync } from 'node:fs'

import '../.pikku/pikku-bootstrap.gen.js'
import { pikkuState } from '@pikku/core/state'
import { fetch } from '@pikku/core/http'
import { createAnalyticsSinks } from '@pikku/core/analytics'
import { createRuntimeTelemetry } from '@pikku/otel'
import { InMemoryTriggerService } from '@pikku/core/services/in-memory-trigger'
import { InMemoryWorkflowService } from '@pikku/core/services/in-memory-workflow'
import { addGlobalMiddleware } from '@pikku/core/middleware'
import { runMCPTool } from '@pikku/core/mcp'
import type { IncidentToolConfirmation } from '@pikku/core/incidents'
import { runScheduledTask } from '@pikku/core/scheduler'
import {
  IncidentSinks,
  IncidentManager,
  MemoryIncidentStore,
  createIncidentHost,
} from '@pikku/core/incidents'
import { rapidFailures } from './policies.js'
import { ConsoleLogger } from '@pikku/core/services'
import {
  conversions,
  createConfig,
  createSingletonServices,
} from './services.js'

const quiet = new ConsoleLogger()
quiet.setLevel(5)

const workflowService = new InMemoryWorkflowService()
const checkout = new IncidentManager(new MemoryIncidentStore(), {
  scope: { organizationId: 'shop', projectId: 'store', stageId: 'prod' },
  type: 'runtime.degraded',
  subject: 'checkout',
  policyVersion: 'v1',
  policies: { rapidFailures },
  now: () => 20000,
})
const sinks = new IncidentSinks()
const messages: string[] = []
sinks.add(
  {
    id: 'notify',
    write: async (_, id) => {
      messages.push(id)
    },
  },
  { 'delivery.late': ['incident.declared'] }
)
const orders = new IncidentManager(new MemoryIncidentStore(), {
  scope: { organizationId: 'shop', projectId: 'store', stageId: 'prod' },
  type: 'delivery.late',
  subject: 'order',
  policyVersion: 'v1',
  policies: {},
  now: () => 20000,
  sinks,
})
const reviewStore = new MemoryIncidentStore()
let responding = true
const confirmedGroup = new IncidentManager(reviewStore, {
  scope: { organizationId: 'shop', projectId: 'store', stageId: 'prod' },
  subject: 'review',
  type: 'review.late',
  policyVersion: '1',
  policies: {},
  now: () => 20000,
})
let approved: IncidentToolConfirmation | undefined
const incidentHost = createIncidentHost(
  async () => [checkout, orders, confirmedGroup],
  async (scope, access, session) =>
    responding &&
    scope.subject === 'review' &&
    session.userId === 'reviewer' &&
    ['incidents:respond', 'incidentTools:acknowledgeIncident'].includes(access),
  async (scope, name, filter) =>
    name === 'checkout-review' &&
    scope.subject === 'checkout' &&
    filter.event === 'incident.declared'
      ? {
          since: 0,
          workflow: {
            name: 'checkoutReview',
            graphHash: pikkuState(null, 'workflows', 'meta').checkoutReview!
              .graphHash!,
          },
        }
      : undefined,
  async () => approved
)

const started: string[] = []
const ended: {
  spanId: string
  name: string
  attributes: Record<string, unknown>
}[] = []
const resources = new Set<unknown>()
before(async () => {
  const telemetry = createRuntimeTelemetry(
    { PIKKU_OTLP_OUTCOME_PRODUCER: 'stage-boot' },
    {
      logger: quiet,
      serviceName: 'sinks-verifier',
      spanProcessors: [
        {
          onStart(span) {
            started.push(span.spanContext().spanId)
          },
          onEnd(span) {
            resources.add(span.resource.attributes['service.name'])
            ended.push({
              spanId: span.spanContext().spanId,
              name: span.name,
              attributes: span.attributes,
            })
          },
          async forceFlush() {},
          async shutdown() {},
        },
      ],
    }
  )
  await createSingletonServices(await createConfig(), {
    logger: quiet,
    workflowService,
    incidentHost,
    tracer: telemetry.tracer,
    analyticsSinks: createAnalyticsSinks(),
  } as never)
})

describe('SDK processors and Pikku analytics', () => {
  test('see a function span start, end and carry the service name, with no OTLP endpoint', async () => {
    const response = await fetch(
      new Request('http://localhost/checkout', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amount: 42 }),
      })
    )
    assert.equal(response.status, 200)

    assert.deepEqual([...resources], ['sinks-verifier'])
    const functionSpan = ended.find(
      (span) => span.attributes['pikku.function.id'] === 'checkout'
    )
    assert.ok(
      functionSpan,
      `no checkout span in ${ended.map((s) => s.name).join(', ')}`
    )
    assert.equal(
      functionSpan.attributes['pikku.outcome.producer'],
      'stage-boot'
    )
    assert.equal(functionSpan.attributes['pikku.outcome.sequence'], 1)
    assert.ok(
      started.includes(functionSpan.spanId),
      'onSpanStart saw the span before it ended'
    )
    const policy = JSON.parse(
      readFileSync(
        new URL('../../../packages/core/semconv/exports.json', import.meta.url),
        'utf8'
      )
    )
    assert.equal(functionSpan.attributes['http.request.method'], 'POST')
    assert.equal(functionSpan.attributes['http.response.status_code'], 200)
    for (const key of Object.keys(functionSpan.attributes)) {
      assert.ok(
        policy.spans.includes(key),
        `Unexpected checkout span attribute: ${key}`
      )
    }
  })

  test('an analytics sink receives only the events its map names', async () => {
    assert.deepEqual(
      conversions.map((record) => record.name),
      ['checkout_completed']
    )
    assert.equal(conversions[0]!.props?.amount, 42)
  })
})

test('generated incidentEvents starts a typed workflow without a provider', async (t) => {
  const triggers = new InMemoryTriggerService()
  await triggers.start()
  t.after(() => triggers.stop())
  await checkout.reportBatch(
    Array.from({ length: 10 }, (_, i) => ({
      eventId: 'evt' + i,
      operationId: 'op' + i,
      at: i * 1000,
      outcome: 'fault' as const,
    }))
  )
  await Promise.all([
    runScheduledTask({ name: 'pikkuIncidentWorkflows' }),
    runScheduledTask({ name: 'pikkuIncidentWorkflows' }),
  ])
  for (let i = 0; i < 100 && !(await checkout.deliveryHistory()).length; i++)
    await new Promise((resolve) => setTimeout(resolve, 10))
  const [delivery] = await checkout.deliveryHistory()
  assert.equal(delivery?.status, 'delivered')
  const run = await workflowService.getRun(delivery.deliveryId)
  assert.equal(run?.workflow, 'checkoutReview')
  assert.ok(run?.graphHash)
  assert.deepEqual(delivery.workflow, {
    name: run.workflow,
    graphHash: run.graphHash,
  })
  assert.equal(run?.status, 'completed')
  assert.deepEqual(run?.output, { incidentId: (await checkout.inbox())[0].id })
  await runScheduledTask({ name: 'pikkuIncidentWorkflows' })
  assert.equal((await workflowService.listRuns()).length, 1)
})

test('the generated recovery scheduler delivers a provider job without a human session', async () => {
  await orders.expect({ commandId: 'd', dueAt: 100, severity: 'high' })
  const [delivery] = await orders.deliveries()
  await runScheduledTask({ name: 'pikkuIncidentRecovery' })
  await runScheduledTask({ name: 'pikkuIncidentRecovery' })
  assert.deepEqual(messages, [delivery.id])
  assert.equal((await orders.deliveryHistory())[0].status, 'delivered')
})

test('generated listIssues resumes by activity and rechecks access on every page', async () => {
  const { listIssues } = await import('./scaffold/incidents/incidents.gen.js')
  const target = { projectId: 'store', stageId: 'prod', subject: 'inventory' }
  const store = new MemoryIncidentStore()
  const manager = new IncidentManager(store, {
    scope: {
      organizationId: 'shop',
      projectId: target.projectId,
      stageId: target.stageId,
    },
    subject: target.subject,
    policies: {},
    policyVersion: 'one',
    now: () => 5000,
  })
  await manager.reportBatch(
    ['billing', 'shipping', 'billing'].map((cause, i) => ({
      eventId: String(i),
      operationId: String(i),
      at: i,
      outcome: 'fault',
      cause,
    }))
  )
  let allowed = true
  const host = createIncidentHost(
    async () => [manager],
    async (_, access, session) =>
      allowed && session.userId === 'viewer' && access === 'issues:read'
  )
  const read = async (cursor?: string) => {
    const result = await listIssues.func(
      { incidentHost: host } as never,
      { ...target, limit: 1, cursor },
      { session: { userId: 'viewer' } } as never
    )
    assert.ok(result)
    return result
  }
  const page = await read()
  assert.equal(page.items[0].cause, 'billing')
  assert.ok(page.nextCursor)
  assert.equal((await read(page.nextCursor)).items[0].cause, 'shipping')
  const load = store.read.bind(store)
  store.read = async (key) => {
    const snapshot = await load(key)
    allowed = false
    return snapshot
  }
  await assert.rejects(read(page.nextCursor), /Incident access denied/)
  assert.equal(allowed, false)
  await assert.rejects(read(page.nextCursor), /Incident access denied/)
})

test('generated MCP execution requires both scopes and a confirmed human decision', async () => {
  await confirmedGroup.expect({
    commandId: 'due',
    dueAt: 100,
    severity: 'high',
  })
  const [incident] = (await confirmedGroup.incidents.list()).items
  const input = {
    projectId: 'store',
    stageId: 'prod',
    subject: 'review',
    id: incident!.id,
    confirmationId: 'ref-1',
  }
  let scopes: string[] | undefined
  addGlobalMiddleware([
    async (_services, wire, next) => {
      if (scopes && (wire.mcp || wire.http))
        await wire.setSession?.({ userId: 'reviewer', scopes })
      await next()
    },
  ])
  const run = () =>
    runMCPTool(
      { jsonrpc: '2.0', id: 'review', params: input },
      { mcp: {} as never },
      'confirmedAcknowledgeIncident'
    )
  await assert.rejects(run())
  const required = [
    'pikku:incidents:respond',
    'pikku:incidentTools:acknowledgeIncident',
  ]
  scopes = required
  const direct = (id: string, expectedVersion: number) =>
    fetch(
      new Request('http://localhost/rpc/acknowledgeIncident', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          data: {
            projectId: input.projectId,
            stageId: input.stageId,
            subject: input.subject,
            id,
            commandId: 'direct',
            reason: 'direct',
            expectedVersion,
          },
        }),
      })
    )
  const denied = await direct(input.id, incident!.version)
  assert.equal(denied.status, 403, await denied.text())
  scopes = ['pikku:incidents:respond', 'pikku:incidents:direct']
  const stale = await direct(input.id, incident!.version + 1)
  assert.equal(stale.status, 409, await stale.text())
  const save = reviewStore.compareAndSet.bind(reviewStore)
  reviewStore.compareAndSet = async (...args) => {
    if (!responding) return save(...args)
    responding = false
    return false
  }
  try {
    const revoked = await direct(input.id, incident!.version)
    assert.equal(responding, false)
    assert.equal(revoked.status, 403, await revoked.text())
    assert.equal((await confirmedGroup.incidents.get(input.id))?.state, 'open')
  } finally {
    reviewStore.compareAndSet = save
    responding = true
  }
  scopes = required
  await assert.rejects(run())
  approved = {
    ...confirmedGroup.context(),
    ...input,
    principalId: 'reviewer',
    tool: 'acknowledgeIncident',
    confirmedBy: 'human',
    confirmedAt: Date.now(),
    expiresAt: Date.now() + 60000,
    expectedVersion: incident!.version,
    reason: 'approved',
  }
  for (const granted of required) {
    scopes = [granted]
    await assert.rejects(run())
  }
  assert.equal((await confirmedGroup.incidents.get(input.id))?.state, 'open')
  scopes = required
  const result = await run()
  assert.deepEqual(result.result, [
    {
      type: 'text',
      text: JSON.stringify({ id: input.id, version: incident!.version + 1 }),
    },
  ])
  assert.deepEqual(await run(), result)
  approved = undefined
  await assert.rejects(run())
  assert.equal(
    (await confirmedGroup.history()).filter(
      (e) => e.event === 'incident.acknowledged'
    ).length,
    1
  )
})
