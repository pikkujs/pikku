import { z } from 'zod'
import { pikkuPermission } from '#pikku/auth'
import { defineRoom, wireChannel } from '#pikku/channel'
import {
  checkChannelLock,
  rememberChannelValue,
  readChannelValue,
  watchChannelUpdates,
  publishChannelUpdate,
  revokeChannelLogin,
} from '../functions/channel.functions.js'

const canViewSheet = pikkuPermission<{ instanceId: string }>(
  async (_services, { instanceId }) => instanceId !== 'private'
)

// @snippet start sheetRoom
export const sheetRoom = defineRoom({
  locks: { ttl: '900ms' },
  cursor: z.object({ x: z.number(), y: z.number(), t: z.number() }),
  locations: z.object({ sheet: z.string(), cell: z.string() }),
  id: 'sheet',
  name: 'Spreadsheet',
  description: 'Live spreadsheet collaboration',
  scopes: ['updates'],
  permissions: { access: canViewSheet },
})
// @snippet end sheetRoom

wireChannel({
  name: 'editor',
  rooms: [
    sheetRoom,
    defineRoom({
      id: 'roster',
      name: 'Roster',
      description: 'Membership only',
      scopes: ['updates'],
    }),
  ],
  route: '/editor',
  auth: true,
  // A cold dev-server restart can spend up to 120s rebuilding the app.
  // The shortSession channel below checks the actual expiry boundary.
  heartbeat: { interval: '200ms', timeout: '150s' },
  resume: true,
  onMessageWiring: {
    action: {
      ownership: checkChannelLock,
      remember: rememberChannelValue,
      read: readChannelValue,
      watch: watchChannelUpdates,
      publish: publishChannelUpdate,
      logout: revokeChannelLogin,
    },
  },
})

wireChannel({
  name: 'shortSession',
  rooms: [sheetRoom],
  route: '/short-session',
  auth: true,
  heartbeat: { interval: '200ms', timeout: '1s' },
  resume: true,
  onMessageWiring: {
    action: { remember: rememberChannelValue, read: readChannelValue },
  },
})

wireChannel({
  name: 'heartbeat',
  rooms: [sheetRoom],
  route: '/heartbeat',
  auth: false,
  heartbeat: { interval: '200ms', timeout: '1s' },
  onMessageWiring: { action: { read: readChannelValue } },
})
