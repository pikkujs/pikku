import { pikkuState, resetPikkuState } from '../../src/pikku-state.js'
import { ContextAwareRPCService } from '../../src/wirings/rpc/rpc-runner.js'
import { InMemoryWorkflowService } from '../../src/wirings/workflow/in-memory-workflow-service.js'
import { defineBodyWorkflow } from '../support/body-workflow.js'
import { LocalVariablesService } from '../../src/services/local-variables.js'
import { LocalSecretService } from '../../src/services/local-secrets.js'
import { ConsoleLogger } from '../../src/services/logger-console.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  type IncidentWorkflowStart,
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
  const [job] = await host.due()
  const lease = await create().claim(job)
  assert.equal(await host.claim(job), '')
  await create().dispatch(job, lease)
  assert.deepEqual(sent, [job])
  assert.deepEqual(await create().due(), [])
})

const filter = { type: 'delivery.late', event: 'incident.declared' } as const
const workflow = { name: 'requestRestock', graphHash: 'requestRestock-hash' }
const fixture = (providers = 0) => {
  const store = new MemoryIncidentStore()
  const sinks = new IncidentSinks()
  let now = 200
  for (let i = 0; i < providers; i++)
    sinks.add(
      { id: 'sink' + i, write: async () => {} },
      { 'delivery.late': ['incident.declared'] }
    )
  const group = (tenantId = 'shop') =>
    new IncidentManager(store, {
      scope: {
        organizationId: 'org',
        projectId: 'api',
        stageId: 'prod',
        tenantId,
      },
      subject: 'order',
      policyVersion: 'v1',
      policies: {},
      type: filter.type,
      sinks,
      now: () => now,
    })
  let since: number | undefined = 100
  let approved = workflow
  const boot = () =>
    createIncidentHost(
      async () => [group(), group('other')],
      async () => false,
      async (scope, name, route) =>
        scope.tenantId === 'shop' &&
        name === 'restock' &&
        route.event === filter.event &&
        route.type === filter.type &&
        since !== undefined
          ? { since, workflow: approved }
          : undefined
    )
  const subscribe = async (emit: (data: { assignmentId: string }) => void) => {
    const host = boot()
    await host.subscribe(filter, emit, 'restock')
    return host
  }
  const fire = async (tenant?: string) =>
    group(tenant).expect({ commandId: 'd', dueAt: 100, severity: 'high' })
  return {
    store,
    boot,
    subscribe,
    group,
    fire,
    grant: (start?: number, next = workflow) => {
      approved = next
      since = start
    },
    advance: () => {
      now += 61000
    },
  }
}

for (const providers of [0, 2])
  test(
    'one workflow handoff survives restart with ' +
      providers +
      ' provider deliveries',
    async () => {
      const { boot, subscribe, group, fire } = fixture(providers)
      await fire()
      const first = await subscribe(() => {
        throw new Error('dropped trigger')
      })
      await assert.rejects(first.pollWorkflows(), /Failed to poll/)
      const ids = await first.due()
      assert.equal(ids.length, providers)
      await group().flush()
      const seen: string[] = []
      const host = await subscribe(({ assignmentId }) =>
        seen.push(assignmentId)
      )
      await Promise.all([host.pollWorkflows(), host.pollWorkflows()])
      assert.equal(new Set(seen).size, 1)
      const [id] = seen
      assert(!ids.includes(id))
      assert.equal(await host.claim(id), '')
      await assert.rejects(boot().assignment('restock', id))
      const starts: string[] = []
      await Promise.all(
        [boot(), boot()].map((worker) =>
          worker.handoff('restock', id, async (input, options) => {
            assert.deepEqual(input, { assignmentId: id })
            assert.equal(options.runId, id)
            assert.deepEqual(options.wire, { type: 'trigger', id: 'restock' })
            const event = await boot().assignment('restock', id)
            assert.equal(event.event, filter.event)
            assert(!('principalId' in event || 'reason' in event))
            starts.push(id)
            return { runId: id }
          })
        )
      )
      assert.deepEqual(starts, [id])
      assert.equal((await boot().assignment('restock', id)).episode, 1)
      const receipts = (await group().deliveryHistory()).filter(
        (r) => r.deliveryId === id
      )
      assert.deepEqual(
        receipts.map((r) => [r.status, r.reference]),
        [['delivered', id]]
      )
      const count = seen.length
      await host.pollWorkflows()
      assert.equal(seen.length, count)
    }
  )

test('trigger grants are scoped, time bounded and checked at handoff and read', async () => {
  const { fire, group, subscribe, boot, grant } = fixture()
  await fire('other')
  await fire()
  const seen: string[] = []
  const host = await subscribe(({ assignmentId }) => seen.push(assignmentId))
  grant(201)
  await host.pollWorkflows()
  assert.deepEqual(seen, [])
  grant(100)
  await host.pollWorkflows()
  assert.equal(seen.length, 1)
  const [id] = seen
  assert.deepEqual(await group('other').deliveries(), [])
  const start = async () => ({ runId: id })
  await assert.rejects(boot().handoff('other', id, start))
  grant()
  await assert.rejects(boot().handoff('restock', id, start))
  grant(100)
  await boot().handoff('restock', id, start)
  await assert.rejects(boot().assignment('other', id))
  grant()
  await assert.rejects(boot().assignment('restock', id))
})

test('lost workflow start receipt retries the same run and keeps the inbox visible', async () => {
  const { fire, group, subscribe, boot, advance } = fixture()
  await fire()
  const seen: string[] = []
  const host = await subscribe(({ assignmentId }) => seen.push(assignmentId))
  await host.pollWorkflows()
  const [id] = seen
  resetPikkuState()
  const workflowService = new InMemoryWorkflowService()
  const variables = new LocalVariablesService({})
  const services = {
    config: {},
    variables,
    secrets: new LocalSecretService(variables),
    logger: new ConsoleLogger(),
    workflowService,
  }
  pikkuState(null, 'package', 'singletonServices', services)
  const rpc = new ContextAwareRPCService(services, {}, {})
  let runs = 0
  defineBodyWorkflow('requestRestock', async (_, input) => {
    runs++
    const event = await boot().assignment('restock', input.assignmentId)
    return event.aggregateId
  })
  let lost = true
  const start: IncidentWorkflowStart = async (input, options) => {
    const receipt = await rpc.startWorkflow('requestRestock', input, options)
    if (lost) {
      lost = false
      throw new Error('lost receipt')
    }
    return receipt
  }
  await boot().handoff('restock', id, start)
  assert.equal((await group().inbox()).length, 1)
  assert.equal(
    (await boot().assignment('restock', id)).aggregateId,
    (await group().inbox())[0].id
  )
  await host.pollWorkflows()
  assert.equal(seen.length, 1)
  advance()
  await host.pollWorkflows()
  assert.deepEqual(seen, [id, id])
  await boot().handoff('restock', id, start)
  assert.equal(runs, 1)
  const run = await workflowService.getRun(id)
  assert.equal(run?.status, 'completed')
  assert.equal(run?.output, (await group().inbox())[0].id)
  assert.equal((await workflowService.listRuns()).length, 1)
  resetPikkuState()
  assert.deepEqual(
    (await group().deliveryHistory()).map((r) => r.status),
    ['retry', 'delivered']
  )
})

test('a stale assignment cannot block or disclose a later episode', async () => {
  const { fire, group, subscribe, grant, advance } = fixture()
  await fire()
  const seen: string[] = []
  const host = await subscribe(({ assignmentId }) => seen.push(assignmentId))
  await host.pollWorkflows()
  const [incident] = await group().inbox()
  const cmd = {
    commandId: 'resolve',
    expectedVersion: incident.version,
    principalId: 'ops',
    reason: 'closed',
  }
  await group().incidents.resolve(incident.id, cmd)
  advance()
  grant(201)
  const [issue] = (await group().issues.list()).items
  await group().incidents.declare(
    issue.id,
    { ...cmd, commandId: 'declare', expectedVersion: issue.version },
    'high'
  )
  await host.pollWorkflows()
  assert.equal(seen.length, 2)
  assert.notEqual(seen[0], seen[1])
  await assert.rejects(host.assignment('restock', seen[0]))
  assert.equal((await group().deliveryHistory())[0].status, 'obsolete')
  await host.handoff('restock', seen[1], async () => ({ runId: seen[1] }))
  assert.equal((await host.assignment('restock', seen[1])).episode, 2)
})

test('an incorrect workflow run receipt stops automatic retries', async () => {
  const { fire, group, subscribe, advance } = fixture()
  await fire()
  const seen: string[] = []
  const host = await subscribe(({ assignmentId }) => seen.push(assignmentId))
  await host.pollWorkflows()
  await host.handoff('restock', seen[0], async () => ({ runId: 'other' }))
  advance()
  await host.pollWorkflows()
  assert.equal(seen.length, 1)
  assert.equal((await group().deliveryHistory())[0].status, 'ambiguous')
  await assert.rejects(group().retry(seen[0]))
})

test('workflow subscriptions require an explicit grant and cannot collide with providers', async () => {
  const { group, fire } = fixture()
  await fire()
  const host = createIncidentHost(
    async () => [group()],
    async () => true
  )
  const seen: string[] = []
  const stop = await host.subscribe(
    filter,
    ({ assignmentId }) => seen.push(assignmentId),
    'deny'
  )
  await assert.rejects(host.subscribe(filter, () => {}, 'deny'))
  await host.pollWorkflows()
  assert.deepEqual(seen, [])
  assert.deepEqual(await group().deliveries(), [])
  await stop()
  const sinks = new IncidentSinks()
  assert.throws(() =>
    sinks.add({ id: 'pikku:workflow:deny', write: async () => {} }, {})
  )
})

test('multiple subscriptions receive independent assignments, even if a trigger drops its event', async () => {
  const { group, fire } = fixture()
  await fire()
  const host = createIncidentHost(
    async () => [group()],
    async () => false,
    async () => ({ since: 0, workflow })
  )
  const seen = new Set<string>()
  const stop = await host.subscribe(
    filter,
    () => {
      throw new Error('dropped')
    },
    'broken'
  )
  await host.subscribe(
    filter,
    ({ assignmentId }) => seen.add(assignmentId),
    'works'
  )
  await assert.rejects(host.pollWorkflows(), /Failed to poll 1/)
  assert.equal(seen.size, 1)
  await stop()
  await host.subscribe(
    filter,
    ({ assignmentId }) => seen.add(assignmentId),
    'broken'
  )
  await stop()
  await host.pollWorkflows()
  assert.equal(seen.size, 2)
  assert.equal((await group().deliveries()).length, 2)
})

test('a trigger cannot redirect queued or delivered work to a replacement workflow version', async () => {
  for (const delivered of [false, true]) {
    const { fire, group, boot, subscribe, grant } = fixture()
    await fire()
    const seen: string[] = []
    const host = await subscribe(({ assignmentId }) => seen.push(assignmentId))
    await host.pollWorkflows()
    const [id] = seen
    assert(id)
    let starts = 0
    const start: IncidentWorkflowStart = async (_, options) => {
      starts++
      assert.deepEqual(options.expectedWorkflow, workflow)
      return { runId: id }
    }
    if (delivered) await boot().handoff('restock', id, start)
    for (const replacement of [
      { ...workflow, graphHash: 'new' },
      { ...workflow, name: 'other' },
    ]) {
      grant(100, replacement)
      await assert.rejects(boot().handoff('restock', id, start), /denied/)
      await assert.rejects(boot().assignment('restock', id), /denied/)
    }
    await host.pollWorkflows()
    assert.deepEqual(seen, [id])
    assert.equal(starts, delivered ? 1 : 0)
    const [receipt] = await group().deliveryHistory()
    assert.equal(receipt.status, delivered ? 'delivered' : 'obsolete')
    assert.deepEqual(receipt.workflow, workflow)
    assert.equal((await group().inbox()).length, 1)
  }
})

test('the workflow grant must pin a version and still match after the lease is taken', async () => {
  const { fire, group } = fixture()
  await fire()
  const seen: string[] = []
  let approved = { ...workflow, graphHash: '' }
  const host = createIncidentHost(
    async () => [group()],
    async () => false,
    async () => {
      if ((await group().deliveries()).some((d) => d.status === 'leased'))
        approved = { ...workflow, graphHash: 'replacement' }
      return { since: 0, workflow: approved }
    }
  )
  await host.subscribe(
    filter,
    ({ assignmentId }) => seen.push(assignmentId),
    'restock'
  )
  await host.pollWorkflows()
  approved = { ...workflow, name: ' ' }
  await host.pollWorkflows()
  assert.deepEqual(seen, [])
  assert.deepEqual(await group().deliveries(), [])
  approved = workflow
  await host.pollWorkflows()
  assert.equal(seen.length, 1)
  let started = false
  await host.handoff('restock', seen[0], async () => {
    started = true
    return { runId: seen[0] }
  })
  assert.equal(started, false)
  assert.equal((await group().deliveryHistory())[0].status, 'retry')
  assert.equal((await group().inbox()).length, 1)
  await assert.rejects(host.assignment('restock', seen[0]), /denied/)
})

for (const change of ['revocation', 'tenant switch', 'same scope'] as const) {
  test(
    'direct response retries check the current grant and original tenant on ' +
      change,
    async () => {
      const { store, group, fire } = fixture()
      await fire()
      const [incident] = (await group().incidents.list()).items
      let tenant = 'shop'
      let allowed = true
      const host = createIncidentHost(
        async () => [group(tenant)],
        async (_, access, session) =>
          allowed &&
          access === 'incidents:respond' &&
          session.userId === 'owner'
      )
      const binding = await host.bind(group().context(), { userId: 'owner' })
      const save = store.compareAndSet.bind(store)
      let attempts = 0
      store.compareAndSet = async (...args) => {
        if (++attempts > 1) return save(...args)
        if (change === 'revocation') allowed = false
        if (change === 'tenant switch') tenant = 'other'
        return false
      }
      const before = await group().history()
      const result = binding.incidents.acknowledge(incident.id, {
        commandId: 'ack',
        principalId: 'caller',
        reason: 'Responding',
        expectedVersion: incident.version,
      })
      if (change === 'same scope') {
        assert.equal((await result).state, 'acknowledged')
        assert.equal(attempts, 2)
        assert.equal((await group().history()).at(-1)?.principalId, 'owner')
      } else {
        await assert.rejects(result, /denied/)
        assert.equal(attempts, 1)
        assert.deepEqual(await group().history(), before)
        assert.equal((await group().incidents.get(incident.id))?.state, 'open')
        assert.deepEqual(await group('other').history(), [])
      }
    }
  )
}

test('a direct issue command rechecks access after loading its snapshot', async () => {
  const { store, group, fire } = fixture()
  await fire()
  const [issue] = (await group().issues.list()).items
  let allowed = true
  const host = createIncidentHost(
    async () => [group()],
    async (_, access) => allowed && access === 'issues:manage'
  )
  const binding = await host.bind(group().context(), { userId: 'owner' })
  const read = store.read.bind(store)
  store.read = async (key) => {
    const snapshot = await read(key)
    allowed = false
    return snapshot
  }
  await assert.rejects(
    binding.issues.ignore(
      issue.id,
      {
        commandId: 'ignore',
        principalId: 'forged',
        reason: 'Being reviewed',
        expectedVersion: issue.version,
      },
      500
    ),
    /denied/
  )
  assert.equal(allowed, false)
  assert.deepEqual(await group().issues.get(issue.id), issue)
})

for (const resource of ['issues', 'incidents'] as const) {
  for (const method of ['list', 'get'] as const) {
    for (const change of [
      'revocation',
      'tenant switch',
      'same scope',
    ] as const) {
      test(`${resource}.${method} checks access after loading on ${change}`, async () => {
        const { store, group, fire } = fixture()
        await fire()
        const page = await group()[resource].list()
        let loaded = false
        const host = createIncidentHost(
          async () => [
            group(loaded && change === 'tenant switch' ? 'other' : 'shop'),
          ],
          async (_, access) =>
            access === `${resource}:read` &&
            !(loaded && change === 'revocation')
        )
        const binding = await host.bind(group().context(), { userId: 'owner' })
        const read = store.read.bind(store)
        store.read = async (key) => {
          const snapshot = await read(key)
          loaded = true
          return snapshot
        }
        const result =
          method === 'list'
            ? binding[resource].list()
            : binding[resource].get(page.items[0].id)
        if (change === 'same scope') {
          assert.deepEqual(
            await result,
            method === 'list' ? page : page.items[0]
          )
        } else {
          await assert.rejects(result, /Incident access denied/)
        }
        assert.equal(loaded, true)
      })
    }
  }
}
