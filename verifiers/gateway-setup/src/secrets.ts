import { z } from 'zod'
import { defineSecret } from '#pikku/secrets'

/** The credentials the slack gateway's keys step asks for. */
export const slackCredentialsSchema = z.object({
  signingSecret: z.string().describe('Signing secret of the Slack app'),
})

defineSecret({
  name: 'slack',
  displayName: 'Slack',
  description: 'The credentials of the Slack app',
  secretId: 'SLACK_CREDENTIALS',
  schema: slackCredentialsSchema,
})
