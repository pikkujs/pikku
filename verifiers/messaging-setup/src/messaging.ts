import { wireMessaging } from '#pikku/messaging'
import { MockMessagingAdapter } from './mock-adapter.js'

wireMessaging({
  name: 'slack-in',
  type: 'webhook',
  route: '/webhooks/slack',
  platform: 'slack',
  adapter: new MockMessagingAdapter(),
  func: {
    func: async (_services: any, data: any) => ({ text: `echo: ${data.text}` }),
  },
})
