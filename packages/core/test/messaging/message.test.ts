import { createIncidentMessageSink } from '../../src/incidents/message-sink.js'
import { test } from 'node:test'
import { resetPikkuState } from '../../src/pikku-state.js'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { createSecretValue } from '../../src/classification/secret-value.js'
import { TemplateEmailService } from '../../src/services/template-email-service.js'
import {
  createMessaging,
  createTextProvider,
  wireMessaging,
  createEmailProvider,
  defineMessage,
  renderText,
} from '../../src/wirings/messaging/index.js'

type Ref = { name: 'incident'; data: { count: number } }
const incident = defineMessage({
  name: 'Incident declared',
  description: 'An operation failed',
  schema: z.object({ count: z.number(), error: z.string() }),
  render: ({ count, error }) => ({
    title: 'Attention',
    text: String(count),
    error,
    actions: [{ label: 'Details', url: 'https://example.org' }],
  }),
})
const sent: unknown[] = []
const provider = createEmailProvider(
  new TemplateEmailService<Ref>({
    render: ({ data }) => ({
      subject: 'Incident',
      html: '<p>Failure</p>',
      text: String(data.count),
    }),
    delegate: {
      async send(input) {
        sent.push(input)
        return { messageId: 'ref' }
      },
    },
  })
)
const messaging = createMessaging({
  messages: { incident },
  enqueue: async ({ providers }, id) => {
    assert.equal(providers.get('email'), provider)
    return { deliveryId: id }
  },
})

test('native templates retain type safety, managed messages validate and isolate addressing', async (t) => {
  t.after(() => resetPikkuState())
  const email = wireMessaging({ name: 'email', adapter: provider })
  assert.equal(messaging.catalog().providers.get('email'), email)
  if (false) {
    // @ts-expect-error registration belongs to wireMessaging
    messaging.add('email', provider)
    await email.send({
      to: 'x',
      // @ts-expect-error missing template
      template: { name: 'bad', data: { count: 1 } },
    })
    await email.send({
      to: 'x',
      // @ts-expect-error wrong template field type
      template: { name: 'incident', data: { count: 'a' } },
    })
    // @ts-expect-error missing message field
    await messaging.send(incident, { count: 3 })
    const unsafe = {
      count: 1,
      error: 'error',
      additional: createSecretValue('hidden'),
    }
    // @ts-expect-error secret in an extra field
    await messaging.send(incident, unsafe)
    // @ts-expect-error unknown provider
    await messaging.sms.send({})
    email.register(incident, () => ({
      // @ts-expect-error invalid renderer template
      template: { name: 'bad', data: { count: 1 } },
    }))
  }
  const result = await email.send({
    to: 'a@b.test',
    template: { name: 'incident', data: { count: 1 } },
  })
  assert.equal(result.messageId, 'ref')
  const input = { count: 2, error: 'Unavailable' }
  assert.equal((await messaging.send(incident, input)).deliveryId, 'incident')
  await assert.rejects(
    messaging.send(incident, {} as never),
    /Invalid message data/
  )
  await assert.rejects(
    messaging.send(incident, {
      ...input,
      extra: createSecretValue('hidden'),
    } as never),
    /Unsafe/
  )
  const body = email.content(incident, input)
  assert.deepEqual(body, {
    subject: 'Attention',
    text: '2\n\nUnavailable\n\nDetails — https://example.org',
  })
  const ctx = {
    scope: 'shop',
    connectionId: 'primary',
    credentialId: 'default',
    deliveryId: 'test',
  }
  await provider.deliver(
    'ops@example.org',
    Object.assign(body, { to: 'rogue', cc: 'rogue', bcc: 'rogue' }),
    ctx
  )
  assert.deepEqual(sent[1], {
    to: 'ops@example.org',
    subject: 'Attention',
    text: body.text,
  })
  email.register(incident, ({ count }) => ({
    template: { name: 'incident', data: { count } },
  }))
  await provider.deliver(
    'ops@example.org',
    provider.content(incident, input),
    ctx
  )
  assert.equal((sent[2] as { text: string }).text, '2')
  assert.throws(() =>
    renderText({
      text: 'bad',
      actions: [{ label: 'x', url: 'javascript:foo' }],
    })
  )
  await assert.rejects(
    createMessaging({ messages: { incident } }).send(incident, input),
    /not configured/
  )
})

test('text connectors preserve typed addressing and resolve the scoped transport at delivery', async () => {
  const calls: unknown[] = []
  const client = {
    destination(value: unknown) {
      if (typeof value !== 'string') throw new Error('Invalid channel')
      return value
    },
    async send(input: { to: string; text: string }) {
      calls.push(input)
      return { reference: 'receipt' }
    },
  }
  const context = {
    scope: 'shop',
    connectionId: 'chat',
    credentialId: 'rotated',
    deliveryId: 'alert',
  }
  const direct = createTextProvider(client)
  if (false) {
    // @ts-expect-error a channel is a string
    await direct.send({ to: 123, text: 'test' })
  }
  await assert.rejects(
    direct.deliver('ops', { text: 'hello' }, context),
    /resolver/
  )
  const chat = createTextProvider(client, async (grant) => {
    assert.deepEqual(grant, context)
    return client
  })
  const body = chat.content(incident, { count: 3, error: 'Timeout' })
  assert.match(body.text, /Timeout/)
  chat.register(incident, () => ({ text: 'status', to: 'other' }))
  await chat.deliver('ops', chat.content(incident, {}), context)
  assert.deepEqual(calls, [{ to: 'ops', text: 'status' }])
})

test('incident handoff never assumes custom senders deduplicate', () => {
  const sink = createIncidentMessageSink({
    id: 'alert',
    messaging,
    message: incident,
    data: () => ({ count: 1, error: 'timeout' }),
  })
  assert.equal(sink.idempotent, false)
})
