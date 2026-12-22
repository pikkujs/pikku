import { wireMessaging } from '#pikku/messaging'
import { MockGatewayAdapter, SignedGatewayAdapter } from './mock-adapter.js'

export const slackAdapter = new SignedGatewayAdapter()
export const listenerAdapter = new MockGatewayAdapter()

wireMessaging({
  name: 'slack',
  type: 'webhook',
  route: '/slack',
  adapter: slackAdapter,
  func: { func: async () => ({ text: 'ok' }) },
})

wireMessaging({
  name: 'telegram',
  type: 'listener',
  adapter: listenerAdapter,
  func: { func: async () => {} },
})
