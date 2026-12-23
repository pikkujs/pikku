import type { CacheService } from '../../../cache/cache-service.js'
import type { CoreUserSession } from '../../../types/core.types.js'
import type { PikkuChannelHandler } from '../channel.types.js'
import type { RoomInput } from '../define-room.js'
import {
  DEFAULT_MAX_SUBSCRIPTION_LIFETIME_MS,
  type EventHubDistributor,
  runtimeTopic,
} from '../event-hub/event-hub-distributor.js'

// oxlint-disable-next-line pikku/no-exported-constants -- Fixed wire protocol shared with the WebSocket peer.
export const ROOM_FRAME = '\u001epikku:room:'

type Member = {
  channelId: string
  userId: string
  status: 'connected' | 'disconnected'
}

const topicFor = ({ roomId, instanceId }: RoomInput, orgId?: string) =>
  runtimeTopic('rooms/' + JSON.stringify([orgId ?? null, roomId, instanceId]))

const frame = (input: RoomInput, body: object) =>
  ROOM_FRAME + JSON.stringify({ ...input, ...body })

export async function leaveRoom(
  hub: EventHubDistributor,
  owner: PikkuChannelHandler,
  input: RoomInput,
  orgId?: string,
  denied = false
) {
  const { channelId } = owner.getChannel()
  if (hub.channelHandler(channelId) !== owner) return
  hub.removeSubscription(channelId, topicFor(input, orgId))
  await owner.send(frame(input, { type: denied ? 'denied' : 'left' }))
}

export async function joinRoom(
  hub: EventHubDistributor,
  cache: CacheService,
  owner: PikkuChannelHandler,
  input: RoomInput,
  session: CoreUserSession & { userId: string },
  recheck: () => Promise<boolean>
) {
  const { channelId } = owner.getChannel()
  const current = () => hub.channelHandler(channelId) === owner
  if (!current()) return
  const topic = topicFor(input, session.orgId)
  const key = (id: string) => topic + '/' + id
  const ttl = DEFAULT_MAX_SUBSCRIPTION_LIFETIME_MS / 1000
  const member: Member = {
    channelId,
    userId: session.userId,
    status: 'connected',
  }
  const publish = (value?: Member) =>
    hub.publish(
      topic,
      frame(input, {
        type: 'change',
        channelId,
        current: value,
      }),
      { except: channelId }
    )

  await cache.set(key(channelId), member, { ttl })
  if (!current()) return
  const lifecycle = {
    owner,
    recheck,
    async onSuspend() {
      const disconnected: Member = { ...member, status: 'disconnected' }
      await Promise.all([
        cache.set(key(channelId), disconnected, { ttl }),
        publish(disconnected),
      ])
    },
    async onRemove(revoked: boolean) {
      await Promise.all([
        cache.del(key(channelId)),
        publish(),
        revoked && current()
          ? owner.send(frame(input, { type: 'denied' }))
          : undefined,
      ])
    },
  }
  // Take the final subscriber list after the cache reads. Joins and leaves
  // during those reads must also be reflected in the initial snapshot.
  const cached = new Map(
    await Promise.all(
      hub
        .subscriptions(topic)
        .map(
          async ({ channelId: id }) =>
            [id, (await cache.get(key(id))) as Member | undefined] as const
        )
    )
  )
  if (!current()) return
  const members: Member[] = []
  hub.addSubscription(channelId, topic, { session, lifecycle })
  const active = hub.subscriptions(topic)
  for (const sub of active) {
    if (!('lifecycle' in sub)) continue
    const id = sub.channelId
    const stored = cached.get(id)
    // Eviction and concurrent joins can leave an active subscriber without a cache entry.
    const userId =
      stored?.channelId === id
        ? stored.userId
        : (sub.session as CoreUserSession).userId
    if (typeof userId !== 'string') continue
    const status =
      hub.channelHandler(id) === sub.lifecycle.owner
        ? 'connected'
        : 'disconnected'
    members.push({ channelId: id, userId, status })
  }
  await owner.send(frame(input, { type: 'joined', members }))
  if (current()) await publish(member)
}
