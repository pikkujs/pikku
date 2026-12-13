import { definePlugin } from '#pikku/screens'

export default definePlugin({
  title: 'bank__title',
  screens: [],
  triggers: {
    'bank:payment.received': {
      title: 'bank_payment__title',
      description: 'bank_payment__description',
    },
    'bank:payment.refunded': {
      title: 'bank_payment__title',
      description: 'bank_payment__description',
    },
    ticker: { title: 'ticker__title', description: 'ticker__description' },
  },
  triggerSources: {
    bank: {
      title: 'bank_source__title',
      setup: [
        { kind: 'keys', secret: 'bankWebhookSecret', text: 'bank_keys' },
        {
          kind: 'address',
          text: 'bank_address',
          values: { field: 'Webhook URL' },
        },
        {
          kind: 'manual',
          text: 'bank_manual',
          values: { menu: 'Developers' },
        },
        { kind: 'check', expect: 'message', text: 'bank_check' },
      ],
    },
  },
})
