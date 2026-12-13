import { definePlugin } from '#pikku/screens'

/**
 * What Studio says about the shop's triggers, and how a person connects the
 * warehouse webhook. Words live here, never on the wirings: `triggers` is keyed
 * by the `wireTrigger` name, `triggerSources` by the webhook source's name. The
 * Stripe source belongs to `@pikku/addon-stripe`, which describes it itself.
 */
export default definePlugin({
  title: 'shop__title',
  screens: [],
  triggers: {
    'low-stock': {
      title: 'low_stock__title',
      description: 'low_stock__description',
    },
    'warehouse:stock.low': {
      title: 'warehouse_stock_low__title',
      description: 'warehouse_stock_low__description',
    },
    'stripe:payment_intent.succeeded': {
      title: 'stripe_payment_succeeded__title',
      description: 'stripe_payment_succeeded__description',
    },
    'stripe:payment_intent.payment_failed': {
      title: 'stripe_payment_failed__title',
      description: 'stripe_payment_failed__description',
    },
    'stripe:charge.refunded': {
      title: 'stripe_charge_refunded__title',
      description: 'stripe_charge_refunded__description',
    },
  },
  triggerSources: {
    warehouse: {
      title: 'warehouse_source__title',
      setup: [
        {
          kind: 'keys',
          secret: 'warehouseWebhookSecret',
          text: 'warehouse_keys',
        },
        {
          kind: 'address',
          text: 'warehouse_address',
          values: { field: 'Webhook URL' },
        },
        {
          kind: 'manual',
          text: 'warehouse_manual',
          values: { menu: 'Webhooks' },
        },
        { kind: 'check', expect: 'message', text: 'warehouse_check' },
      ],
    },
  },
})
