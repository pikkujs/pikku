import type { CoreUserSession } from '../../../types/core.types.js'
import type { PikkuChannelHandler } from '../channel.types.js'
import type { RoomInput } from '../define-room.js'
import { SubscriptionIndex } from '../event-hub/subscription-index.js'

// oxlint-disable-next-line pikku/no-exported-constants -- Fixed wire protocol shared with the WebSocket peer.
export const ROOM_FRAME = '\u001epikku:room:'

type Member = {
  channelId: string
  userId: string
  status: 'connected' | 'disconnected'
}

type Subscription = {
  owner: PikkuChannelHandler
  input: RoomInput
  member: Member
  recheck: () => Promise<boolean>
  expiresAt?: number
}

const topicFor = ({ roomId, instanceId }: RoomInput, orgId?: string) =>
  JSON.stringify([orgId ?? null, roomId, instanceId])

/** Private topics never enter the application's publish or relay namespace. */
export class LocalRoomSubscriptions {
  private readonly index = new SubscriptionIndex<Subscription>()

  constructor(
    private readonly handler: (id: string) => PikkuChannelHandler | undefined,
    private readonly deliver: (
      topic: string,
      frame: string,
      ids: Iterable<string>
    ) => void,
    private readonly expiryFor: (session: CoreUserSession) => number | undefined
  ) {}

  has(channelId: string) {
    return !!this.index.topics(channelId)
  }

  private send(topic: string, ids: string[], input: RoomInput, body: object) {
    if (!ids.length) return
    this.deliver(topic, ROOM_FRAME + JSON.stringify({ ...input, ...body }), ids)
  }

  private changed(
    topic: string,
    { input, member }: Subscription,
    removed = false
  ) {
    const ids: string[] = []
    for (const id of this.index.subscribers(topic) ?? []) {
      if (
        id !== member.channelId &&
        this.index.topics(id)?.get(topic)?.member.status === 'connected'
      )
        ids.push(id)
    }
    this.send(topic, ids, input, {
      type: 'change',
      channelId: member.channelId,
      current: removed ? undefined : member,
    })
  }

  join(
    owner: PikkuChannelHandler,
    input: RoomInput,
    session: CoreUserSession & { userId: string },
    recheck: Subscription['recheck']
  ) {
    const { channelId } = owner.getChannel()
    if (this.handler(channelId) !== owner) return
    const topic = topicFor(input, session.orgId)
    const previous = this.index.topics(channelId)?.get(topic)
    const sub: Subscription = {
      owner,
      input,
      recheck,
      expiresAt: this.expiryFor(session),
      member: { channelId, userId: session.userId, status: 'connected' },
    }
    this.index.set(channelId, topic, sub)
    const members: Member[] = []
    for (const id of this.index.subscribers(topic) ?? []) {
      members.push(this.index.topics(id)!.get(topic)!.member)
    }
    this.send(topic, [channelId], input, { type: 'joined', members })
    if (previous?.member.status !== 'connected') this.changed(topic, sub)
  }

  leave(
    owner: PikkuChannelHandler,
    input: RoomInput,
    orgId?: string,
    denied = false
  ) {
    const { channelId } = owner.getChannel()
    if (this.handler(channelId) !== owner) return
    const topic = topicFor(input, orgId)
    const sub = this.index.topics(channelId)?.get(topic)
    if (sub) this.remove(topic, sub)
    this.send(topic, [channelId], input, { type: denied ? 'denied' : 'left' })
  }

  private remove(topic: string, sub: Subscription, revoked = false) {
    const { channelId } = sub.member
    if (this.index.topics(channelId)?.get(topic) !== sub) return
    this.index.remove(channelId, topic)
    this.changed(topic, sub, true)
    if (revoked && this.handler(channelId) === sub.owner)
      this.send(topic, [channelId], sub.input, { type: 'denied' })
  }

  detach(owner: PikkuChannelHandler, suspend = false) {
    for (const [topic, sub] of this.index.topics(
      owner.getChannel().channelId
    ) ?? []) {
      // An expired transport must not remove its successor's memberships.
      if (sub.owner !== owner) continue
      if (!suspend) this.remove(topic, sub)
      else {
        sub.member.status = 'disconnected'
        this.changed(topic, sub)
      }
    }
  }

  dropSession(userId: string) {
    let count = 0
    for (const [, topics] of this.index.entries()) {
      for (const [topic, sub] of topics) {
        if (sub.member.userId !== userId) continue
        this.remove(topic, sub, true)
        count++
      }
    }
    return count
  }

  async sweep(now: number) {
    const checks: Promise<void>[] = []
    for (const [, topics] of this.index.entries()) {
      for (const [topic, sub] of topics) {
        if (sub.expiresAt !== undefined && sub.expiresAt <= now)
          this.remove(topic, sub, true)
        else if (sub.member.status === 'connected')
          checks.push(
            sub.recheck().then((allowed) => {
              if (!allowed) this.remove(topic, sub, true)
            })
          )
      }
    }
    await Promise.all(checks)
  }
}
