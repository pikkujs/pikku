import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createIncidentHost,
  IncidentManager,
  IncidentSinks,
  defineIncidentPolicy,
  defineIssue,
} from '@pikku/core/incidents'
import { KyselyIncidentStore } from '../src/kysely-incident-store.js'
import { applyPikkuSchemas, incidentsSchema } from '../src/schema/index.js'
import { pgliteDb } from './incident-db.js'

test('two managers converge on one incident, with a durable pending page across restarts', async (t) => {
  const db = pgliteDb()
  t.after(() => db.destroy())
  await applyPikkuSchemas(db, [incidentsSchema])
  let now = 10000
  const sent: string[] = []
  const sinks = new IncidentSinks()
  sinks.add(
    {
      id: 'notify',
      idempotent: true,
      write: async (_, id) => {
        sent.push(id)
        if (sent.length === 1) throw new Error('offline')
      },
    },
    { 'runtime.degraded': ['incident.declared'] }
  )
  const start = () =>
    new IncidentManager(new KyselyIncidentStore(db), {
      scope: { organizationId: 'org', projectId: 'p', stageId: 'prod' },
      subject: 'checkout',
      now: () => now,
      policyVersion: '1',
      policies: {
        burst: defineIncidentPolicy({
          name: 'Burst',
          description: 'Page after two faults.',
          rules: [
            {
              id: 'burst',
              when: { errors: 2, within: '30s' },
              action: 'incident',
              severity: 'critical',
            },
          ],
        }),
      },
      sinks,
    })
  await Promise.all(
    ['one', 'two', 'one'].map((operationId) =>
      start().issues.report({
        operationId,
        eventId: operationId,
        outcome: 'fault',
        at: 10000,
      })
    )
  )
  const redeliver = (operationId: string) => {
    const fact = {
      operationId,
      eventId: 'redelivery',
      outcome: 'fault' as const,
      at: 10000,
      input: 'private checkout',
    }
    return start().issues.report(fact)
  }
  const race = await Promise.allSettled(['one', 'two'].map(redeliver))
  assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1)
  const lost = race.findIndex((r) => r.status === 'rejected')
  await assert.rejects(
    redeliver(lost === 0 ? 'one' : 'two'),
    /Conflicting terminal outcome/
  )
  const row = await db
    .selectFrom('pikkuIncidentGroup')
    .select('snapshot')
    .executeTakeFirstOrThrow()
  assert.ok(!JSON.stringify(row.snapshot).includes('private checkout'))
  assert.equal((await start().inbox()).length, 1)
  assert.equal((await start().issues.list()).items[0].occurrences, 2)
  await start().flush()
  assert.equal((await start().deliveries())[0].attempts, 1)
  now += 10000
  await Promise.all([start().flush(), start().flush()])
  assert.equal(sent.length, 2)
  assert.equal(sent[0], sent[1])
  assert.equal((await start().deliveries()).length, 0)
})

test('two stock producers share one durable event receipt and an older check cannot clear it', async (t) => {
  const db = pgliteDb()
  t.after(() => db.destroy())
  await applyPikkuSchemas(db, [incidentsSchema])
  const stock = defineIssue({
    name: 'Inventory',
    description: 'Warehouse finding',
    key: ['sku'],
    input: {
      parse(value: unknown) {
        if (
          typeof value !== 'object' ||
          !value ||
          !('sku' in value) ||
          typeof value.sku !== 'string'
        )
          throw new Error('Missing sku')
        return { sku: value.sku }
      },
    },
    recovery: { kind: 'snapshot', healthyChecks: 1 },
  })
  const start = () =>
    new IncidentManager(new KyselyIncidentStore(db), {
      scope: { organizationId: 'org', projectId: 'shop', stageId: 'prod' },
      type: 'warehouse.outOfStock',
      subject: 'west',
      policyVersion: '1',
      policies: {},
      now: () => 100,
    })
  const movement = {
    eventId: 'm1',
    occurredAt: 80,
    data: { sku: 'private product' },
  }
  const send = () => start().issues.report(stock, movement)
  const [first, repeat] = await Promise.all([send(), send()])
  assert.deepEqual(first, repeat)
  const check = (at: number) =>
    start().reconcile(stock, {
      partition: 'west',
      observedAt: at,
      snapshotId: String(at),
      findings: [],
      complete: true,
    })
  await check(80)
  const issue = (await start().issues.list()).items[0]
  assert.equal(issue.occurrences, 1)
  assert.equal(issue.state, 'open')
  await start().issues.report(stock, {
    eventId: 'm2',
    occurredAt: 81,
    data: { sku: 'second product' },
  })
  const page = await start().issues.list({ limit: 1 })
  assert.equal(page.items[0].lastSeen, 81)
  assert.ok(page.nextCursor)
  assert.deepEqual(await start().issues.list({ cursor: page.nextCursor }), {
    items: [issue],
  })
  await check(81)
  assert.deepEqual(await send(), first)
  assert.equal((await start().issues.get(issue.id))?.state, 'resolved')
  const rows = await db
    .selectFrom('pikkuIncidentGroup')
    .select('snapshot')
    .execute()
  assert(!JSON.stringify(rows).includes('private product'))
})

test('two SQL workers recover one workflow assignment without any provider', async (t) => {
  const db = pgliteDb()
  t.after(() => db.destroy())
  await applyPikkuSchemas(db, [incidentsSchema])
  const manager = () =>
    new IncidentManager(new KyselyIncidentStore(db), {
      scope: {
        organizationId: 'org',
        projectId: 'shop',
        stageId: 'live',
        tenantId: 'west',
      },
      type: 'delivery.late',
      subject: 'order',
      policyVersion: '1',
      policies: {},
      now: () => 200,
    })
  const boot = () =>
    createIncidentHost(
      async () => [manager()],
      async () => false,
      async () => ({ since: 0, workflow: { name: 'review', graphHash: 'v1' } })
    )
  await manager().expect({
    commandId: 'deadline',
    dueAt: 100,
    severity: 'high',
  })
  const ids: string[] = []
  const poll = async () => {
    const host = boot()
    await host.subscribe(
      { type: 'delivery.late', event: 'incident.declared' },
      ({ assignmentId }) => ids.push(assignmentId),
      'order-review'
    )
    await host.pollWorkflows()
    assert.deepEqual(await host.due(), [])
  }
  await Promise.all([poll(), poll()])
  assert.equal(ids.length, 2)
  assert.equal(new Set(ids).size, 1)
  const starts: string[] = []
  await Promise.all(
    ids.map((id) =>
      boot().handoff('order-review', id, async (_, options) => {
        assert.deepEqual(options.expectedWorkflow, {
          name: 'review',
          graphHash: 'v1',
        })
        starts.push(options.runId)
        return { runId: options.runId }
      })
    )
  )
  assert.deepEqual(starts, [ids[0]])
  await poll()
  assert.equal(ids.length, 2)
  const event = await boot().assignment('order-review', ids[0])
  assert.equal(event.aggregateId, (await manager().inbox())[0].id)
  assert.equal((await manager().deliveryHistory())[0].reference, ids[0])
})
