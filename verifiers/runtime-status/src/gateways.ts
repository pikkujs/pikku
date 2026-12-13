import { wireGateway } from '#pikku/gateway'
import { pikkuMiddleware } from '#pikku/middleware'
import { UnauthorizedError } from '@pikku/core/errors'
import { MockGatewayAdapter } from './mock-adapter.js'

export const slackAdapter = new MockGatewayAdapter()
export const listenerAdapter = new MockGatewayAdapter()

/** Refuses a message from a sender that is not signed. */
export const requireSignature = pikkuMiddleware(
  async (_services, { gateway }, next) => {
    if (gateway?.senderId === 'forged') {
      throw new UnauthorizedError('bad signature')
    }
    await next()
  }
)

wireGateway({
  name: 'slack',
  type: 'webhook',
  route: '/slack',
  adapter: slackAdapter,
  middleware: [requireSignature],
  func: { func: async () => ({ text: 'ok' }) },
})

wireGateway({
  name: 'telegram',
  type: 'listener',
  adapter: listenerAdapter,
  func: { func: async () => {} },
})
