import type {
  CorePermissionGroup,
  CorePikkuPermission,
} from '../../function/functions.types.js'

/** The address a room permission checks. Identity comes from the session. */
export type RoomInput = { roomId: string; instanceId: string }

/** Shared access policy and capabilities for every instance of a named room. */
export type RoomDefinition<Permission = CorePikkuPermission<RoomInput>> = {
  id: string
  name: string
  description: string
  scopes?: readonly string[]
  permissions?: CorePermissionGroup<Permission>
}

/** Declare once and share the same definition across participating channels. */
export function defineRoom<
  const Id extends string,
  Permission = CorePikkuPermission<RoomInput>,
>(definition: RoomDefinition<Permission> & { id: Id }) {
  if (!definition.id.trim()) throw new Error('A room requires an id')
  return definition
}
