import { test, afterEach } from 'node:test'
import { resetPikkuState } from '../../src/pikku-state.js'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { getErrorResponse } from '../../src/errors/error-handler.js'
import { PikkuError } from '../../src/errors/index.js'
import {
  createMessaging,
  wireMessaging,
  createMessagingHost,
  createTextProvider,
  defineMessage,
  MessageRouter,
  type MessageRecord,
} from '../../src/wirings/messaging/index.js'

const notice = defineMessage({
  name: 'Notice',
  description: 'A notice',
  schema: z.object({ text: z.string() }),
  render: ({ text }) => ({ text }),
})

afterEach(() => resetPikkuState())

const setup = () => {
  const rows = new Map<string, MessageRecord & { revision: number }>()
  const router = new MessageRouter({
    scope: 'shop',
    authorize: async ({ principalId }) => principalId === 'admin',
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
    name: 'chat',
    adapter: createTextProvider({
      destination(value) {
        if (typeof value !== 'string') throw new Error('Invalid channel')
        return value
      },
      send: async () => ({ reference: 'receipt' }),
    }),
  })
  const build = (principalId: string) =>
    createMessaging({
      messages: { notice },
      enqueue: router.sender(principalId),
    })
  const host = createMessagingHost({
    catalog: build('admin').catalog(),
    resolve: async () => router,
    partitions: () => [router],
  })
  return { host, build }
}

const configuration = (target: unknown = 'ops') => ({
  connections: [{ id: 'one', provider: 'chat', credentialId: 'default' }],
  destinations: [{ id: 'ops', connection: 'one', target }],
  routes: [{ id: 'all', message: 'notice', destinations: ['ops'] }],
})

test('the messaging host answers a caller mistake with its own status', async () => {
  const { host } = setup()
  const admin = await host.bind({ userId: 'admin' })
  const guest = await host.bind({ userId: 'guest' })
  const update = (target?: unknown) => ({
    configuration: configuration(target),
    expectedRevision: 0,
  })
  const send = (over: object) =>
    admin.send({
      message: 'notice',
      data: { text: 'a' },
      idempotencyKey: 'key',
      ...over,
    })
  const status = async (run: Promise<unknown>) =>
    run.then(
      () => 200,
      (error) => getErrorResponse(error)?.status
    )
  assert.equal(await status(host.bind({})), 403)
  assert.equal(await status(guest.messages()), 403)
  assert.equal(await status(guest.deliveries()), 403)
  assert.equal(await status(admin.configure(update(7))), 400)
  assert.equal(await status(admin.configure(update())), 200)
  assert.equal(await status(admin.configure(update())), 409)
  assert.equal(await status(send({})), 200)
  assert.equal(await status(send({ data: { text: 'b' } })), 409)
  assert.equal(await status(send({ data: { text: 1 } })), 400)
  assert.equal(await status(send({ message: 'other' })), 400)
  assert.equal(await status(send({ idempotencyKey: '' })), 400)
  assert.equal(
    await status(
      send({ data: { text: 'x'.repeat(300_000) }, idempotencyKey: 'big' })
    ),
    413
  )
  assert.equal(await status(admin.delivery('nope')), 400)
  assert.equal(await status(admin.retry('a'.repeat(64), 'target')), 404)
})

test('a failed send in application code never answers the visitor with a 4xx', async () => {
  const { host, build } = setup()
  await (
    await host.bind({ userId: 'admin' })
  ).configure({ configuration: configuration(), expectedRevision: 0 })
  for (const attempt of [
    () => build('admin').send(notice, { text: 1 } as never),
    () => build('guest').send(notice, { text: 'a' }),
  ])
    await assert.rejects(attempt, (error) => !(error instanceof PikkuError))
})
