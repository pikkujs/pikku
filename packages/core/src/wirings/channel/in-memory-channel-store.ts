import { ChannelStore, type Channel } from './channel-store.js'

/** In-process channels, scoped to one host. */
export class InMemoryChannelStore extends ChannelStore {
  private channels = new Map<string, Channel & { state?: unknown }>()

  addChannel(channel: Channel) {
    if (this.channels.has(channel.channelId))
      throw new Error('Channel ID already active')
    this.channels.set(channel.channelId, { ...channel })
  }

  private lookup(id: string) {
    const channel = this.channels.get(id)
    if (!channel) throw new Error(`Channel not found: ${id}`)
    return channel
  }

  getChannel(id: string): Channel {
    const { state: _state, ...channel } = this.lookup(id)
    return structuredClone(channel)
  }

  removeChannels(ids: string[]) {
    for (const id of ids) this.channels.delete(id)
  }

  setPikkuUserId(id: string, userId: string | null) {
    this.lookup(id).pikkuUserId = userId ?? undefined
  }

  updateChannel(
    id: string,
    key: string,
    changes: Pick<
      Channel,
      'resumeKeyHash' | 'resumeUntil' | 'subscriptions'
    > | null
  ) {
    const channel = this.channels.get(id)
    if (!channel || channel.resumeKeyHash !== key) return false
    if (!changes) return this.channels.delete(id)
    if (changes.resumeKeyHash && (channel.resumeUntil ?? 0) <= Date.now())
      return false
    Object.assign(channel, changes)
    return true
  }

  setState(id: string, state: unknown, key?: string) {
    const channel = this.lookup(id)
    if (key !== undefined && key !== channel.resumeKeyHash)
      throw new Error('Channel ownership changed')
    channel.state = structuredClone(state)
  }

  getState(id: string) {
    return structuredClone(this.lookup(id).state)
  }

  clearState(id: string, key?: string) {
    this.setState(id, undefined, key)
  }
}
