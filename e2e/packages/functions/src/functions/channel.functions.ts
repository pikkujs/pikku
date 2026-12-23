import { pikkuChannelFunc } from '#pikku/channel'
import { pikkuSubscribeFunc } from '#pikku/function'

export const rememberChannelValue = pikkuChannelFunc<
  { value: number },
  { channelId: string; value: number }
>(async (_services, { value }, { channel }) => {
  await channel.setState(value)
  return { channelId: channel.channelId, value }
})

export const readChannelValue = pikkuChannelFunc<
  {},
  { channelId: string; value?: number }
>(async (_services, _input, { channel }) => ({
  channelId: channel.channelId,
  value: await channel.getState<number>(),
}))

export const watchChannelUpdates = pikkuSubscribeFunc<{}, `updates:${string}`>({
  func: async (_services, _data, { session }) => {
    if (!session.scopes?.includes('updates'))
      throw new Error('Subscription denied')
    return `updates:${session.userId}`
  },
})

export const publishChannelUpdate = pikkuChannelFunc<
  {},
  { published: boolean }
>(async ({ eventHub }, _data, { session }) => {
  await eventHub.publish(`updates:${session.userId}`, { observed: true })
  return { published: true }
})

export const revokeChannelLogin = pikkuChannelFunc<{}, void>(
  async ({ sessionStore }, _data, { session }) => {
    if (!sessionStore || !session.userId) throw new Error('Missing login')
    await sessionStore.clear(session.userId)
  }
)

export const checkChannelLock = pikkuChannelFunc<
  { instanceId: string; key: string },
  { value: number }
>(async (_services, { instanceId, key }, { channel }) => {
  const { rooms } = channel
  if (!rooms) throw new Error('Expected local rooms')
  try {
    await rooms.get('sheet', instanceId).locks.assertOwnership(key)
    return { value: 1 }
  } catch {
    return { value: 0 }
  }
})
