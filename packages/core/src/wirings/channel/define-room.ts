import { parseDurationString } from '../../time-utils.js'
import type { StandardSchemaV1 } from '@standard-schema/spec'
import type {
  CorePermissionGroup,
  CorePikkuPermission,
} from '../../function/functions.types.js'

/** The address a room permission checks. Identity comes from the session. */
export type RoomInput = { roomId: string; instanceId: string }

/** Shared access policy and capabilities for every instance of a named room. */
export type RoomDefinition<
  Permission = CorePikkuPermission<RoomInput>,
  Locations extends StandardSchemaV1 = StandardSchemaV1,
  Cursor extends StandardSchemaV1 = StandardSchemaV1,
> = {
  id: string
  name: string
  description: string
  locations?: Locations
  cursor?: Cursor
  locks?: true | { ttl: string }
  scopes?: readonly string[]
  permissions?: CorePermissionGroup<Permission>
}

export function lockLifetime(locks: NonNullable<RoomDefinition['locks']>) {
  const ttl = parseDurationString(locks === true ? '30s' : locks.ttl)
  if (ttl < 3 || ttl > 2147483647)
    throw new Error(
      'Room lock TTL must fit a timer and three renewal intervals'
    )
  return ttl
}

/** Declare once and share the same definition across participating channels. */
export function defineRoom<
  const Id extends string,
  Permission = CorePikkuPermission<RoomInput>,
  Locations extends StandardSchemaV1 = StandardSchemaV1,
  Cursor extends StandardSchemaV1 = StandardSchemaV1,
>(definition: RoomDefinition<Permission, Locations, Cursor> & { id: Id }) {
  if (!definition.id.trim()) throw new Error('A room requires an id')
  if (definition.locks) lockLifetime(definition.locks)
  return definition
}
