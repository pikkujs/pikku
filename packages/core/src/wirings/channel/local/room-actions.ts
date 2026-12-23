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

export async function handleRoomAction(
  hub: EventHubDistributor,
  owner: PikkuChannelHandler,
  input: RoomInput,
  orgId: string | undefined,
  definition: RoomDefinition | undefined,
  request: Action
) {
  const topic = topicFor(input, orgId)
  const { channelId } = owner.getChannel()
  const reply = { type: 'result', requestId: request.requestId }
  const subscription = subscriptionFor(hub, topic, channelId)
  if (
    !definition ||
    !subscription ||
    subscription.owner !== owner ||
    !Number.isSafeInteger(request.requestId)
  )
    return owner.send(frame(input, { ...reply, error: true }))
  try {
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
