import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createIncidentHost,
  IncidentManager,
  IncidentSinks,
  MemoryIncidentStore,
} from '../../src/incidents/index.js'
test('host checks permissions again on use, binds authenticated identities and dispatches committed assignments across restart', async () => {
  const store = new MemoryIncidentStore()
  const sinks = new IncidentSinks()
  const sent: string[] = []
  sinks.add(
    {
      id: 'warehouse',
      write: async (_, id) => {
        sent.push(id)
      },
    },
    { 'delivery.late': ['incident.declared'] }
  )
  const scope = { organizationId: 'org', projectId: 'shop', stageId: 'prod' }
  const group = () =>
    new IncidentManager(store, {
      scope,
      subject: 'order',
      policyVersion: '1',
      policies: {},
      type: 'delivery.late',
      sinks,
      now: () => 200,
    })
  const target = { projectId: 'shop', stageId: 'prod', subject: 'order' }
  let allowed = true
  const create = () =>
    createIncidentHost(
      async () => [group()],
      async (ctx, access, user) =>
        allowed &&
        ctx.organizationId === user.orgId &&
        ['incidents:read', 'incidents:respond'].includes(access)
    )
  const host = create()
  const session = { userId: 'owner', orgId: 'org' }
  assert.equal(
    await host.authorize(target, 'incidents:read', {
      ...session,
      orgId: 'other',
    }),
    false
  )
  assert.equal(
    await host.authorize(
      { ...target, stageId: 'dev' },
      'incidents:read',
      session
    ),
    false
  )
  const binding = await host.bind(target, session)
  await assert.rejects(
    binding.issues.report(
      {
        name: 'Inventory',
        description: 'Warehouse finding',
        key: ['sku'],
        input: { parse: () => ({ sku: 'item' }) },
        recovery: { kind: 'snapshot' },
      },
      { eventId: 'untrusted', occurredAt: 99, data: { sku: 'item' } }
    ),
    /trusted producer/
  )
  await group().expect({ dueAt: 100, commandId: 'd', severity: 'high' })
  const [incident] = (await binding.incidents.list()).items
  const cmd = {
    commandId: 'ack',
    principalId: 'forged',
    expectedVersion: incident.version,
    reason: 'here',
  }
  await assert.rejects(binding.incidents.requestFix(incident.id, cmd))
  const ack = await binding.incidents.acknowledge(incident.id, cmd)
  assert.equal(ack.state, 'acknowledged')
  assert.equal((await group().history()).at(-1)?.principalId, 'owner')
  allowed = false
  await assert.rejects(binding.incidents.get(incident.id))
  const triggered: string[] = []
  const stop = await host.subscribe(
    { type: 'delivery.late', event: 'incident.declared' },
    ({ assignmentId }) => triggered.push(assignmentId)
  )
  const [job] = await host.due()
  await stop()
  assert.deepEqual(triggered, [job])
  const lease = await create().claim(job)
  assert.equal(await host.claim(job), '')
  await create().dispatch(job, lease)
  assert.deepEqual(sent, [job])
  assert.deepEqual(await create().due(), [])
})
