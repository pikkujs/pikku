import {
  wireTrigger,
  wireTriggerWebhookSource,
} from '#pikku/trigger/pikku-trigger-types.gen.js'
import { pikkuSessionlessFunc } from '#pikku/function'
import { PaymentReceived, PaymentRefunded } from './schemas.js'

wireTriggerWebhookSource({
  name: 'bank',
  events: {
    'payment.received': PaymentReceived,
    'payment.refunded': PaymentRefunded,
  },
  verify: {
    hmac: { header: 'x-bank-signature', algorithm: 'sha256', encoding: 'hex' },
  },
})

wireTrigger({
  name: 'bank:payment.received',
  title: 'Payment received',
  description: 'A payment arrives at the bank.',
  func: pikkuSessionlessFunc<{ id: string; amount: number }, void>({
    func: async () => {},
  }),
})

wireTrigger({
  name: 'bank:payment.refunded',
  description: 'A payment is sent back to the customer.',
  func: pikkuSessionlessFunc<{ id: string; reason: string }, void>({
    func: async () => {},
  }),
})
