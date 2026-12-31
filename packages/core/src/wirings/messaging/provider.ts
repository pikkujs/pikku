import type { StandardSchemaV1 } from '@standard-schema/spec'
import type {
  EmailService,
  SendEmailInput,
  SendEmailResult,
} from '../../services/email-service.js'
import type { Safe } from '../../classification/secret-value.js'
import {
  assertPlain,
  renderText,
  type MessageDefinition,
  type MessageContent,
} from './message.js'
import { beforeSending, MessageNotSentError } from './failure.js'
import { pikkuState } from '../../pikku-state.js'

/** Routing and credential identifiers for one delivery attempt. */
export interface DeliveryContext {
  /** Application partition that owns the route. */
  readonly scope: string
  /** Stable identifier for this delivery. */
  readonly deliveryId: string
  /** Connection selected by the route. */
  readonly connectionId: string
  /** Reference used to resolve credentials for that connection. */
  readonly credentialId: string
}

export interface MessagingProvider<Destination, Content> {
  readonly idempotent: boolean
  destination(input: unknown): Destination
  render(message: MessageContent): Content
  /** Throw a `MessageNotSentError` when it is certain that nothing was sent. */
  deliver(
    destination: Destination,
    content: Content,
    context: DeliveryContext
  ): Promise<{ reference?: string }>
}

export function defineMessagingProvider<
  Direct extends { send: (...args: never[]) => unknown },
  Destination,
  Content,
>(direct: Direct, adapter: MessagingProvider<Destination, Content>) {
  const renderers = new Map<MessageDefinition, (data: any) => Content>()
  // Asked on each call: a hot reload makes providers `pikku dev` never sees, and
  // an app may hold `send` alone.
  const intercept = () => pikkuState(null, 'messaging', 'intercept')
  const provider = {
    send: ((...args: never[]) => {
      const caught = intercept()
      return caught ? caught(self, 'send', args) : direct.send(...args)
    }) as Direct['send'],
    register<S extends StandardSchemaV1>(
      message: MessageDefinition<S>,
      render: (data: StandardSchemaV1.InferOutput<S>) => Content
    ) {
      if (renderers.has(message)) throw new Error('Duplicate message renderer')
      renderers.set(message, render)
    },
    idempotent: adapter.idempotent,
    destination: (input: unknown) => adapter.destination(input),
    content(message: MessageDefinition, data: unknown) {
      const override = renderers.get(message)
      const content = override
        ? override(data)
        : adapter.render(message.render(data))
      assertPlain(content)
      return content
    },
    async deliver(target: unknown, content: Content, context: DeliveryContext) {
      const to = await beforeSending('recipient', () =>
        adapter.destination(target)
      )
      const caught = intercept()
      return caught
        ? caught(self, 'deliver', [to, content, context])
        : adapter.deliver(to, content, context)
    },
  }
  const self: object = provider
  return provider
}

/** What a routed email says; the route supplies who it goes to. */
export type EmailContent = Pick<SendEmailInput, 'subject' | 'text' | 'html'>

export function createEmailProvider(
  service: EmailService,
  resolve?: (context: DeliveryContext) => Promise<EmailService>
) {
  const direct = {
    send: <T extends SendEmailInput>(
      input: Safe<T>
    ): Promise<SendEmailResult> => service.send<T>(input),
  }
  return defineMessagingProvider<typeof direct, string, EmailContent>(direct, {
    idempotent: false,
    destination(value) {
      if (typeof value !== 'string' || !/^[^\s,;<>@]+@[^\s,;<>@]+$/.test(value))
        throw new Error('Expected one email recipient')
      return value
    },
    render(content) {
      const { title, ...body } = content
      return { subject: title ?? 'Notification', text: renderText(body) }
    },
    async deliver(to, body, context) {
      if (!resolve && context.credentialId !== 'default')
        throw new MessageNotSentError('credential', 'Unknown email connection')
      const transport = resolve
        ? await beforeSending('credential', () => resolve(context))
        : service
      const { subject } = body
      if (body.html === undefined && body.text === undefined)
        throw new MessageNotSentError('refused', 'Missing email body')
      if (subject && /[\r\n]/.test(subject))
        throw new MessageNotSentError('refused', 'Invalid subject')
      // Reconstruct each variant. Never spread a renderer into the transport envelope.
      const result =
        body.html !== undefined
          ? await transport.send({
              to,
              subject,
              html: body.html,
              text: body.text,
            })
          : await transport.send({ to, subject, text: body.text! })
      return { reference: result.messageId }
    },
  })
}

/** One authenticated connector per credential binding. */
export interface TextConnector<Destination> {
  destination(value: unknown): Destination
  send(input: { to: Destination; text: string }): Promise<{ reference: string }>
}

export function createTextProvider<Destination>(
  connector: TextConnector<Destination>,
  resolve?: (context: DeliveryContext) => Promise<TextConnector<Destination>>
) {
  return defineMessagingProvider<
    typeof connector,
    Destination,
    { text: string }
  >(connector, {
    idempotent: false,
    destination: (value) => connector.destination(value),
    render: (message) => ({ text: renderText(message) }),
    async deliver(to, { text }, context) {
      if (!resolve && context.credentialId !== 'default')
        throw new MessageNotSentError(
          'credential',
          'Missing messaging credential resolver'
        )
      const client = resolve
        ? await beforeSending('credential', () => resolve(context))
        : connector
      return client.send({ to, text })
    },
  })
}
