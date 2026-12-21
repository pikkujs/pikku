import assert from 'node:assert/strict'
import { before, describe, test } from 'node:test'

import '../.pikku/pikku-bootstrap.gen.js'
import { pikkuState } from '@pikku/core/state'
import { fetch } from '@pikku/core/http'
import { createAnalyticsSinks } from '@pikku/core/analytics'
import { createRuntimeTelemetry } from '@pikku/core/otlp'
import { InMemoryTriggerService } from '@pikku/core/services/in-memory-trigger'
import { InMemoryWorkflowService } from '@pikku/core/services/in-memory-workflow'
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
  ended,
  resources,
  started,
} from './services.js'

/**
 * The host path of `pikku dev`, `pikku serve` and a standalone build: core
 * builds the runtime telemetry and both registries before the app's
 * createSingletonServices runs, with PIKKU_OTLP_ENDPOINT unset, and hands them
 * in. The app registers its sinks in plain code.
 */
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
const incidentHost = createIncidentHost(
  async () => [checkout, orders],
  async () => false,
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
      : undefined
)

before(async () => {
  const telemetry = createRuntimeTelemetry(
    {},
    { logger: quiet, serviceName: 'sinks-verifier' }
  )
  telemetry.stopMetrics()
  await createSingletonServices(await createConfig(), {
    logger: quiet,
    workflowService,
    incidentHost,
    tracer: telemetry.tracer,
    otlpSinks: telemetry.otlpSinks,
    analyticsSinks: createAnalyticsSinks(),
  } as never)
})

describe('sinks registered in createSingletonServices', () => {
  test('see a function span start, end and carry the service name, with no OTLP endpoint', async () => {
    const response = await fetch(
      new Request('http://localhost/checkout', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amount: 42 }),
      })
    )
    assert.equal(response.status, 200)

    assert.deepEqual(resources, ['sinks-verifier'])
    const functionSpan = ended.find(
      (span) => span.attributes['pikku.function.id'] === 'checkout'
    )
    assert.ok(
      functionSpan,
      `no checkout span in ${ended.map((s) => s.name).join(', ')}`
    )
    assert.ok(
      started.some((span) => span.spanId === functionSpan.spanId),
      'onSpanStart saw the span before it ended'
    )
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
  const manager = new IncidentManager(new MemoryIncidentStore(), {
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
  allowed = false
  await assert.rejects(read(page.nextCursor), /Incident access denied/)
})
