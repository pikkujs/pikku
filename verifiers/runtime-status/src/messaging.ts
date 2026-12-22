import { wireMessaging } from '#pikku/messaging'
import { MockMessagingAdapter, SignedMessagingAdapter } from './mock-adapter.js'

export const slackAdapter = new SignedMessagingAdapter()
export const listenerAdapter = new MockMessagingAdapter()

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
