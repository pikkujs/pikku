import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  defineIssue,
  IncidentManager,
  MemoryIncidentStore,
} from '../../src/incidents/index.js'
const scope = { organizationId: 'org', projectId: 'shop', stageId: 'prod' }
const stock = defineIssue({
  name: 'Stock depleted',
  description: 'Warehouse stock is exhausted.',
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
  key: ['sku'],
  recovery: { kind: 'snapshot', healthyChecks: 2 },
})
test('only two distinct complete checks of this partition can resolve stock', async () => {
  const store = new MemoryIncidentStore()
  const manager = new IncidentManager(store, {
    scope,
    subject: 'west',
    type: 'warehouse.outOfStock',
    policies: {},
    policyVersion: '1',
    now: () => 100,
  })
  const check = (
    at: number,
    complete = true,
    partition = 'west',
    snapshotId = String(at)
  ) =>
    manager.reconcile(
      stock,
      {
        snapshotId,
        observedAt: at,
        partition,
        complete,
        findings: at === 1 ? [{ sku: 'private product' }] : [],
      },
      'warning'
    )
  await check(1)
  await check(2)
  await check(2)
  await check(3, false)
  await check(4)
  await check(2)
  await assert.rejects(check(5, true, 'east'))
  assert.equal((await manager.inbox()).length, 1)
  assert(
    !JSON.stringify(await manager.issues.list()).includes('private product')
  )
  await check(5)
  assert.equal((await manager.inbox()).length, 0)
  assert.equal((await manager.incidents.list()).items[0].recovery, 'verified')
})
test('receipt at deadline wins, a late receipt preserves the missed obligation across restarts', async () => {
  const store = new MemoryIncidentStore()
  let now = 99
  const manager = (subject: string) =>
    new IncidentManager(store, {
      scope,
      subject,
      type: 'delivery.unconfirmed',
      policies: {},
      policyVersion: '1',
      now: () => now,
    })
  const expected = {
    commandId: 'delivery-1',
    dueAt: 100,
    severity: 'high' as const,
  }
  await manager('a').expect(expected)
  now = 100
  await manager('a').expire()
  await manager('a').fulfil('r1')
  await manager('early').fulfil('r2')
  now = 110
  await manager('early').expect(expected)
  await manager('a').expire()
  assert.equal((await manager('a').history()).length, 0)
  assert.equal((await manager('early').history()).length, 0)
  await manager('late').expect(expected)
  await manager('late').fulfil('r3')
  await manager('late').expire()
  await manager('late').expect(expected)
  assert.deepEqual(
    (await manager('late').history()).map((e) => e.event),
    ['issue.opened', 'incident.declared', 'incident.resolved', 'issue.resolved']
  )
  await assert.rejects(manager('late').expect({ ...expected, dueAt: 200 }))
})

test('typed stock events deduplicate across restarts and only newer full checks can clear them', async () => {
  const store = new MemoryIncidentStore()
  let now = 100
  const boot = (tenantId = 'east') =>
    new IncidentManager(store, {
      scope: { ...scope, tenantId },
      subject: 'warehouse',
      type: 'warehouse.outOfStock',
      policies: {},
      policyVersion: '1',
      now: () => now,
    })
  const movement = {
    eventId: 'm1',
    occurredAt: 50,
    data: { sku: 'private product' },
  }
  const send = () => boot().issues.report(stock, movement)
  const first = await send()
  const repeat = await send()
  assert.deepEqual(first, repeat)
  assert.equal(first.status, 'accepted')
  assert.equal((await boot().issues.list()).items[0].occurrences, 1)
  assert.deepEqual(await boot('west').issues.list(), { items: [] })
  await assert.rejects(
    boot().issues.report(stock, { ...movement, data: { sku: 'different' } }),
    /Conflicting/
  )
  await assert.rejects(
    boot().issues.report(stock, {
      ...movement,
      eventId: 'future',
      occurredAt: 101,
    })
  )
  await assert.rejects(
    boot().issues.report(stock, {
      ...movement,
      eventId: 'bad',
      data: { sku: '' },
    })
  )
  assert.equal((await boot().incidents.list()).items.length, 0)
  const snapshot = (observedAt: number, complete = true) =>
    boot().reconcile(stock, {
      snapshotId: 'check' + observedAt,
      partition: 'warehouse',
      observedAt,
      complete,
      findings: [],
    })
  await snapshot(40)
  await snapshot(60)
  assert.equal((await boot().issues.list()).items[0].state, 'open')
  await boot().issues.report(stock, {
    ...movement,
    eventId: 'm2',
    occurredAt: 65,
  })
  await snapshot(70)
  await snapshot(75, false)
  await snapshot(80)
  assert.equal((await boot().issues.list()).items[0].state, 'open')
  await snapshot(90)
  assert.deepEqual(await send(), first)
  const late = await boot().issues.report(stock, {
    ...movement,
    eventId: 'late',
    occurredAt: 85,
  })
  assert.deepEqual(late, { status: 'superseded' })
  const [closed] = (await boot().issues.list()).items
  assert.equal(closed.state, 'resolved')
  assert.equal(closed.occurrences, 2)
  assert.equal(closed.lastSeen, 65)
  assert(!JSON.stringify(await boot().history()).includes('private product'))
  await boot().issues.report(stock, {
    ...movement,
    eventId: 'm3',
    occurredAt: 95,
  })
  assert.equal((await boot().issues.list()).items[0].state, 'open')
  now += 86400000
  await assert.rejects(send(), /retention/)
})

test('partial stock checks keep late findings and reject mixed source types', async () => {
  const store = new MemoryIncidentStore()
  const settings = {
    scope,
    subject: 'west',
    policies: {},
    policyVersion: '1',
    now: () => 100,
  }
  const manager = new IncidentManager(store, {
    ...settings,
    type: 'warehouse.outOfStock',
  })
  const data = { eventId: 'm1', occurredAt: 70, data: { sku: 'one' } }
  const refused = async () => {
    // @ts-expect-error the definition fixes the payload type
    await manager.issues.report(stock, { ...data, data: { sku: 42 } })
  }
  await assert.rejects(refused, /Missing sku/)
  await manager.reconcile(stock, {
    snapshotId: 's1',
    partition: 'west',
    observedAt: 90,
    complete: false,
    findings: [],
  })
  const result = await manager.issues.report(stock, data)
  assert.equal(result.status, 'accepted')
  await assert.rejects(
    manager.issues.report({
      eventId: 'runtime',
      operationId: 'op',
      at: 99,
      outcome: 'fault',
    })
  )
  await assert.rejects(
    manager.expect({ commandId: 'd', dueAt: 100, severity: 'high' })
  )
  await assert.rejects(
    new IncidentManager(store, settings).issues.report(stock, data)
  )
})

test('resolving the stock issue manually cannot substitute for healthy checks on the incident', async () => {
  const store = new MemoryIncidentStore()
  const boot = () =>
    new IncidentManager(store, {
      scope,
      subject: 'west',
      type: 'warehouse.outOfStock',
      policies: {},
      policyVersion: '1',
      now: () => 100,
    })
  const check = (at: number, complete = true) =>
    boot().reconcile(
      stock,
      {
        snapshotId: String(at),
        partition: 'west',
        observedAt: at,
        complete,
        findings: at === 1 ? [{ sku: 'missing' }] : [],
      },
      'high'
    )
  await check(1)
  const issue = (await boot().issues.list()).items[0]
  await boot().issues.resolve(issue.id, {
    expectedVersion: issue.version,
    principalId: 'inventory',
    commandId: 'resolve-issue',
    reason: 'count requested',
  })
  await check(2)
  assert.equal((await boot().inbox()).length, 1)
  await check(3, false)
  await check(4)
  assert.equal((await boot().inbox()).length, 1)
  await check(5)
  assert.equal((await boot().incidents.list()).items[0].recovery, 'verified')
  assert.equal(
    (await boot().history()).filter((e) => e.event === 'issue.resolved').length,
    1
  )
})

test('a finding after the closing snapshot was taken is not superseded', async () => {
  let now = 1000
  const manager = new IncidentManager(new MemoryIncidentStore(), {
    scope,
    subject: 'west',
    type: 'warehouse.outOfStock',
    policies: {},
    policyVersion: '1',
    now: () => now,
  })
  const check = (observedAt: number, skus: string[]) =>
    manager.reconcile(
      stock,
      {
        snapshotId: String(observedAt),
        observedAt,
        partition: 'west',
        complete: true,
        findings: skus.map((sku) => ({ sku })),
      },
      'high'
    )
  const report = (occurredAt: number) =>
    manager.issues.report(stock, {
      eventId: 'movement-' + occurredAt,
      occurredAt,
      data: { sku: 'b' },
    })
  await check(1000, ['a'])
  now = 3000
  await check(2000, [])
  await check(2500, [])
  assert.equal((await manager.incidents.list()).items[0].state, 'resolved')
  assert.equal((await report(2400)).status, 'superseded')
  assert.equal((await report(2700)).status, 'accepted')
})
