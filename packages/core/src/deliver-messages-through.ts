import type { MessageDeliveryService } from './services/message-delivery-service.js'

type Sender = { send: (...args: unknown[]) => unknown }
const isSender = (value: unknown): value is Sender =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Partial<Sender>).send === 'function'

/** The same sender, whose `send` hands the message to the service. */
const through = (
  service: MessageDeliveryService,
  provider: string,
  sender: Sender
): Sender => {
  const send = async (...args: unknown[]) => {
    const input = args.length > 1 ? args : args[0]
    const reference = (await service.deliver({ provider, input }))?.reference
    // The email service calls it a message id, every other provider a reference.
    return { reference, messageId: reference }
  }
  // Over an empty object: a frozen sender does not let a proxy change its `send`.
  return new Proxy({} as Sender, {
    has: (_, key) => key in sender,
    get(_, key) {
      if (key === 'send') return send
      const value = Reflect.get(sender, key, sender)
      return typeof value === 'function' ? value.bind(sender) : value
    },
  })
}

/**
 * The app's `messaging` with every way to send handed to the host's
 * `messageDeliveryService`, or as it is when the host injected none. For the
 * generated `pikkuServices` wrapper.
 */
export const deliverMessagesThrough = <M extends object | undefined>(
  service: MessageDeliveryService | undefined,
  messaging: M
): M => {
  if (!service || !messaging) return messaging
  const from = messaging as Record<string, unknown>
  const result = { ...from }
  // By name too: a class gives these as a getter or a method, which is no own key.
  for (const name of ['email', 'send', 'catalog', 'idempotent']) {
    if (name in from) result[name] = from[name]
  }
  for (const [name, value] of Object.entries(result)) {
    if (isSender(value)) result[name] = through(service, name, value)
    else if (typeof value === 'function') result[name] = value.bind(messaging)
  }
  return result as M
}
