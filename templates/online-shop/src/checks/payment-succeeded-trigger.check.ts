import { pikkuCheck } from '#pikku/check'

// @snippet start check
export const requirePaymentSucceededTrigger = pikkuCheck({
  title: 'The shop hears when a payment goes through',
  func: async ({ meta }, _data, { report }) => {
    const [charging] = meta.usersOf('stripe:paymentIntentCreate')
    if (!charging) return
    if (meta.triggers['stripe:payment_intent.succeeded']) return

    report.error('payment-trigger-missing', {
      message: `${charging.name} charges cards, but nothing hears when a payment goes through`,
      fix: "Wire a trigger named 'stripe:payment_intent.succeeded'",
    })
  },
})
// @snippet end check
