import { SlackCredentials } from './functions.schemas.js'
import { defineSecret } from '#pikku/secrets'
import { defineScope, defineFeatureFlags } from '#pikku/scopes'

defineSecret({
  name: 'SLACK_CREDENTIALS',
  displayName: 'Slack',
  description: 'The bot token',
  secretId: 'SLACK_CREDENTIALS',
  schema: SlackCredentials,
})

defineScope({
  billing: {
    displayName: 'Billing',
    description: 'Everything about money',
    scopes: {
      read: { description: 'Read invoices' },
    },
  },
})

defineFeatureFlags({
  beta: { description: 'The beta workspace' },
})
