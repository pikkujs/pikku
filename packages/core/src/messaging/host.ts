import type { CoreUserSession } from '../types/core.types.js'
import type { MessageCatalog } from './registry.js'
import type {
  MessageRouter,
  MessagingAccess,
  MessagingConfiguration,
} from './router.js'

export interface MessageRequest {
  message: string
  data: unknown
  destination?: string
  idempotencyKey: string
}

export interface MessageDelivery {
  deliveryId: string
  createdAt: number
  actor: string
  message: string
  targets: {
    id: string
    destination: string
    status: string
    attempts: number
    reference?: string
    history: { at: number; status: string; actor?: string }[]
  }[]
}

export function createMessagingHost(options: {
  catalog: MessageCatalog
  /** Resolve from a trusted session and verify current membership. */
  resolve(session: CoreUserSession): Promise<MessageRouter | undefined>
  /** Enumerate only partitions served by this worker. */
  partitions(): Iterable<MessageRouter> | AsyncIterable<MessageRouter>
}) {
  const { catalog } = options
  return {
    async authorize(access: MessagingAccess, session: CoreUserSession) {
      if (!session.userId) return false
      const router = await options.resolve(session)
      return !!router && router.can(session.userId, access)
    },
    async bind(session: CoreUserSession) {
      const actor = session.userId
      const router = actor && (await options.resolve(session))
      if (!router || !actor) throw Error('Messaging access denied')
      return {
        async messages() {
          if (!(await router.can(actor, 'read')))
            throw Error('Messaging access denied')
          return Array.from(
            catalog.definitions,
            ([id, { name, description }]) => ({ id, name, description })
          )
        },
        async providers() {
          if (!(await router.can(actor, 'read')))
            throw Error('Messaging access denied')
          return Array.from(catalog.providers, ([id, { idempotent }]) => ({
            id,
            idempotent,
          }))
        },
        configuration: () => router.configuration(actor),
        configure: (input: {
          configuration: MessagingConfiguration
          expectedRevision: number
        }) =>
          router.configure(
            catalog,
            actor,
            input.configuration,
            input.expectedRevision
          ),
        async send(input: MessageRequest) {
          if (!input.idempotencyKey) throw Error('Missing idempotency key')
          return router.send(catalog, actor, input.message, input.data, {
            destination: input.destination,
            idempotencyKey: input.idempotencyKey,
          })
        },
        async deliveries(): Promise<MessageDelivery[]> {
          return (await router.list(actor)).filter((item) => item !== undefined)
        },
        async delivery(id: string): Promise<MessageDelivery | null> {
          return (await router.get(actor, id)) ?? null
        },
        retry: (id: string, targetId: string) =>
          router.retry(actor, id, targetId),
      }
    },
    async flush() {
      const failures: unknown[] = []
      for await (const router of options.partitions()) {
        try {
          // Round-robin across due jobs. Avoid waiting a scheduler interval
          // between recipients or letting one busy partition drain forever.
          const failed = new Set<string>()
          let remaining = 100
          while (remaining > 0) {
            const pending = (await router.due())
              .filter((id) => !failed.has(id))
              .slice(0, remaining)
            if (!pending.length) break
            remaining -= pending.length
            for (let i = 0; i < pending.length; i += 8) {
              const batch = pending.slice(i, i + 8)
              const results = await Promise.allSettled(
                batch.map((id) => router.dispatch(catalog, id))
              )
              results.forEach((result, index) => {
                if (result.status === 'rejected') {
                  failed.add(batch[index]!)
                  failures.push(result.reason)
                }
              })
            }
          }
        } catch (error) {
          failures.push(error)
        }
      }
      if (failures.length)
        throw new AggregateError(failures, 'Message dispatch failed')
    },
  }
}
export type MessagingHost = ReturnType<typeof createMessagingHost>
