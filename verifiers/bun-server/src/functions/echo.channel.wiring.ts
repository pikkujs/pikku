import { defineRoom, wireChannel } from '#pikku/channel'
import { onConnect } from './echo.channel.js'

const echoRoom = defineRoom({
  id: 'echo',
  name: 'Echo',
  description: 'Channel membership for a named echo test',
  permissions: {
    access: async (_services, { roomId, instanceId }) =>
      roomId === 'echo' && instanceId.startsWith('test-'),
  },
})

wireChannel({
  rooms: [echoRoom],
  name: 'echo',
  route: '/ws/echo',
  onConnect,
})
