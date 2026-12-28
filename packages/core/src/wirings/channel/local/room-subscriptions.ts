import type { SubscriptionLifecycle } from '../event-hub/event-hub.types.js'
import type { CacheService } from '../../../cache/cache-service.js'
import type { CoreUserSession } from '../../../types/core.types.js'
import type { PikkuChannelHandler } from '../channel.types.js'
import { MemberLeases, type LockUpdate } from './room-leases.js'
import type { LeaseService } from '../../../services/lease-service.js'
import {
  lockLifetime,
  type RoomDefinition,
  type RoomInput,
} from '../define-room.js'
import {
  DEFAULT_MAX_SUBSCRIPTION_LIFETIME_MS,
  type LocalEventHub,
} from '../event-hub/event-hub-distributor.js'

// eslint-disable-next-line pikku/no-exported-constants -- Fixed wire protocol shared with the WebSocket peer.
export const ROOM_FRAME = '\u001epikku:room:'

type Member = {
  channelId: string
  userId: string
  status: 'connected' | 'disconnected'
}

export type Presence = {
  cursor?: { value?: unknown }
  locations?: Record<string, unknown>
}

type RoomSubscription = SubscriptionLifecycle & {
  locks?: MemberLeases
  presence: Presence
  update(patch: Presence): Promise<void>
}

export function subscriptionFor(
  hub: LocalEventHub,
  topic: string,
  channelId: string
) {
  return hub.subscriptionLifecycle(channelId, topic) as
    RoomSubscription | undefined
}

export const topicFor = ({ roomId, instanceId }: RoomInput, orgId?: string) =>
  'rooms/' + JSON.stringify([orgId ?? null, roomId, instanceId])

export const frame = (input: RoomInput, body: object) =>
  ROOM_FRAME + JSON.stringify({ ...input, ...body })

export async function leaveRoom(
  hub: LocalEventHub,
  owner: PikkuChannelHandler,
  input: RoomInput,
  orgId?: string,
  denied = false
) {
  const { channelId } = owner.getChannel()
  if (hub.channelHandler(channelId) !== owner) return
  const topic = topicFor(input, orgId)
  const locks = subscriptionFor(hub, topic, channelId)?.locks
  hub.removeSubscription(channelId, topic)
  await locks?.close()
  await owner.send(frame(input, { type: denied ? 'denied' : 'left' }))
}

export async function joinRoom(
  hub: LocalEventHub,
  cache: CacheService,
  owner: PikkuChannelHandler,
  input: RoomInput,
  session: CoreUserSession & { userId: string },
  recheck: () => Promise<boolean>,
  lockConfig?: RoomDefinition['locks'],
  leaseService?: LeaseService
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

  const previous = subscriptionFor(hub, topic, channelId)
  const restored = previous
    ? ((await cache.get(key(channelId))) as (Member & Presence) | undefined)
    : undefined
  const presence: Presence = {
    locations:
      restored?.userId === session.userId
        ? restored.locations
        : previous?.presence.locations,
  }
  const save = (state: Presence) =>
    cache.set(key(channelId), { ...member, ...state }, { ttl })
  await save(presence)
  if (!current()) return
  const locks =
    lockConfig && leaseService
      ? (previous?.locks ??
        new MemberLeases(
          leaseService,
          topic,
          channelId,
          lockLifetime(lockConfig),
          async (update) => {
            await hub.publish(topic, frame(input, { type: 'lock', update }))
          }
        ))
      : undefined
  if (!locks && previous?.locks) await previous.locks.close()
  const lifecycle: RoomSubscription = {
    locks,
    presence,
    async update(patch) {
      const active = () =>
        current() && subscriptionFor(hub, topic, channelId) === lifecycle
      if (!active()) throw new Error('Membership ended')
      await save({ ...presence, ...patch })
      if (!active()) throw new Error('Membership ended')
      Object.assign(presence, patch)
    },
    owner,
    recheck,
    async onSuspend() {
      delete presence.cursor
      const disconnected: Member = { ...member, status: 'disconnected' }
      await Promise.all([
        locks?.suspend(),
        cache.set(key(channelId), { ...disconnected, ...presence }, { ttl }),
        publish(disconnected),
      ])
    },
    async onRemove(revoked: boolean) {
      await Promise.all([
        locks?.close(),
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
  const existing = subscriptionFor(hub, topic, channelId)
  if (existing !== previous) {
    if (!existing) await cache.del(key(channelId))
    if (current()) await owner.send(frame(input, { type: 'denied' }))
    return
  }
  const members: Member[] = []
  const cursors = new Map<string, unknown>()
  const locations = new Map<string, Record<string, unknown>>()
  hub.addSubscription(channelId, topic, { session, lifecycle })
  const held: LockUpdate[] = []
  if (locks && previous?.locks) {
    await locks.resume()
    if (!current() || subscriptionFor(hub, topic, channelId) !== lifecycle)
      return
  }
  const active = hub.subscriptions(topic)
  const now = hub.now()
  for (const sub of active) {
    if (!('lifecycle' in sub)) continue
    if (sub.expiresAt !== undefined && sub.expiresAt <= now) continue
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
    const { presence: state, locks: ownerLocks } =
      sub.lifecycle as RoomSubscription
    if (ownerLocks) held.push(...ownerLocks.snapshot())
    if (status === 'connected' && state.cursor?.value !== undefined)
      cursors.set(id, state.cursor.value)
    if (state.locations) locations.set(id, state.locations)
  }
  await owner.send(
    frame(input, {
      type: 'joined',
      members,
      locks: held,
      locations: Object.fromEntries(locations),
      cursors: Object.fromEntries(cursors),
    })
  )
  if (current()) await publish(member)
}
