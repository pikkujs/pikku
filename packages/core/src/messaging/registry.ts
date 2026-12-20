import {
  type MessageSender,
  type MessageDefinition,
  type MessageOptions,
  type MessageReceipt,
  parseMessage,
} from './message.js'
import type { DeliveryContext } from './provider.js'

export interface RegisteredProvider {
  readonly idempotent: boolean
  destination(input: unknown): unknown
  content(message: MessageDefinition, data: unknown): unknown
  deliver(
    target: unknown,
    content: unknown,
    context: DeliveryContext
  ): Promise<{ reference?: string }>
}
export interface MessageCatalog {
  readonly definitions: ReadonlyMap<string, MessageDefinition>
  readonly providers: ReadonlyMap<string, RegisteredProvider>
}
export type EnqueueMessage = ((
  catalog: MessageCatalog,
  message: string,
  data: unknown,
  options: MessageOptions
) => Promise<MessageReceipt>) & { readonly idempotent?: boolean }

export function checkId(id: string) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,159}$/.test(id))
    throw new Error('Invalid messaging identifier')
  return id
}

export interface MessagingRegistry extends MessageSender {
  add<
    const K extends string,
    P extends RegisteredProvider & { send: (...args: never[]) => unknown },
  >(
    key: K,
    provider: P
  ): this & Record<K, P>
  catalog(): MessageCatalog
}

export function createMessaging(
  options: {
    messages?: Record<string, MessageDefinition>
    enqueue?: EnqueueMessage
  } = {}
): MessagingRegistry {
  const enqueue = options.enqueue
  const definitions = new Map(Object.entries(options.messages ?? {}))
  const ids = new Map<MessageDefinition, string>()
  const providers = new Map<string, RegisteredProvider>()
  for (const [id, message] of definitions) {
    if (ids.has(message)) throw new Error('Duplicate message definition')
    ids.set(message, checkId(id))
  }
  const catalog: MessageCatalog = { definitions, providers }
  class Registry {
    readonly idempotent = enqueue?.idempotent === true
    add<
      const K extends string,
      P extends RegisteredProvider & { send: (...args: never[]) => unknown },
    >(key: K, provider: P): this & Record<K, P> {
      if (key in this || key === 'then')
        throw new Error('Duplicate or reserved messaging provider')
      providers.set(checkId(key), provider)
      Object.defineProperty(this, key, { value: provider, enumerable: true })
      return this as this & Record<K, P>
    }
    readonly send: MessageSender['send'] = async (
      message,
      data,
      request = {}
    ) => {
      const id = ids.get(message)
      if (!id) throw new Error('Unregistered message')
      if (!enqueue) throw new Error('Messaging delivery is not configured')
      return enqueue(catalog, id, await parseMessage(message, data), request)
    }
    catalog(): MessageCatalog {
      return {
        definitions: new Map(definitions),
        providers: new Map(providers),
      }
    }
  }
  return new Registry()
}
