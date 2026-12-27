import { pikkuSessionlessFunc } from '#pikku/function'
import type { InboundMessage, OutboundMessage } from '@pikku/core/messaging'

export const e2eMessagingResponder = pikkuSessionlessFunc<
  InboundMessage,
  OutboundMessage
>({
  title: 'E2E Messaging Responder',
  description: 'Responds to the e2e messaging webhooks fixture',
  tags: ['e2e', 'messaging'],
  expose: true,
  func: async (_services, message) => {
    return { text: `E2E messaging received: ${message.text}` }
  },
})
