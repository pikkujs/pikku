import { wireChannel } from '#pikku/channel'
import {
  rememberChannelValue,
  readChannelValue,
  watchChannelUpdates,
  publishChannelUpdate,
  revokeChannelLogin,
} from '../functions/channel.functions.js'

wireChannel({
  name: 'editor',
  route: '/editor',
  auth: true,
  // A cold dev-server restart can spend up to 120s rebuilding the app.
  // The shortSession channel below checks the actual expiry boundary.
  heartbeat: { interval: '200ms', timeout: '150s' },
  resume: true,
  onMessageWiring: {
    action: {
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
  route: '/heartbeat',
  auth: false,
  heartbeat: { interval: '200ms', timeout: '1s' },
  onMessageWiring: { action: { read: readChannelValue } },
})
