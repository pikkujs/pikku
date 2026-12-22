import { wireMessaging } from '#pikku/messaging'
import { MockGatewayAdapter } from './mock-adapter.js'

wireMessaging({
  name: 'slack-in',
  type: 'webhook',
  route: '/webhooks/slack',
  platform: 'slack',
  adapter: new MockGatewayAdapter(),
  func: {
    func: async (_services: any, data: any) => ({ text: `echo: ${data.text}` }),
  },
})
