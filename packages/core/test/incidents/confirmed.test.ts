import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createIncidentHost,
  IncidentManager,
  MemoryIncidentStore,
  type IncidentToolConfirmation,
} from '../../src/incidents/index.js'

const scope = {
  organizationId: 'org',
  projectId: 'shop',
  stageId: 'prod',
  tenantId: 'tenant',
}
const target = { projectId: 'shop', stageId: 'prod', subject: 'order' }
const identity = { userId: 'delegate', orgId: 'org' }

async function fixture() {
  const store = new MemoryIncidentStore()
  const group = (tenantId = 'tenant') =>
    new IncidentManager(store, {
      scope: { ...scope, tenantId },
      subject: target.subject,
      type: 'delivery.late',
      policies: {},
      policyVersion: '1',
      now: () => 200,
    })
  await group().expect({ dueAt: 100, commandId: 'deadline', severity: 'high' })
  const [incident] = (await group().incidents.list()).items
  const input = { ...target, id: incident!.id, confirmationId: 'ref-1' }
  const confirmation: IncidentToolConfirmation = {
    ...group().context(),
    id: input.id,
    confirmationId: input.confirmationId,
    principalId: identity.userId,
    tool: 'acknowledgeIncident',
    expectedVersion: incident!.version,
    reason: 'Taking responsibility',
    confirmedBy: 'responder',
    confirmedAt: Date.now() - 1000,
    expiresAt: Date.now() + 60000,
  }
  return { store, group, confirmation, input, incident: incident! }
}

test('confirmed incident tools require both grants and an exact live confirmation before changing state', async () => {
  const { group, confirmation, input } = await fixture()
  const required = ['incidents:respond', 'incidentTools:acknowledgeIncident']
  const grants = new Set(required)
  let decision: IncidentToolConfirmation | undefined
  let lookups = 0
  const host = createIncidentHost(
    async () => [group()],
    async (_, access) => grants.has(access),
    undefined,
    async () => {
      lookups++
      return decision
    }
  )
  const run = () =>
    host.executeConfirmed('acknowledgeIncident', input, identity)
  await assert.rejects(
    createIncidentHost(
      async () => [group()],
      async () => true
    ).executeConfirmed('acknowledgeIncident', input, identity),
    /denied/
  )
  await assert.rejects(
    host.executeConfirmed('acknowledgeIncident', input, {}),
    /denied/
  )
  for (const grant of required) {
    grants.delete(grant)
    await assert.rejects(run(), /denied/)
    grants.add(grant)
  }
  assert.equal(lookups, 0)
  await assert.rejects(run(), /denied/)
  for (const override of [
    { tenantId: 'other' },
    { organizationId: 'other' },
    { projectId: 'other' },
    { stageId: 'other' },
    { subject: 'other' },
    { type: 'other' },
    { id: 'other' },
    { confirmationId: 'other' },
    { principalId: 'other' },
    { tool: 'resolveIncident' as const },
    { confirmedBy: '' },
    { expiresAt: Date.now() - 1 },
    { expiresAt: Infinity },
    { confirmedAt: Date.now() + 10000 },
    { expectedVersion: NaN },
  ]) {
    decision = { ...confirmation, ...override }
    await assert.rejects(run(), /denied/)
  }
  decision = {
    ...confirmation,
    expectedVersion: confirmation.expectedVersion + 1,
  }
  await assert.rejects(run(), /changed/)
  assert.equal((await group().incidents.get(input.id))?.state, 'open')
  decision = confirmation
  const changed = createIncidentHost(
    async () => [group()],
    async (_, access) => grants.has(access),
    undefined,
    async () => {
      grants.clear()
      return confirmation
    }
  )
  await assert.rejects(
    changed.executeConfirmed('acknowledgeIncident', input, identity),
    /denied/
  )
  assert.equal((await group().incidents.get(input.id))?.state, 'open')
})

test('confirmation binds an immutable command across retries and restarts, including a tenant switch', async () => {
  const { store, group, confirmation, input, incident } = await fixture()
  let decision: IncidentToolConfirmation | undefined = confirmation
  let tenants = ['tenant']
  const restart = () =>
    createIncidentHost(
      async () => tenants.map((t) => group(t)),
      async () => true,
      undefined,
      async () => decision
    )
  const spoofed = { ...input, principalId: 'spoofed', reason: 'tampered' }
  const run = () =>
    restart().executeConfirmed('acknowledgeIncident', spoofed, identity)
  const [a, b] = await Promise.all([run(), run()])
  assert.deepEqual(a, { id: input.id, version: incident.version + 1 })
  assert.deepEqual(a, b)
  assert.deepEqual(await run(), a)
  const events = (await group().history()).filter(
    (e) => e.event === 'incident.acknowledged'
  )
  assert.equal(events.length, 1)
  assert.equal(events[0]?.principalId, identity.userId)
  assert.equal(events[0]?.reason, confirmation.reason)
  const saved = await store.read(
    JSON.stringify(['org', 'shop', 'prod', 'tenant', 'order', 'delivery.late'])
  )
  const receipt = saved!.state.commands.find((c) => c.id === 'mcp:ref-1')!
  assert.equal(receipt.causationId, events[0]!.causationId)
  assert.deepEqual(receipt.confirmation, {
    tool: confirmation.tool,
    confirmationId: confirmation.confirmationId,
    confirmedBy: confirmation.confirmedBy,
    confirmedAt: confirmation.confirmedAt,
    expiresAt: confirmation.expiresAt,
  })
  decision = { ...confirmation, confirmedBy: 'another' }
  await assert.rejects(run(), /Conflicting/)
  decision = { ...confirmation, reason: 'changed' }
  await assert.rejects(run(), /Conflicting/)
  decision = undefined
  await assert.rejects(run(), /denied/)
  decision = confirmation
  tenants = ['tenant', 'other']
  await assert.rejects(run(), /denied/)
  tenants = ['other']
  await assert.rejects(run(), /denied/)
})

test('confirmation revocation during a contended write stops the retry', async () => {
  const { store, group, input, confirmation } = await fixture()
  let enabled = true
  const host = createIncidentHost(
    async () => [group()],
    async () => true,
    undefined,
    async () => (enabled ? confirmation : undefined)
  )
  store.compareAndSet = async () => {
    enabled = false
    return false
  }
  await assert.rejects(
    host.executeConfirmed('acknowledgeIncident', input, identity),
    /denied/
  )
  assert.equal(enabled, false)
  assert.equal((await group().incidents.get(input.id))?.state, 'open')
})

test('the six permitted commands use the incident lifecycle and never imply verified recovery or repair approval', async () => {
  const manager = new IncidentManager(new MemoryIncidentStore(), {
    scope,
    subject: target.subject,
    policyVersion: '1',
    policies: {},
    now: () => 200,
  })
  await manager.issues.report({
    operationId: 'request',
    eventId: 'error',
    at: 100,
    outcome: 'fault',
  })
  const [issue] = (await manager.issues.list()).items
  const command = async (
    row: { id: string; version: number },
    action: Pick<IncidentToolConfirmation, 'tool'> & {
      severity?: 'high' | 'critical'
    }
  ) => {
    const input = { ...target, id: row.id, confirmationId: action.tool }
    const choice = {
      ...manager.context(),
      ...input,
      ...action,
      principalId: identity.userId,
      expectedVersion: row.version,
      reason: 'confirmed',
      confirmedBy: 'owner',
      confirmedAt: Date.now(),
      expiresAt: Date.now() + 60000,
    } as IncidentToolConfirmation
    const host = createIncidentHost(
      async () => [manager],
      async () => true,
      undefined,
      async () => choice
    )
    const receipt = await host.executeConfirmed(action.tool, input, identity)
    assert.deepEqual(
      await host.executeConfirmed(action.tool, input, identity),
      receipt
    )
    return receipt
  }
  const investigated = await command(issue!, { tool: 'requestInvestigation' })
  const declared = await command(investigated, {
    tool: 'declareIncident',
    severity: 'high',
  })
  const critical = await command(declared, {
    tool: 'escalateIncident',
    severity: 'critical',
  })
  const ack = await command(critical, { tool: 'acknowledgeIncident' })
  const fix = await command(ack, { tool: 'requestFix' })
  const closed = await command(fix, { tool: 'resolveIncident' })
  assert.equal((await manager.incidents.get(closed.id))?.recovery, 'unknown')
  assert.deepEqual(
    (await manager.history()).map((e) => e.event),
    [
      'issue.opened',
      'investigation.requested',
      'incident.declared',
      'incident.escalated',
      'incident.acknowledged',
      'fix.requested',
      'incident.resolved',
    ]
  )
})
