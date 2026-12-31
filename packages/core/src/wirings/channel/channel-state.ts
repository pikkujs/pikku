import type { PikkuChannel } from './channel.types.js'
import type { ChannelStore } from './channel-store.js'

/** Use the same state accessors on serverless channels and resumed local sockets. */
export function bindChannelState(
  channel: PikkuChannel<unknown, unknown>,
  store: ChannelStore,
  keyHash?: string
) {
  const { channelId } = channel
  channel.setState = (state) => store.setState(channelId, state, keyHash)
  // knowledge: decisions/internals/channel-state-accessors-are-unsound-generics-that-every-implementation-asserts.md
  channel.getState = () => store.getState(channelId) as never
  channel.clearState = () => store.clearState(channelId, keyHash)
}
