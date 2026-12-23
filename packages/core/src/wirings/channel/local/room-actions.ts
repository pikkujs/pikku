import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { PikkuChannelHandler } from '../channel.types.js'
import type { RoomDefinition, RoomInput } from '../define-room.js'
import type { EventHubDistributor } from '../event-hub/event-hub-distributor.js'
import {
  type Presence,
  frame,
  subscriptionFor,
  topicFor,
} from './room-subscriptions.js'

type Action = {
  requestId: number
  action: string
  key?: string
  value?: unknown
}

async function validate(schema: StandardSchemaV1 | undefined, value: unknown) {
  if (!schema) throw new Error('Unsupported room operation')
  const result = await schema['~standard'].validate(value)
  if (result.issues || result.value === undefined)
    throw new Error('Invalid room value')
  return result.value
}

async function updatePresence(
  definition: RoomDefinition,
  before: Presence,
  request: Action
): Promise<Presence> {
  const { action, key, value } = request
  if (definition.cursor && action === 'cursor.clear') return { cursor: {} }
  if (action === 'cursor.set')
    return { cursor: { value: await validate(definition.cursor, value) } }
  if (!definition.locations) throw new Error('Locations disabled')
  const locations = new Map(Object.entries(before.locations ?? {}))
  if (action === 'locations.clear') locations.clear()
  else if (typeof key !== 'string' || !key.trim())
    throw new Error('Missing location key')
  else if (action === 'locations.set')
    locations.set(key, await validate(definition.locations, value))
  else if (action === 'locations.delete') locations.delete(key)
  else throw new Error('Unknown operation')
  return { locations: Object.fromEntries(locations) }
}

function ownedSubscription(
  hub: EventHubDistributor,
  owner: PikkuChannelHandler,
  topic: string
) {
  const { channelId } = owner.getChannel()
  const sub = subscriptionFor(hub, topic, channelId)
  if (sub?.owner === owner && hub.channelHandler(channelId) === owner)
    return sub
}

export async function assertRoomLock(
  hub: EventHubDistributor,
  owner: PikkuChannelHandler,
  topic: string,
  key: string
) {
  const sub = ownedSubscription(hub, owner, topic)
  if (!sub?.locks || !(await sub.recheck()))
    throw new Error('Room membership required')
  const token = await sub.locks.assertOwnership(key)
  if (ownedSubscription(hub, owner, topic) !== sub)
    throw new Error('Room membership ended')
  return token
}

export async function handleRoomAction(
  hub: EventHubDistributor,
  owner: PikkuChannelHandler,
  input: RoomInput,
  orgId: string | undefined,
  definition: RoomDefinition,
  request: Action
) {
  const topic = topicFor(input, orgId)
  const { channelId } = owner.getChannel()
  const reply = { type: 'result', requestId: request.requestId }
  const subscription = ownedSubscription(hub, owner, topic)
  if (!subscription || !Number.isSafeInteger(request.requestId))
    return owner.send(frame(input, { ...reply, error: true }))
  try {
    const { action, key, value } = request
    if (action === 'locks.acquire' || action === 'locks.release') {
      if (
        !definition.locks ||
        !subscription.locks ||
        typeof key !== 'string' ||
        !key.trim() ||
        (action === 'locks.release' && !Number.isSafeInteger(value))
      )
        throw new Error('Invalid lock operation')
      const result =
        action === 'locks.acquire'
          ? await subscription.locks.acquire(key)
          : await subscription.locks.release(key, value as number)
      return owner.send(frame(input, { ...reply, value: result }))
    }
    const patch = await updatePresence(
      definition,
      subscription.presence,
      request
    )
    await subscription.update(patch)
    await hub.publish(
      topic,
      frame(input, { type: 'presence', channelId, ...patch })
    )
  } catch {
    return owner.send(frame(input, { ...reply, error: true }))
  }
  await owner.send(frame(input, reply))
}
