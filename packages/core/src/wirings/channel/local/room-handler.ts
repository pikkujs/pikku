import { pikkuState } from '../../../pikku-state.js'
import { runPermissions, type PermissionWire } from '../../../permissions.js'
import { verifyScopes, withLiveScopes } from '../../../scopes.js'
import { secretlessView } from '../../../services/secretless.js'
import type { SessionService } from '../../../services/user-session-service.js'
import type {
  CoreServices,
  CoreUserSession,
} from '../../../types/core.types.js'
import type { PikkuChannelHandler } from '../channel.types.js'
import type { RoomDefinition, RoomInput } from '../define-room.js'
import { getEventHubDistributor } from '../event-hub/runtime.js'
import { TypedCacheService } from '../../../services/typed-cache-service.js'
import { assertRoomLock, handleRoomAction } from './room-actions.js'
import {
  ROOM_FRAME,
  joinRoom,
  leaveRoom,
  topicFor,
} from './room-subscriptions.js'

// A reload replaces routes one at a time. Resolve the current policy on
// every authorization and fail closed while definitions disagree.
export function getChannelRoom(
  channelName: string,
  roomId: string
): RoomDefinition | undefined {
  const channels = pikkuState(null, 'channel', 'channels')
  const definition = channels
    .get(channelName)
    ?.rooms?.find((room) => room.id === roomId)
  if (!definition) return
  for (const channel of channels.values()) {
    if (
      channel.rooms?.some(
        (other) => other.id === roomId && other !== definition
      )
    )
      return
  }
  return definition
}

export function roomHandler(
  channelName: string,
  owner: PikkuChannelHandler,
  services: CoreServices,
  userSession: SessionService<CoreUserSession>
) {
  const channel = owner.getChannel()
  if (
    pikkuState(null, 'channel', 'channels')
      .get(channelName)
      ?.rooms?.some((room) => room.locks)
  ) {
    channel.rooms = {
      get: (roomId, instanceId) => ({
        locks: {
          assertOwnership: async (key) => {
            const hub = getEventHubDistributor()?.internal
            if (!hub || !getChannelRoom(channelName, roomId)?.locks)
              throw new Error('Room locks unavailable')
            const topic = topicFor(
              { roomId, instanceId },
              userSession.get()?.orgId
            )
            return assertRoomLock(hub, owner, topic, key)
          },
        },
      }),
    }
  }
  const run = async (frame: string) => {
    const hub = getEventHubDistributor()?.internal
    if (!hub || hub.channelHandler(channel.channelId) !== owner)
      return channel.close()
    const request = JSON.parse(frame.slice(ROOM_FRAME.length))
    const { type, roomId, instanceId } = request
    if (
      typeof roomId !== 'string' ||
      typeof instanceId !== 'string' ||
      (type !== 'join' && type !== 'leave' && type !== 'action')
    )
      return channel.close()
    const input: RoomInput = { roomId, instanceId }
    const session = userSession.get()
    const { orgId, userId } = session ?? {}
    if (type === 'leave') return leaveRoom(hub, owner, input, orgId)
    const allowed = async (
      definition = getChannelRoom(channelName, roomId)
    ) => {
      if (!definition || !userId || !instanceId.trim()) return false
      try {
        const live = await withLiveScopes(
          userSession.get(),
          services.scopeService
        )
        if (live?.userId !== userId || live.orgId !== orgId) return false
        verifyScopes(definition.scopes, live)
        await runPermissions({
          funcPermissions: definition.permissions,
          services: secretlessView(services, 'a permission') as CoreServices,
          wire: { channel, session: live } as PermissionWire,
          data: input,
          label: 'room',
        })
        return true
      } catch {
        return false
      }
    }
    const definition = getChannelRoom(channelName, roomId)
    if (
      !userId ||
      !definition ||
      (definition.locks && !services.leaseService) ||
      !(await allowed(definition))
    )
      return leaveRoom(hub, owner, input, orgId, true)
    if (!services.cache)
      throw new Error('Room membership requires the cache service')
    if (type === 'action') {
      return handleRoomAction(hub, owner, input, orgId, definition, request)
    }
    await joinRoom(
      hub,
      TypedCacheService.backendOf(services.cache),
      owner,
      input,
      { ...session, userId },
      () => allowed(),
      definition.locks,
      services.leaseService
    )
  }

  // A slow permission check must not let an earlier join overtake a leave.
  let pending = Promise.resolve()
  return (frame: string) => {
    pending = pending
      .then(() => run(frame))
      .catch(async (error) => {
        services.logger.error('Room request failed', error)
        await channel.close()
      })
    return pending
  }
}
