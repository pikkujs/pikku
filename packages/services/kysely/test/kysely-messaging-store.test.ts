import {
  createIncidentMessageSink,
  IncidentManager,
  MemoryIncidentStore,
  IncidentSinks,
} from '@pikku/core/incidents'
import { setTestMessagingProviders } from '@pikku/test'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createMessaging,
  createEmailProvider,
  createMessagingHost,
  defineMessagingProvider,
  MessageRouter,
  defineMessage,
  type MessagingConfiguration,
} from '@pikku/core/messaging'
import { z } from 'zod'
import { KyselyMessagingStore } from '../src/kysely-messaging-store.js'
import { applyPikkuSchemas, messagingSchema } from '../src/schema/index.js'
import { pgliteDb } from './incident-db.js'

test('durable messaging isolates scopes, deduplicates sends and renews authority on each recipient', async (t) => {
  const db = pgliteDb()
  t.after(() => db.destroy())
  await applyPikkuSchemas(db, [messagingSchema])
  let now = 1000
  let allowed = true
  const calls: string[] = []
  const ids: string[] = []
  const incident = defineMessage({
    name: 'Incident',
    description: 'Status change',
    schema: z.object({ severity: z.string() }),
    render: ({ severity }) => ({ text: severity }),
  })
  const adapter = (idempotent: boolean) =>
    defineMessagingProvider(
      { send: async () => {} },
      {
        idempotent,
        destination(input) {
          if (typeof input !== 'string') throw new Error('recipient')
          return input
        },
        render: (message) => message.text,
        async deliver(target, _content, context) {
          calls.push(target)
          ids.push(context.deliveryId)
          if (calls.length === 1 || !idempotent) throw new Error('timeout')
          return { reference: 'receipt' }
        },
      }
    )
  setTestMessagingProviders(t, { chat: adapter(true), sms: adapter(false) })
  const start = (scope = 'shop') => {
    const router = new MessageRouter({
      store: new KyselyMessagingStore(db),
      scope,
      now: () => now,
      authorize: async ({ principalId, access }) =>
        principalId === 'admin' ||
        (allowed && principalId === 'system' && access === 'send'),
    })
    const messaging = createMessaging({
      messages: { incident },
      enqueue: router.sender('system'),
    })
    return { router, messaging, catalog: messaging.catalog() }
  }
  const { router, messaging, catalog } = start()
  const config: MessagingConfiguration = {
    connections: [
      { id: 'one', provider: 'chat', credentialId: 'credential' },
      { id: 'two', provider: 'sms', credentialId: 'other' },
    ],
    destinations: [
      { id: 'ops', connection: 'one', target: 'operations' },
      { id: 'phone', connection: 'two', target: 'number' },
    ],
    routes: [
      { id: 'all', message: 'incident', destinations: ['ops'] },
      {
        id: 'critical',
        message: 'incident',
        destinations: ['phone', 'ops'],
        when: { field: 'severity', equals: 'critical' },
      },
    ],
  }
  await assert.rejects(router.configure(catalog, 'system', config, 0), /denied/)
  await router.configure(catalog, 'admin', config, 0)
  await assert.rejects(
    router.configure(catalog, 'admin', config, 0),
    /conflict/
  )
  const send = () =>
    messaging.send(
      incident,
      { severity: 'critical' },
      { idempotencyKey: 'alert-1' }
    )
  const [a, b] = await Promise.all([send(), send()])
  assert.equal(a.deliveryId, b.deliveryId)
  const id = a.deliveryId
  await assert.rejects(
    messaging.send(
      incident,
      { severity: 'low' },
      { idempotencyKey: 'alert-1' }
    ),
    /Conflicting/
  )
  await assert.rejects(
    messaging.send(incident, { severity: 'low' }, { destination: 'phone' }),
    /denied/
  )
  assert.equal(await start('Shop').router.get('admin', id), undefined)
  await assert.rejects(router.get('system', id), /denied/)
  const worker = async () => {
    const { router, catalog } = start()
    await router.dispatch(catalog, id)
  }
  await Promise.all([worker(), worker(), worker()])
  assert.deepEqual(calls, ['operations', 'number'])
  assert.deepEqual(await router.due(), [])
  now += 5000
  assert.deepEqual(await router.due(), [id])
  await Promise.all([worker(), worker()])
  assert.equal(ids[0], ids[2])
  const receipt = await router.get('admin', id)
  assert.deepEqual(
    receipt?.targets.map((t) => t.status),
    ['delivered', 'ambiguous']
  )
  assert.ok(!JSON.stringify(receipt).includes('credential'))
  await assert.rejects(
    router.retry('admin', id, receipt!.targets[1]!.id),
    /cannot/
  )
  const phone = receipt!.targets[1]!.id
  const refusal = { outcome: 'rejected' as const, evidenceId: 'refusal-1' }
  await assert.rejects(router.reconcile('system', id, phone, refusal), /denied/)
  await assert.rejects(
    router.reconcile('admin', id, receipt!.targets[0]!.id, refusal),
    /ambiguous/
  )
  await assert.rejects(
    router.reconcile('admin', id, phone, { ...refusal, evidenceId: '' })
  )
  await router.reconcile('admin', id, phone, refusal)
  await start().router.reconcile('admin', id, phone, refusal)
  const reviewed = await router.get('admin', id)
  assert.deepEqual(
    reviewed?.targets.map((t) => t.status),
    ['delivered', 'rejected']
  )
  assert.equal(reviewed?.targets[1]?.history.at(-1)?.principalId, 'admin')
  assert.equal(
    reviewed?.targets[1]?.history.length,
    receipt!.targets[1]!.history.length + 1
  )
  assert.ok(!JSON.stringify(reviewed).includes(refusal.evidenceId))
  await assert.rejects(router.retry('admin', id, phone), /cannot/)
  await assert.rejects(
    router.reconcile('admin', id, phone, { ...refusal, outcome: 'accepted' }),
    /conflict/
  )
  assert.deepEqual(await router.due(), [])
  const pending = await messaging.send(incident, { severity: 'low' })
  allowed = false
  await router.dispatch(catalog, pending.deliveryId)
  allowed = true
  assert.equal(
    (await router.get('admin', pending.deliveryId))?.targets[0]?.status,
    'blocked'
  )
  const stale = await messaging.send(incident, { severity: 'low' })
  config.destinations[0]!.target = 'redirected'
  await router.configure(catalog, 'admin', config, 1)
  await router.dispatch(catalog, stale.deliveryId)
  assert.equal(
    (await router.get('admin', stale.deliveryId))?.targets[0]?.status,
    'blocked'
  )
  assert.equal(calls.length, 3)
  assert.equal((await router.list('admin')).length, 3)

  const host = createMessagingHost({
    catalog,
    resolve: async () => router,
    partitions: () => [router],
  })
  const sender = await host.bind({ userId: 'system' })
  await assert.rejects(sender.messages(), /denied/)
  await assert.rejects(
    sender.send({
      message: 'incident',
      data: { severity: 'critical' },
      idempotencyKey: '',
    }),
    /idempotency/
  )
  const queued = await sender.send({
    message: 'incident',
    data: { severity: 'critical' },
    idempotencyKey: 'alert-2',
  })
  await host.flush()
  assert.deepEqual(calls.slice(3), ['redirected', 'number'])
  assert.deepEqual(
    (await router.get('admin', queued.deliveryId))?.targets.map(
      (t) => t.status
    ),
    ['delivered', 'ambiguous']
  )
  assert.deepEqual(await router.due(), [])
})

test('incident handoff is durable and a lost email receipt cannot trigger a duplicate send', async (t) => {
  const db = pgliteDb()
  t.after(() => db.destroy())
  await applyPikkuSchemas(db, [messagingSchema])
  const store = new KyselyMessagingStore(db)
  let time = 1000
  const router = new MessageRouter({
    store,
    scope: 'stage',
    authorize: async () => true,
    now: () => time,
  })
  const notice = defineMessage({
    name: 'Notice',
    description: 'HTTP failure',
    schema: z.object({ subject: z.string() }),
    render: ({ subject }) => ({
      title: 'Attention',
      text: subject,
      error: 'HTTP server error',
    }),
  })
  const sends: unknown[] = []
  setTestMessagingProviders(t, {
    email: createEmailProvider({
      async send(input) {
        sends.push(input)
        return { messageId: 'sent' }
      },
    }),
  })
  const messaging = createMessaging({
    messages: { notice },
    enqueue: router.sender('worker'),
  })
  const catalog = messaging.catalog()
  await router.configure(
    catalog,
    'admin',
    {
      connections: [
        { id: 'connection', provider: 'email', credentialId: 'default' },
      ],
      destinations: [
        { id: 'ops', connection: 'connection', target: 'ops@example.org' },
      ],
      routes: [{ id: 'alerts', message: 'notice', destinations: ['ops'] }],
    },
    0
  )
  const sinks = new IncidentSinks()
  sinks.add(
    createIncidentMessageSink({
      id: 'alerts',
      messaging,
      message: notice,
      data: ({ subject }) => ({ subject }),
    }),
    { 'runtime.degraded': ['incident.declared'] }
  )
  const manager = new IncidentManager(new MemoryIncidentStore(), {
    scope: { organizationId: 'org', projectId: 'shop', stageId: 'prod' },
    subject: 'checkout',
    policyVersion: '1',
    policies: {
      errors: {
        name: 'Checkout',
        description: 'Repeated faults',
        rules: [
          {
            id: 'burst',
            when: { errors: 2, within: '30s' },
            action: 'incident',
            severity: 'high',
          },
        ],
      },
    },
    sinks,
    now: () => time,
  })
  for (const id of ['one', 'two'])
    await manager.issues.report({
      operationId: id,
      eventId: id,
      at: time,
      outcome: 'fault',
    })
  const [delivery] = await manager.deliveries()
  assert.ok(delivery)
  assert.equal(sinks.resolve('alerts', delivery.event)?.idempotent, true)
  await manager.flush()
  await sinks
    .resolve('alerts', delivery.event)!
    .write(delivery.event, delivery.id)
  const pending = await router.due()
  assert.equal(pending.length, 1)
  assert.equal(sends.length, 0)
  const outage = new MessageRouter({
    store,
    scope: 'stage',
    now: () => time,
    authorize: async () => {
      throw new Error('grant store unavailable')
    },
  })
  await assert.rejects(outage.dispatch(catalog, pending[0]!), /grant store/)
  assert.equal(sends.length, 0)
  assert.equal(
    (await router.get('admin', pending[0]!))?.targets[0]?.attempts,
    0
  )
  time += 61000
  assert.deepEqual(await router.due(), pending)
  const cas = store.compareAndSet.bind(store)
  store.compareAndSet = async (...args) => {
    if (sends.length) throw new Error('worker lost its database after sending')
    return cas(...args)
  }
  await assert.rejects(router.dispatch(catalog, pending[0]!), /lost/)
  time += 61000
  let allowed = false
  const next = new MessageRouter({
    store: new KyselyMessagingStore(db),
    scope: 'stage',
    authorize: async ({ principalId, access, destination, message }) =>
      access !== 'reconcile' ||
      (principalId === 'reviewer' &&
        (!destination ||
          (allowed && destination === 'ops' && message === 'notice'))),
    now: () => time,
  })
  const host = createMessagingHost({
    catalog,
    resolve: async (session) => (session.orgId === 'shop' ? next : undefined),
    partitions: () => [next],
  })
  const session = { userId: 'viewer', orgId: 'shop' }
  assert.equal(await host.authorize('read', {}), false)
  await assert.rejects(host.bind({ ...session, orgId: 'other' }), /denied/)
  const viewer = await host.bind(session)
  assert.deepEqual(await viewer.messages(), [
    { id: 'notice', name: 'Notice', description: 'HTTP failure' },
  ])
  assert.deepEqual(await viewer.providers(), [
    { id: 'email', idempotent: false },
  ])
  await host.flush()
  const receipts = await viewer.deliveries()
  assert.equal(receipts.length, 1)
  assert.doesNotMatch(
    JSON.stringify(receipts),
    /ops@example|HTTP server error|checkout/
  )
  assert.equal((await viewer.delivery(pending[0]!))?.principalId, 'worker')
  assert.equal(
    (await next.get('admin', pending[0]!))?.targets[0]?.status,
    'ambiguous'
  )
  const targetId = receipts[0]!.targets[0]!.id
  const proof = { outcome: 'accepted' as const, evidenceId: 'ticket-2' }
  const reviewer = await host.bind({ ...session, userId: 'reviewer' })
  await assert.rejects(viewer.reconcile(pending[0]!, targetId, proof), /denied/)
  await assert.rejects(
    reviewer.reconcile(pending[0]!, targetId, proof),
    /denied/
  )
  allowed = true
  const verdicts = await Promise.allSettled([
    reviewer.reconcile(pending[0]!, targetId, proof),
    reviewer.reconcile(pending[0]!, targetId, {
      ...proof,
      outcome: 'rejected',
    }),
  ])
  assert.equal(verdicts.filter((r) => r.status === 'fulfilled').length, 1)
  const target = (await viewer.delivery(pending[0]!))!.targets[0]!
  assert.equal(
    target.status,
    verdicts[0].status === 'fulfilled' ? 'delivered' : 'rejected'
  )
  assert.equal(target.attempts, 1)
  assert.ok(
    !(await store.read('stage', pending[0]!))!.value.includes(proof.evidenceId)
  )
  allowed = false
  await assert.rejects(
    reviewer.reconcile(pending[0]!, targetId, proof),
    /denied/
  )
  assert.equal(
    target.history.filter((h) => h.principalId === 'reviewer').length,
    1
  )
  await host.flush()
  assert.deepEqual(sends, [
    {
      to: 'ops@example.org',
      subject: 'Attention',
      text: 'checkout\n\nHTTP server error',
    },
  ])
  assert.deepEqual(await next.due(), [])
})
