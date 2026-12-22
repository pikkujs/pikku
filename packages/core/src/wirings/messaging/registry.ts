import {
  type MessageSender,
  type MessageDefinition,
  type MessageOptions,
  type MessageReceipt,
  parseMessage,
} from './message.js'
import type { DeliveryContext } from './provider.js'
import { pikkuState } from '../../pikku-state.js'
import { BadRequestError, PikkuError } from '../../errors/index.js'

/** Operations the router needs to deliver a declared message. */
export interface RegisteredProvider {
  /** Whether retrying a delivery ID avoids duplicate sends. */
  readonly idempotent: boolean
  /** Validate and normalize a recipient or channel. */
  destination(input: unknown): unknown
  /** Render the message using the provider's content format. */
  content(message: MessageDefinition, data: unknown): unknown
  /** Send the rendered content using the selected connection. */
  deliver(
    target: unknown,
    content: unknown,
    context: DeliveryContext
  ): Promise<{ reference?: string }>
}
/** Provider that also exposes its own typed direct send method. */
export type OutboundAdapter = RegisteredProvider & {
  /** Send directly using the provider-specific input and return types. */
  send: (...args: never[]) => unknown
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
    throw new BadRequestError('Invalid messaging identifier')
  return id
}

/**
 * For sends made by application code. A bad message or a missing grant there is
 * the application's fault, so it must not answer the visitor's request with a
 * 4xx.
 */
export async function asApplicationSend<T>(send: () => Promise<T>) {
  try {
    return await send()
  } catch (error) {
    if (error instanceof PikkuError)
      throw new Error(error.message, { cause: error })
    throw error
  }
}

export interface MessagingRegistry extends MessageSender {
  add<const K extends string, P extends OutboundAdapter>(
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
    // Bootstrap may import the wiring after the module constructing this registry.
    syncProviders() {
      for (const [name, provider] of pikkuState(
        null,
        'messaging',
        'providers'
      )) {
        if (providers.get(name) !== provider) this.add(name, provider)
      }
    }
    readonly idempotent = enqueue?.idempotent === true
    add<const K extends string, P extends OutboundAdapter>(
      key: K,
      provider: P
    ): this & Record<K, P> {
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
      const parsed = await asApplicationSend(() => parseMessage(message, data))
      this.syncProviders()
      return enqueue(catalog, id, parsed, request)
    }
    catalog(): MessageCatalog {
      this.syncProviders()
      return {
        definitions: new Map(definitions),
        providers: new Map(providers),
      }
    }
  }
  const registry = new Registry()
  registry.syncProviders()
  return registry
}
