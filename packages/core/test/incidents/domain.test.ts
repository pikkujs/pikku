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
