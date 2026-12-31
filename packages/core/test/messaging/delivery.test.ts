import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { resetPikkuState, setSingletonServices } from '../../src/pikku-state.js'
import type { OutgoingMessage } from '../../src/services/index.js'
import { deliverMessagesThrough } from '../../src/deliver-messages-through.js'
import {
  createMessaging,
  createTextProvider,
  defineMessage,
  MessageRouter,
  wireMessaging,
  type MessageRecord,
} from '../../src/wirings/messaging/index.js'

afterEach(() => resetPikkuState())

const setup = (fails = false) => {
  const really: unknown[] = []
  const kept: OutgoingMessage[] = []
  const slack = createTextProvider({
    destination: (value: unknown) => {
      if (typeof value !== 'string' || !value.startsWith('C'))
        throw new Error('not a channel')
      return value
    },
    send: async (input: { to: string; text: string }) => {
      really.push(input)
      return { reference: 'real' }
    },
  })
  const service = {
    deliver: async (message: OutgoingMessage) => {
      if (fails) throw new Error('inbox is down')
      kept.push(message)
      return { reference: 'kept' }
    },
  }
  return { really, kept, slack, service }
}

test('without a service messaging is left as it is', () => {
  const messaging = { slack: setup().slack }
  assert.equal(deliverMessagesThrough(undefined, messaging), messaging)
  assert.equal(deliverMessagesThrough(setup().service, undefined), undefined)
})

test('a direct send goes to the service, whatever its sender is made of', async () => {
  const { service, slack, kept, really } = setup()
  class Mail {
    #sent = 0
    async send(_: unknown) {
      return { messageId: String(++this.#sent) }
    }
    count() {
      return this.#sent
    }
  }
  const mail = new Mail()
  class Messaging {
    slack = Object.freeze(slack)
    chat = { send: async (_to: string, _text: string) => ({}) }
    get email() {
      return mail
    }
    async send() {
      return this.chat ? 'routed' : ''
    }
  }
  const messaging = deliverMessagesThrough(service, new Messaging())
  assert.equal(
    (await messaging.slack.send({ to: 'C1', text: 'Hi' })).reference,
    'kept'
  )
  assert.equal((await messaging.email.send({ to: 'a@b.c' })).messageId, 'kept')
  await messaging.chat.send('C1', 'Hi')
  assert.deepEqual(kept, [
    { provider: 'slack', input: { to: 'C1', text: 'Hi' } },
    { provider: 'email', input: { to: 'a@b.c' } },
    { provider: 'chat', input: ['C1', 'Hi'] },
  ])
  assert.equal(messaging.email.count(), 0)
  assert.equal(messaging.slack.idempotent, false)
  assert.equal(await messaging.send(), 'routed')
  assert.deepEqual(really, [])
})

const route = async (fails: boolean, target: string, inject = true) => {
  const { service, slack, kept, really } = setup(fails)
  wireMessaging({ name: 'slack', adapter: slack })
  const rows = new Map<string, MessageRecord & { revision: number }>()
  const router = new MessageRouter({
    scope: 'shop',
    authorize: async () => true,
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
  const notice = defineMessage({
    name: 'Notice',
    description: 'A notice',
    schema: z.object({ text: z.string() }),
    render: ({ text }) => ({ text }),
  })
  const messaging = createMessaging({
    messages: { notice },
    enqueue: router.sender('app'),
  })
  await router.configure(
    messaging.catalog(),
    'app',
    {
      connections: [{ id: 'one', provider: 'slack', credentialId: 'default' }],
      destinations: [{ id: 'ops', connection: 'one', target }],
      routes: [{ id: 'all', message: 'notice', destinations: ['ops'] }],
    },
    0
  )
  setSingletonServices({
    messaging,
    ...(inject ? { messageDeliveryService: service } : {}),
  } as never)
  const { deliveryId } = await messaging.send(notice, { text: 'New order' })
  await router.dispatch(messaging.catalog(), deliveryId)
  const targets = (await router.get('app', deliveryId))!.targets
  return { kept, really, target: targets[0]! }
}

test('a routed message goes to the service, rendered and with its recipient', async () => {
  const { kept, really, target } = await route(false, 'C1')
  assert.deepEqual(kept, [
    {
      provider: 'slack',
      to: 'C1',
      content: { text: 'New order' },
      deliveryId: target.id,
    },
  ])
  assert.deepEqual([target.status, target.reference], ['delivered', 'kept'])
  assert.deepEqual(really, [])
})

test('when the service fails nothing goes out, and the delivery is failed', async () => {
  const { service, slack, really } = setup(true)
  const messaging = deliverMessagesThrough(service, { slack })
  await assert.rejects(
    messaging.slack.send({ to: 'C1', text: 'Hi' }),
    /inbox is down/
  )
  const routed = await route(true, 'C1')
  assert.equal(routed.target.status, 'failed')
  assert.deepEqual([...really, ...routed.really], [])
})

test('without a service the provider sends', async () => {
  const { really, target } = await route(false, 'C1', false)
  assert.deepEqual(really, [{ to: 'C1', text: 'New order' }])
  assert.equal(target.reference, 'real')
})
