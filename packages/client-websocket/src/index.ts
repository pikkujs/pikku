/**
 * This module provides a wrapper around the Websocket API that integrates with the Pikku framework.
 * It includes types for Channels.
 *
 * @module @pikku/websocket
 */

export type {
  RoomMember,
  RoomMemberChange,
  RoomMembers,
} from './room-members.js'
export type { RoomLocations, RoomLocationChange } from './room-locations.js'
export type { Room, Rooms } from './rooms.js'
export { CorePikkuWebsocket } from './core-pikku-websocket.js'
export { CorePikkuRouteHandler } from './core-pikku-route-handler.js'
export type { RoomCursor, RoomCursorChange } from './room-cursor.js'
export type {
  RoomLock,
  RoomLockChange,
  RoomLocks,
  HeldRoomLock,
} from './room-locks.js'
