import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { Safe } from '../classification/secret-value.js'
import type { MessageDefinition, MessageSender } from '../wirings/messaging/index.js'
import type { IncidentEvent } from './contracts.js'
import type { IncidentSink } from './store.js'

/** The receipt refers to the durable message, whose recipients settle independently. */
export function createIncidentMessageSink<
  S extends StandardSchemaV1,
  T extends StandardSchemaV1.InferInput<NoInfer<S>>,
>(options: {
  id: string
  messaging: MessageSender
  message: MessageDefinition<S>
  data: (event: IncidentEvent) => T & Safe<T>
}) {
  return {
    id: options.id,
    paging: true,
    idempotent: options.messaging.idempotent === true,
    async write(event, deliveryId) {
      const receipt = await options.messaging.send<S, T>(
        options.message,
        options.data(event),
        { idempotencyKey: deliveryId }
      )
      return { reference: receipt.deliveryId }
    },
  } satisfies IncidentSink
}
