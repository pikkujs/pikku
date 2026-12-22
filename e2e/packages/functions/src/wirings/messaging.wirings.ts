import { wireMessaging } from '@pikku/core/messaging'
import type {
  MessagingAdapter,
  InboundMessage,
  OutboundMessage,
} from '@pikku/core/messaging'
import { e2eMessagingResponder } from '../functions/messaging.functions.js'

const e2eMessagingAdapter: MessagingAdapter = {
  name: 'e2e-webhook',
  parse: (data: unknown): InboundMessage | null => {
    if (!data || typeof data !== 'object') {
      return null
    }

    const record = data as Record<string, unknown>
    return {
      senderId:
        typeof record.senderId === 'string' ? record.senderId : 'e2e-user',
      text: typeof record.text === 'string' ? record.text : '',
      raw: data,
    }
  },
  send: async (_senderId: string, _message: OutboundMessage) => {},
  init: async () => {},
  close: async () => {},
}

wireMessaging({
  name: 'e2e-webhook',
  type: 'webhook',
  route: '/webhooks/e2e-messaging',
  platform: 'e2e-webhook',
  adapter: e2eMessagingAdapter,
  func: e2eMessagingResponder,
  auth: false,
  tags: ['e2e', 'messaging'],
  summary: 'E2E messaging webhooks',
  description: 'Webhook messaging fixture used by console e2e tests',
})
