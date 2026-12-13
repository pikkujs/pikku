import { definePlugin } from '@pikku/core'

const shared = 'slack_check'

definePlugin({
  title: 'plugin_title',
  screens: [],
  gateways: {
    slack: {
      title: 'slack_gateway__title',
      setup: [
        { kind: 'keys', secret: 'SLACK_CREDENTIALS', text: 'slack_keys' },
        { kind: 'address', text: 'slack_address', values: { field: 'Request URL' } },
        { kind: 'check', expect: 'verified', text: shared },
      ],
    },
    discord: {
      title: 'discord_gateway__title',
      setup: [{ kind: 'link', text: 'discord_link' }],
    },
    telegram: {
      title: 'missing_title_key',
      setup: [{ kind: 'check', expect: 'message', text: 'missing_text_key' }],
    },
    badKind: { title: 'slack_gateway__title', setup: [{ kind: 'pair', text: 'slack_keys' }] },
    noSecret: { title: 'slack_gateway__title', setup: [{ kind: 'keys', text: 'slack_keys' }] },
    strayExpect: { title: 'slack_gateway__title', setup: [{ kind: 'link', expect: 'message', text: 'slack_keys' }] },
    noExpect: { title: 'slack_gateway__title', setup: [{ kind: 'check', text: 'slack_keys' }] },
    badValues: { title: 'slack_gateway__title', setup: [{ kind: 'address', text: 'slack_address', values: { field: 1 } }] },
    notLiteral: { title: 'slack_gateway__title', setup: steps },
    noSetup: { title: 'slack_gateway__title' },
    emptySetup: { title: 'slack_gateway__title', setup: [] },
    unknownStepField: { title: 'slack_gateway__title', setup: [{ kind: 'link', text: 'slack_keys', icon: 'x' }] },
    unknownGatewayField: { title: 'slack_gateway__title', setup: [{ kind: 'link', text: 'slack_keys' }], icon: 'x' },
    stepNotObject: { title: 'slack_gateway__title', setup: [step] },
    titleNotLiteral: { title: dynamicTitle, setup: [{ kind: 'link', text: 'slack_keys' }] },
  },
})
declare const steps: any
declare const step: any
declare const dynamicTitle: string
