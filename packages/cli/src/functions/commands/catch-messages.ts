import type { CatchMessage, CaughtMessage } from '@pikku/core/lifecycle'
import {
  MessageNotSentError,
  type OutboundAdapter,
} from '@pikku/core/messaging'
import { pikkuState } from '@pikku/core/state'

type Call = (...args: unknown[]) => unknown

const replace = (name: string, target: object, method: string, value: Call) => {
  try {
    Object.defineProperty(target, method, {
      value,
      configurable: true,
      enumerable: true,
      writable: true,
    })
  } catch (cause) {
    throw new Error(
      `Messaging provider '${name}' cannot be changed (is it frozen?), so its messages could not be caught and would be sent.`,
      { cause }
    )
  }
}

/**
 * Hands every message the app sends to `catchMessage` instead of its provider.
 *
 * Providers built with `defineMessagingProvider` ask for the interceptor on
 * each call, so one that a hot reload makes anew is caught too. Any other
 * sender is changed in place, and one that cannot be changed throws here rather
 * than sending for real.
 *
 * Replies in a conversation are not caught: they answer whoever just wrote to
 * this server, through the inbound adapter and not a provider.
 *
 * @returns Catches the senders of the app's `messaging` service, such as the
 * host's `messaging.email`, which is not a registered provider.
 */
// knowledge: decisions/a-message-is-caught-at-the-provider-in-dev.md
export function catchMessages(catchMessage: CatchMessage) {
  const providers = pikkuState(null, 'messaging', 'providers')
  const caught = new WeakSet<object>()

  const hand = async (message: CaughtMessage) => {
    const reference = (await catchMessage(message))?.reference
    // The email service calls it a message id, every other provider a reference.
    return { reference, messageId: reference }
  }
  const handDirect = (provider: string, args: unknown[]) =>
    hand({ provider, input: args.length > 1 ? args : args[0] })
  const handRouted = async (
    provider: string,
    [to, content, context]: unknown[]
  ) => {
    const { deliveryId } = context as { deliveryId: string }
    try {
      return await hand({ provider, to, content, deliveryId })
    } catch (cause) {
      // Nothing leaves this process, so a failure here is never ambiguous.
      throw new MessageNotSentError('unavailable', undefined, { cause })
    }
  }

  /** A provider made by a hot reload is not registered: only its app knows its name. */
  const nameOf = (sender: object) => {
    const names = [...providers.keys()]
    return (
      names.find((name) => providers.get(name) === sender) ??
      (names.length === 1 ? names[0]! : 'message')
    )
  }
  pikkuState(null, 'messaging', 'intercept', (sender, call, args) =>
    (call === 'send' ? handDirect : handRouted)(nameOf(sender), args)
  )

  const catchSender = (name: string, sender: object) => {
    if (caught.has(sender)) return
    replace(name, sender, 'send', (...args) => handDirect(name, args))
    if ('deliver' in sender) {
      const { destination } = sender as OutboundAdapter
      replace(name, sender, 'deliver', async (target, ...rest) => {
        let to: unknown
        try {
          to = await destination.call(sender, target)
        } catch (cause) {
          throw new MessageNotSentError('recipient', undefined, { cause })
        }
        return handRouted(name, [to, ...rest])
      })
    }
    caught.add(sender)
  }

  for (const [name, provider] of providers) catchSender(name, provider)
  // A wiring file added while the server runs registers its provider later.
  const register = providers.set
  providers.set = function (name, provider) {
    catchSender(name, provider)
    return register.call(this, name, provider)
  }

  return (messaging: object | undefined) => {
    if (!messaging) return
    // `email` by name too: a class may give it as a getter, which has no own key.
    for (const name of new Set([...Object.keys(messaging), 'email'])) {
      const sender = (messaging as Record<string, any>)[name]
      if (typeof sender === 'object' && typeof sender?.send === 'function')
        catchSender(name, sender)
    }
  }
}
