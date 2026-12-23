/** One subscription per channel and topic, indexed in both directions. */
export class SubscriptionIndex<T> {
  private readonly byTopic = new Map<string, Set<string>>()
  private readonly byChannel = new Map<string, Map<string, T>>()

  set(channelId: string, topic: string, value: T) {
    let topics = this.byChannel.get(channelId)
    if (!topics) {
      topics = new Map()
      this.byChannel.set(channelId, topics)
    }
    topics.set(topic, value)
    let ids = this.byTopic.get(topic)
    if (!ids) {
      ids = new Set()
      this.byTopic.set(topic, ids)
    }
    ids.add(channelId)
  }

  remove(channelId: string, topic: string) {
    const topics = this.byChannel.get(channelId)
    if (!topics?.delete(topic)) return
    if (!topics.size) this.byChannel.delete(channelId)
    const ids = this.byTopic.get(topic)
    ids?.delete(channelId)
    if (!ids?.size) this.byTopic.delete(topic)
  }

  topics(channelId: string) {
    return this.byChannel.get(channelId)
  }

  subscribers(topic: string) {
    return this.byTopic.get(topic)
  }

  entries() {
    return this.byChannel.entries()
  }
}
