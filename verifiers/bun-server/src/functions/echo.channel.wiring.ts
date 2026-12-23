import type { StandardSchemaV1 } from '@standard-schema/spec'
import { defineRoom, wireChannel } from '#pikku/channel'
import { onConnect } from './echo.channel.js'

const coordinate: StandardSchemaV1<number, number> = {
  '~standard': {
    version: 1,
    vendor: 'echo',
    validate: (value) =>
      typeof value === 'number'
        ? { value }
        : { issues: [{ message: 'Expected a coordinate' }] },
  },
}

const echoRoom = defineRoom({
  id: 'echo',
  locations: coordinate,
  cursor: coordinate,
  locks: true,
  name: 'Echo',
  description: 'Channel membership for a named echo test',
  permissions: {
    access: async (_services, { roomId, instanceId }) =>
      roomId === 'echo' && instanceId.startsWith('test-'),
  },
})

export const locationSchema: typeof coordinate | undefined = echoRoom.locations

export const cursorSchema: typeof coordinate | undefined = echoRoom.cursor
wireChannel({
  rooms: [echoRoom],
  name: 'echo',
  route: '/ws/echo',
  onConnect,
})
