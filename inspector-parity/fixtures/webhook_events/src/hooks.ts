import { z } from 'zod'
import { wireTriggerWebhookSource } from '@pikku/core/trigger'

export const PaymentReceived = z.object({ id: z.string() })
export const PaymentRefunded = z.object({ id: z.string(), reason: z.string() })

// A hand-written Standard Schema: valid at runtime, but no known vendor.
export const HandWritten = {
  '~standard': {
    version: 1 as const,
    vendor: 'hand-written',
    validate: (value: unknown) => ({ value }),
  },
}

wireTriggerWebhookSource({
  name: 'bank',
  events: {
    'payment.received': PaymentReceived,
    refunded: PaymentRefunded,
    'inline.event': z.object({ id: z.string() }),
    opaque: HandWritten,
  },
})

// `bank-payment` + `received` spells the same generated name as `bank` +
// `payment.received`: the second one is told apart, not overwritten.
wireTriggerWebhookSource({
  name: 'bank-payment',
  events: {
    received: PaymentReceived,
  },
})

// The events object may be wrapped in parentheses and a cast.
wireTriggerWebhookSource({
  name: 'ledger',
  events: ({ posted: PaymentReceived } as const),
})
