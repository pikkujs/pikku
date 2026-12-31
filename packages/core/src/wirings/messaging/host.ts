import type { CoreUserSession } from '../../types/core.types.js'
import { BadRequestError, ForbiddenError } from '../../errors/index.js'
import type { MessageReceipt } from './message.js'
import type { MessageFailureReason } from './failure.js'
import type { MessageCatalog } from './registry.js'
import type {
  MessageRouter,
  MessageReconciliation,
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
  principalId: string
  message: string
  targets: {
    id: string
    destination: string
    status: string
    attempts: number
    reference?: string
    /** Why the last attempt did not arrive. */
    reason?: MessageFailureReason
    history: {
      at: number
      status: string
      principalId?: string
      reason?: MessageFailureReason
    }[]
  }[]
}

/** The messaging operations open to one signed-in caller. Each checks the caller's current grants. */
export interface MessagingSession {
  messages(): Promise<{ id: string; name: string; description: string }[]>
  providers(): Promise<{ id: string; idempotent: boolean }[]>
  configuration(): Promise<{
    revision: number
    configuration: MessagingConfiguration
  }>
  configure(input: {
    configuration: MessagingConfiguration
    expectedRevision: number
  }): Promise<{ revision: number }>
  send(input: MessageRequest): Promise<MessageReceipt>
  deliveries(): Promise<MessageDelivery[]>
  delivery(id: string): Promise<MessageDelivery | null>
  retry(id: string, targetId: string): Promise<void>
  reconcile(
    id: string,
    targetId: string,
    review: MessageReconciliation
  ): Promise<void>
}

/** Serves the generated messaging functions and dispatches queued messages. */
export interface MessagingHost {
  authorize(access: MessagingAccess, session: CoreUserSession): Promise<boolean>
  /** The operations for this caller. Throws a 403 when the session has no messaging scope. */
  bind(session: CoreUserSession): Promise<MessagingSession>
  /** Dispatch the messages that are due in every partition of this worker. */
  flush(): Promise<void>
}

export function createMessagingHost(options: {
  catalog: MessageCatalog
  /** Resolve from a trusted session and verify current membership. */
  resolve(session: CoreUserSession): Promise<MessageRouter | undefined>
  /** Enumerate only partitions served by this worker. */
  partitions(): Iterable<MessageRouter> | AsyncIterable<MessageRouter>
}): MessagingHost {
  const { catalog } = options
  return {
    async authorize(access: MessagingAccess, session: CoreUserSession) {
      if (!session.userId) return false
      const router = await options.resolve(session)
      return !!router && router.can(session.userId, access)
    },
    async bind(session: CoreUserSession) {
      const principalId = session.userId
      const router = principalId && (await options.resolve(session))
      if (!router || !principalId)
        throw new ForbiddenError('Messaging access denied')
      return {
        async messages() {
          if (!(await router.can(principalId, 'read')))
            throw new ForbiddenError('Messaging access denied')
          return Array.from(
            catalog.definitions,
            ([id, { name, description }]) => ({ id, name, description })
          )
        },
        async providers() {
          if (!(await router.can(principalId, 'read')))
            throw new ForbiddenError('Messaging access denied')
          return Array.from(catalog.providers, ([id, { idempotent }]) => ({
            id,
            idempotent,
          }))
        },
        configuration: () => router.configuration(principalId),
        configure: (input: {
          configuration: MessagingConfiguration
          expectedRevision: number
        }) =>
          router.configure(
            catalog,
            principalId,
            input.configuration,
            input.expectedRevision
          ),
        async send(input: MessageRequest) {
          if (!input.idempotencyKey)
            throw new BadRequestError('Missing idempotency key')
          return router.send(catalog, principalId, input.message, input.data, {
            destination: input.destination,
            idempotencyKey: input.idempotencyKey,
          })
        },
        async deliveries(): Promise<MessageDelivery[]> {
          return (await router.list(principalId)).filter(
            (item) => item !== undefined
          )
        },
        async delivery(id: string): Promise<MessageDelivery | null> {
          return (await router.get(principalId, id)) ?? null
        },
        retry: (id: string, targetId: string) =>
          router.retry(principalId, id, targetId),
        reconcile: (
          id: string,
          targetId: string,
          review: MessageReconciliation
        ) => router.reconcile(principalId, id, targetId, review),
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
