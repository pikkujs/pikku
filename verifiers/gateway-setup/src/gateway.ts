import { wireGateway } from '#pikku/gateway'
import { MockGatewayAdapter } from './mock-adapter.js'

wireGateway({
  name: 'slack-in',
  type: 'webhook',
  route: '/webhooks/slack',
  platform: 'slack',
  adapter: new MockGatewayAdapter(),
  func: {
    func: async (_services: any, data: any) => ({ text: `echo: ${data.text}` }),
  },
})
