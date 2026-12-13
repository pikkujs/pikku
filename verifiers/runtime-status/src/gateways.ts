import { wireGateway } from '#pikku/gateway'
import { MockGatewayAdapter, SignedGatewayAdapter } from './mock-adapter.js'

export const slackAdapter = new SignedGatewayAdapter()
export const listenerAdapter = new MockGatewayAdapter()

wireGateway({
  name: 'slack',
  type: 'webhook',
  route: '/slack',
  adapter: slackAdapter,
  func: { func: async () => ({ text: 'ok' }) },
})

wireGateway({
  name: 'telegram',
  type: 'listener',
  adapter: listenerAdapter,
  func: { func: async () => {} },
})
