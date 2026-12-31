import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { resetPikkuState } from '../../src/pikku-state.js'
import { deliveryFailure } from '../../src/wirings/messaging/failure.js'
import {
  createEmailProvider,
  createMessaging,
  wireMessaging,
  defineMessage,
  defineMessagingProvider,
  MessageNotSentError,
  MessageRouter,
  type MessageRecord,
  type MessagingConfiguration,
} from '../../src/wirings/messaging/index.js'

afterEach(() => resetPikkuState())

const notice = defineMessage({
  name: 'Notice',
  description: 'A notice',
  schema: z.object({ text: z.string() }),
  render: ({ text }) => ({ text }),
})

const configuration: MessagingConfiguration = {
  connections: [{ id: 'one', provider: 'mail', credentialId: 'default' }],
  destinations: [{ id: 'ops', connection: 'one', target: 'ops@example.com' }],
  routes: [{ id: 'all', message: 'notice', destinations: ['ops'] }],
}

/** Set while a provider should take a message and never answer: called when it has it. */
let neverAnswers: (() => void) | undefined

const setup = async (idempotent: boolean, answers: (Error | undefined)[]) => {
  const rows = new Map<string, MessageRecord & { revision: number }>()
  let now = 1000
  let allowed = true
  const router = new MessageRouter({
    scope: 'shop',
    now: () => now,
    authorize: async () => allowed,
    store: {
      read: async (scope, id) => rows.get(scope + id),
      async compareAndSet(scope, id, revision, record) {
        if ((rows.get(scope + id)?.revision ?? 0) !== revision) return false
        rows.set(scope + id, { ...record, revision: revision + 1 })
        return true
      },
      list: async () => [],
    },
  })
  wireMessaging({
    name: 'mail',
    adapter: defineMessagingProvider(
      { send: async () => {} },
      {
        idempotent,
        destination: (value) => value as string,
        render: ({ text }) => text,
        async deliver() {
          if (neverAnswers) {
            neverAnswers()
            return new Promise<never>(() => {})
          }
          const error = answers.shift()
          if (error) throw error
          return { reference: 'receipt' }
        },
      }
    ),
  })
  const messaging = createMessaging({
    messages: { notice },
    enqueue: router.sender('admin'),
  })
  await router.configure(messaging.catalog(), 'admin', configuration, 0)
  const { deliveryId } = await messaging.send(notice, { text: 'Hello' })
  return {
    router,
    deliveryId,
    row: rows.get('shop' + deliveryId)!,
    forbid: () => (allowed = false),
    permit: () => (allowed = true),
    async dispatch(without = false) {
      now += 100_000
      await router.dispatch(
        without
          ? { ...messaging.catalog(), definitions: new Map() }
          : messaging.catalog(),
        deliveryId
      )
    },
    async target() {
      return (await router.get('admin', deliveryId))!.targets[0]!
    },
  }
}

test('what an error says about a delivery', () => {
  const of = (extra: object, cause?: unknown) =>
    deliveryFailure(Object.assign(new Error('x', { cause }), extra))
  const cases: [object, string][] = [
    [{ status: 401 }, 'credential'],
    [{ status: 403 }, 'refused'],
    [{ statusCode: 429 }, 'rate-limited'],
    [{ response: { status: 422 } }, 'refused'],
    [{ $metadata: { httpStatusCode: 503 } }, 'unavailable'],
    [{ code: 'EAUTH', responseCode: 535 }, 'credential'],
    [{ code: 'EENVELOPE' }, 'recipient'],
    [{ name: 'TimeoutError' }, 'unreachable'],
    [{ code: 'toString' }, 'unknown'],
    [{}, 'unknown'],
  ]
  for (const [extra, reason] of cases)
    assert.deepEqual(of(extra), { reason, notSent: false })
  assert.equal(deliveryFailure('text').reason, 'unknown')
})

test('only the thrown error itself can say that nothing was sent', () => {
  // An attempt before the refused one, or another transport, may have got through.
  const refused = Object.assign(new Error('x'), { code: 'ECONNREFUSED' })
  assert.deepEqual(deliveryFailure(refused), {
    reason: 'unreachable',
    notSent: false,
  })
  const inner = new MessageNotSentError('recipient')
  assert.deepEqual(deliveryFailure(new Error('B', { cause: inner })), {
    reason: 'unknown',
    notSent: false,
  })
  assert.deepEqual(deliveryFailure(inner), {
    reason: 'recipient',
    notSent: true,
  })
  const wrote = new MessageNotSentError('key abc' as never)
  assert.equal(deliveryFailure(wrote).reason, 'unknown')
})

test('the built-in providers know that nothing was sent when they never got to it', async () => {
  const context = {
    scope: 'shop',
    deliveryId: 'one',
    connectionId: 'one',
    credentialId: 'default',
  }
  const service = { send: async () => ({}) }
  const missing = createEmailProvider(service, async () => {
    throw new Error('no such key')
  })
  const mail = createEmailProvider(service)
  const text = { text: 'Hello' }
  const failing: [() => Promise<unknown>, string][] = [
    [() => missing.deliver('a@example.com', text, context), 'credential'],
    [() => mail.deliver('nobody', text, context), 'recipient'],
    [() => mail.deliver('a@example.com', {}, context), 'refused'],
    [
      () =>
        mail.deliver('a@example.com', text, { ...context, credentialId: 'b' }),
      'credential',
    ],
  ]
  for (const [send, reason] of failing)
    await assert.rejects(send, (error) => {
      assert.deepEqual(deliveryFailure(error), { reason, notSent: true })
      return true
    })
})

test('a delivery keeps the reason, never what the provider wrote', async () => {
  const wrote = Object.assign(new Error('ops@example.com, key xyz'), {
    status: 401,
  })
  const { router, deliveryId, dispatch, target } = await setup(false, [wrote])
  await dispatch()
  const { status, reason, history } = await target()
  assert.deepEqual([status, reason], ['ambiguous', 'credential'])
  assert.equal(history.at(-1)!.reason, 'credential')
  assert.doesNotMatch(
    JSON.stringify(await router.get('admin', deliveryId)),
    // Not hex, which the ids in it are made of.
    /example\.com|xyz/
  )
})

test('a message that was certainly not sent can be sent again, without deduplication too', async () => {
  const { router, deliveryId, dispatch, target } = await setup(false, [
    new MessageNotSentError('credential'),
  ])
  await dispatch()
  const failed = await target()
  assert.deepEqual([failed.status, failed.reason], ['failed', 'credential'])
  await router.retry('admin', deliveryId, failed.id)
  assert.equal((await target()).reason, undefined)
  await dispatch()
  const { status, reason, history } = await target()
  assert.deepEqual([status, reason], ['delivered', undefined])
  // What went wrong before stays in the history.
  assert.deepEqual(
    history.filter((h) => h.reason).map((h) => h.status),
    ['failed']
  )
})

test('an unsure second attempt can still be reviewed', async () => {
  const { router, deliveryId, dispatch, target } = await setup(false, [
    new MessageNotSentError('unavailable'),
    new Error('lost'),
  ])
  await dispatch()
  await router.retry('admin', deliveryId, (await target()).id)
  await dispatch()
  const { id, status } = await target()
  assert.equal(status, 'ambiguous')
  await assert.rejects(router.retry('admin', deliveryId, id), /cannot/)
  await router.reconcile('admin', deliveryId, id, {
    outcome: 'accepted',
    evidenceId: 'seen',
  })
  assert.equal((await target()).status, 'delivered')
})

test('a provider that deduplicates tries again by itself, then says why it gave up', async () => {
  const { dispatch, target } = await setup(
    true,
    Array.from({ length: 5 }, () =>
      Object.assign(new Error('down'), { status: 503 })
    )
  )
  await dispatch()
  const first = await target()
  assert.deepEqual([first.status, first.reason], ['pending', 'unavailable'])
  for (let i = 0; i < 4; i++) await dispatch()
  const last = await target()
  assert.deepEqual([last.status, last.reason], ['failed', 'unavailable'])
})

test('a blocked delivery says what changed since it was sent', async () => {
  const removed = await setup(false, [])
  await removed.dispatch(true)
  assert.equal((await removed.target()).reason, 'message-removed')
  resetPikkuState()

  const denied = await setup(false, [])
  denied.forbid()
  await denied.dispatch()
  denied.permit()
  const { status, reason } = await denied.target()
  assert.deepEqual([status, reason], ['blocked', 'not-allowed'])
  resetPikkuState()

  for (const [change, why] of [
    [
      { destinations: [{ ...configuration.destinations[0]!, target: 'b' }] },
      'destination-changed',
    ],
    [{ routes: [] }, 'route-removed'],
  ] as const) {
    const moved = await setup(false, [])
    const providers = new Map([
      ['mail', { destination: (value: unknown) => value }],
    ])
    await moved.router.configure(
      { definitions: new Map([['notice', notice]]), providers } as never,
      'admin',
      { ...configuration, ...change } as MessagingConfiguration,
      1
    )
    await moved.dispatch()
    assert.equal((await moved.target()).reason, why)
    resetPikkuState()
  }
})

test('a refused connection is not proof, and a send nobody finished is unsure too', async () => {
  const refused = await setup(false, [
    Object.assign(new Error('x'), { code: 'ECONNREFUSED' }),
  ])
  await refused.dispatch()
  const first = await refused.target()
  assert.deepEqual([first.status, first.reason], ['ambiguous', 'unreachable'])
  resetPikkuState()

  const hangs = await setup(false, [])
  await new Promise<void>((taken) => {
    neverAnswers = taken
    void hangs.dispatch()
  })
  neverAnswers = undefined
  await hangs.dispatch()
  const { status, reason } = await hangs.target()
  assert.deepEqual([status, reason], ['ambiguous', 'interrupted'])
})

test('who else gets a message can change while it waits, but not this route itself', async () => {
  const b = { ...configuration.destinations[0]!, id: 'b', target: 'b' }
  const [route] = configuration.routes
  const [own] = route!.destinations
  const cases: [string, MessagingConfiguration['routes'], string][] = [
    ['another added', [{ ...route!, destinations: [own!, 'b'] }], 'delivered'],
    ['itself removed', [{ ...route!, destinations: ['b'] }], 'blocked'],
    [
      'a condition added',
      [{ ...route!, when: { field: 'text', equals: 'x' } }],
      'blocked',
    ],
    ['another route instead', [{ ...route!, id: 'other' }], 'blocked'],
  ]
  for (const [name, routes, status] of cases) {
    const waiting = await setup(false, [])
    const providers = new Map([
      ['mail', { destination: (value: unknown) => value }],
    ])
    await waiting.router.configure(
      { definitions: new Map([['notice', notice]]), providers } as never,
      'admin',
      {
        ...configuration,
        destinations: [...configuration.destinations, b],
        routes,
      },
      1
    )
    await waiting.dispatch()
    assert.equal((await waiting.target()).status, status, name)
    resetPikkuState()
  }
})

test('a message is sent by a worker of the version before, and the other way round', async () => {
  // The digest of the whole route is all the version before stores and compares.
  const whole = createHash('sha256')
    .update('{"destinations":["ops"],"id":"all","message":"notice"}')
    .digest('hex')
  const waiting = await setup(false, [])
  const stored = JSON.parse(waiting.row.value)
  assert.ok(stored.targets[0].routes.includes(whole))
  stored.targets[0].routes = [whole]
  waiting.row.value = JSON.stringify(stored)
  await waiting.dispatch()
  assert.equal((await waiting.target()).status, 'delivered')
})
