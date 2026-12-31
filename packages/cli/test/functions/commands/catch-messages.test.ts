import { afterEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import type { CaughtMessage } from '@pikku/core/lifecycle'
import {
  createEmailProvider,
  createTextProvider,
  MessageNotSentError,
} from '@pikku/core/messaging'
import { pikkuState, resetPikkuState } from '@pikku/core/state'
import { catchMessages } from '../../../src/functions/commands/catch-messages.js'

const context = {
  scope: 'app',
  deliveryId: 'd1',
  connectionId: 'c',
  credentialId: 'default',
}

const setup = (
  take = async (_: CaughtMessage): Promise<{ reference?: string } | void> => ({
    reference: 'kept',
  })
) => {
  const real: unknown[] = []
  const kept: CaughtMessage[] = []
  const emailService = {
    send: async (input: unknown) => {
      real.push(input)
      return { messageId: 'real' }
    },
  }
  const slackConnector = {
    destination: (value: unknown) => {
      if (typeof value !== 'string' || !value.startsWith('C'))
        throw new Error('not a channel')
      return value
    },
    send: async (input: { to: string; text: string }) => {
      real.push(input)
      return { reference: 'real' }
    },
  }
  const email = createEmailProvider(emailService)
  const slack = createTextProvider(slackConnector)
  const providers = pikkuState(null, 'messaging', 'providers')
  providers.set('email', email)
  const { send } = email
  const catchServices = catchMessages(async (message) => {
    kept.push(message)
    return take(message)
  })
  providers.set('slack', slack)
  return { real, kept, emailService, email, send, slack, catchServices }
}

describe('catchMessages', () => {
  afterEach(() => resetPikkuState())

  test('a direct send is caught, also through a reference the app held before', async () => {
    const { email, slack, kept, real } = setup()
    const mail = { to: 'a@b.example', subject: 'Hi', text: 'Hello' }
    assert.equal((await email.send(mail)).messageId, 'kept')
    assert.equal(
      (await slack.send({ to: 'C1', text: 'Hello' })).reference,
      'kept'
    )
    assert.deepEqual(kept, [
      { provider: 'email', input: mail },
      { provider: 'slack', input: { to: 'C1', text: 'Hello' } },
    ])
    assert.deepEqual(real, [])
  })

  test('a routed send is caught with its rendered content and its recipient', async () => {
    const { slack, kept, real } = setup()
    const receipt = await slack.deliver('C1', { text: 'New order' }, context)
    assert.equal(receipt.reference, 'kept')
    assert.deepEqual(kept, [
      {
        provider: 'slack',
        to: 'C1',
        content: { text: 'New order' },
        deliveryId: 'd1',
      },
    ])
    assert.deepEqual(real, [])
  })

  test('a recipient the provider would refuse is refused, and not kept', async () => {
    const { slack, kept } = setup()
    await assert.rejects(
      slack.deliver('nowhere', { text: 'x' }, context),
      (error) =>
        error instanceof MessageNotSentError && error.reason === 'recipient'
    )
    assert.deepEqual(kept, [])
  })

  test('when it cannot be kept the send fails, and nothing goes out', async () => {
    const { email, slack, real } = setup(async () => {
      throw new Error('inbox is down')
    })
    await assert.rejects(
      email.send({ to: 'a@b.example', text: 'x' }),
      /inbox is down/
    )
    await assert.rejects(
      slack.deliver('C1', { text: 'x' }, context),
      (error) =>
        error instanceof MessageNotSentError && error.reason === 'unavailable'
    )
    assert.deepEqual(real, [])
  })

  test("the host's messaging.email is caught, and a provider in the service only once", async () => {
    const { emailService, slack, catchServices, kept, real } = setup()
    const send = async () => ({ deliveryId: 'x' })
    const messaging = { email: emailService, slack, send }
    catchServices(messaging)
    catchServices(undefined)
    await messaging.email.send({ to: 'a@b.example' })
    await messaging.slack.send({ to: 'C1', text: 'x' })
    assert.equal(messaging.send, send)
    assert.deepEqual(
      kept.map((message) => message.provider),
      ['email', 'slack']
    )
    assert.deepEqual(real, [])
  })

  test('a sender whose methods are on its class is caught', async () => {
    class Sender {
      #calls = 0
      async send(_: unknown) {
        return { messageId: String(++this.#calls) }
      }
    }
    const { catchServices } = setup()
    const messaging = { email: new Sender() }
    catchServices(messaging)
    assert.equal((await messaging.email.send({})).messageId, 'kept')
  })

  test('a send taken off its provider before the start is caught', async () => {
    const { send, kept, real } = setup()
    await send({ to: 'a@b.example', text: 'x' })
    assert.deepEqual(kept, [
      { provider: 'email', input: { to: 'a@b.example', text: 'x' } },
    ])
    assert.deepEqual(real, [])
  })

  test('a provider a hot reload makes anew is caught, though it is never registered', async () => {
    const { emailService, kept, real } = setup()
    const again = createEmailProvider(emailService)
    await again.send({ to: 'a@b.example', text: 'x' })
    await again.deliver('a@b.example', { text: 'y' }, context)
    await assert.rejects(
      again.deliver('nobody', { text: 'y' }, context),
      (error) =>
        error instanceof MessageNotSentError && error.reason === 'recipient'
    )
    assert.equal(kept.length, 2)
    assert.deepEqual(real, [])
  })

  test('every argument of a send is kept, and an email service behind a getter is caught', async () => {
    const { catchServices, kept } = setup()
    const chat = { send: async (_to: string, _text: string) => ({}) }
    const email = { send: async (_: unknown) => ({}) }
    class Messaging {
      chat = chat
      get email() {
        return email
      }
    }
    catchServices(new Messaging())
    await chat.send('C1', 'hello')
    await email.send({ to: 'a@b.example' })
    assert.deepEqual(kept, [
      { provider: 'chat', input: ['C1', 'hello'] },
      { provider: 'email', input: { to: 'a@b.example' } },
    ])
  })

  test('a sender that cannot be changed stops the start instead of sending', () => {
    const { catchServices } = setup()
    assert.throws(
      () => catchServices({ email: Object.freeze({ send: async () => ({}) }) }),
      /'email' cannot be changed/
    )
  })
})
