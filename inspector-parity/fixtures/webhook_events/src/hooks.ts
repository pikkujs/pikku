import { z } from 'zod'
import { wireTriggerWebhookSource } from '@pikku/core/trigger'

export const PaymentReceived = z.object({ id: z.string() })
export const PaymentRefunded = z.object({ id: z.string(), reason: z.string() })

wireTriggerWebhookSource({
  name: 'bank',
  events: {
    'payment.received': PaymentReceived,
    refunded: PaymentRefunded,
    'inline.event': z.object({ id: z.string() }),
  },
})
