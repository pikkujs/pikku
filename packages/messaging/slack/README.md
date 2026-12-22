# @pikku/messaging-slack

Slack messaging for Pikku. Bridges the Slack Events API into Pikku's messaging
system, with helpers for OAuth, slash commands and message formatting.

## Install

```bash
npm install @pikku/messaging-slack
```

## Usage

```typescript
import { wireMessaging } from '#pikku/messaging'
import { SlackMessagingAdapter } from '@pikku/messaging-slack'
import { onSlackMessage } from './slack.function.js'

wireMessaging({
  name: 'slack',
  type: 'webhook',
  route: '/messaging/slack',
  adapter: new SlackMessagingAdapter({
    signingSecret: process.env.SLACK_SIGNING_SECRET!,
    tokenResolver: async () => process.env.SLACK_BOT_TOKEN!,
  }),
  func: onSlackMessage,
  auth: false,
})
```

This example uses one workspace. For multiple workspaces, resolve the bot token
by team ID. The adapter verifies Slack signatures before dispatching events.
Return a message from the handler or call `wire.messaging.reply(...)` to reply
in the original thread.

## Docs

https://pikku.dev/docs
