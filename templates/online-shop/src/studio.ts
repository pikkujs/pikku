import { definePlugin } from '#pikku/screens'

/**
 * How a person connects the warehouse webhook. The words for each trigger live
 * on its `wireTrigger` (`title`, `description`); `triggerSources` is keyed by
 * the webhook source's name. The Stripe source belongs to
 * `@pikku/addon-stripe`, which describes it itself.
 */
export default definePlugin({
  title: 'shop__title',
  screens: [],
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
