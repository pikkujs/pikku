import { definePlugin } from '@pikku/core'

declare const steps: any
declare const step: any
declare const dynamicTitle: string

definePlugin({
  title: 'plugin_title',
  screens: [],
  gateways: {
    slack: { title: 'bank_source__title', setup: [{ kind: 'manual', text: 'bank_manual', values: { menu: 'Apps' } }] },
  },
  triggers: {
    'bank:payment.received': { title: 'bank_payment__title', description: 'bank_payment__description' },
    ticker: { title: 'ticker__title', description: 'ticker__description' },
    'acme:eu:ping': { title: 'ticker__title', description: 'ticker__description' },
    missingKeys: { title: 'missing_title_key', description: 'missing_description_key' },
    noDescription: { title: 'ticker__title' },
    notLiteral: { title: dynamicTitle, description: 'ticker__description' },
    unknownField: { title: 'ticker__title', description: 'ticker__description', icon: 'x' },
    notObject: step,
  },
  triggerSources: {
    bank: {
      title: 'bank_source__title',
      setup: [
        { kind: 'keys', secret: 'bankWebhookSecret', text: 'bank_keys' },
        { kind: 'address', text: 'bank_address', values: { field: 'Webhook URL' } },
        { kind: 'manual', text: 'bank_manual', values: { menu: 'Developers' } },
        { kind: 'check', expect: 'message', text: 'bank_check' },
      ],
    },
    'acme:eu': { title: 'bank_source__title', setup: [{ kind: 'manual', text: 'bank_manual', values: { menu: 'Developers' } }] },
    wrongSecret: { title: 'bank_source__title', setup: [{ kind: 'keys', secret: 'OTHER', text: 'bank_keys' }] },
    linkStep: { title: 'bank_source__title', setup: [{ kind: 'link', text: 'bank_keys' }] },
    badKind: { title: 'bank_source__title', setup: [{ kind: 'pair', text: 'bank_keys' }] },
    noSecret: { title: 'bank_source__title', setup: [{ kind: 'keys', text: 'bank_keys' }] },
    strayExpect: { title: 'bank_source__title', setup: [{ kind: 'manual', expect: 'message', text: 'bank_keys' }] },
    straySecret: { title: 'bank_source__title', setup: [{ kind: 'manual', secret: 'S', text: 'bank_keys' }] },
    noExpect: { title: 'bank_source__title', setup: [{ kind: 'check', text: 'bank_keys' }] },
    badValues: { title: 'bank_source__title', setup: [{ kind: 'manual', text: 'bank_manual', values: { menu: 1 } }] },
    notLiteral: { title: 'bank_source__title', setup: steps },
    noSetup: { title: 'bank_source__title' },
    emptySetup: { title: 'bank_source__title', setup: [] },
    unknownStepField: { title: 'bank_source__title', setup: [{ kind: 'manual', text: 'bank_keys', icon: 'x' }] },
    unknownSourceField: { title: 'bank_source__title', setup: [{ kind: 'manual', text: 'bank_keys' }], icon: 'x' },
    stepNotObject: { title: 'bank_source__title', setup: [step] },
    titleNotLiteral: { title: dynamicTitle, setup: [{ kind: 'manual', text: 'bank_keys' }] },
  },
})
