import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { resetPikkuState } from '../../src/pikku-state.js'
import { deliveryFailure } from '../../src/wirings/messaging/failure.js'
import {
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
  const maybe = (reason: string) => ({ reason, notSent: false })
  assert.deepEqual(of({ status: 401 }), maybe('credential'))
  assert.deepEqual(of({ statusCode: 429 }), maybe('rate-limited'))
  assert.deepEqual(of({ status: 422 }), maybe('refused'))
  assert.deepEqual(
    of({ $metadata: { httpStatusCode: 503 } }),
    maybe('unavailable')
  )
  assert.deepEqual(of({ name: 'TimeoutError' }), maybe('unreachable'))
  assert.deepEqual(of({}), maybe('unknown'))
  assert.deepEqual(deliveryFailure('text'), maybe('unknown'))
  // Never connected, so nothing left.
  const refused = Object.assign(new Error('x'), { code: 'ECONNREFUSED' })
  assert.deepEqual(of({}, refused), { reason: 'unreachable', notSent: true })
  assert.deepEqual(of({}, new MessageNotSentError('recipient')), {
    reason: 'recipient',
    notSent: true,
  })
})

test('a delivery keeps the reason, never what the provider wrote', async () => {
  const wrote = Object.assign(new Error('ops@example.com, key abc'), {
    status: 401,
  })
  const { router, deliveryId, dispatch, target } = await setup(false, [wrote])
  await dispatch()
  const { status, reason, history } = await target()
  assert.deepEqual([status, reason], ['ambiguous', 'credential'])
  assert.equal(history.at(-1)!.reason, 'credential')
  assert.doesNotMatch(
    JSON.stringify(await router.get('admin', deliveryId)),
    /example\.com|abc/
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
