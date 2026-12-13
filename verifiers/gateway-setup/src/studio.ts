import { definePlugin } from '#pikku/screens'

export default definePlugin({
  title: 'chat__title',
  screens: [],
  gateways: {
    slack: {
      title: 'slack_gateway__title',
      setup: [
        { kind: 'keys', secret: 'SLACK_CREDENTIALS', text: 'slack_keys' },
        {
          kind: 'address',
          text: 'slack_address',
          values: { field: 'Request URL' },
        },
        { kind: 'check', expect: 'verified', text: 'slack_check' },
      ],
    },
  },
})
