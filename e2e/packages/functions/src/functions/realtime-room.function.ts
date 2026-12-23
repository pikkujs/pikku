import { ForbiddenError } from '@pikku/core/errors'
import type { CoreUserSession } from '@pikku/core/types'
import {
  createRealtimeRoom,
  RoomError,
  type RoomRequest,
  type RoomSnapshot,
} from '@pikku/core/realtime'
import { pikkuFunc } from '#pikku/function'

const counter = createRealtimeRoom<number, number, CoreUserSession, string>({
  initial: 0,
  authorize: ({ userId, readonly }) =>
    userId
      ? { id: userId, name: userId, kind: 'human', writable: !readonly }
      : undefined,
  apply: (value, delta) => {
    if (!Number.isSafeInteger(delta) || !Number.isSafeInteger(value + delta)) {
      throw new RoomError('invalid')
    }
    return value + delta
  },
  validatePresence: (location) => {
    if (typeof location !== 'string' || location.length > 64) {
      throw new RoomError('invalid')
    }
    return location
  },
})

/** One shared resource. Its members and authors come from the server session. */
export const sharedCounter = pikkuFunc<
  { request: RoomRequest<number, string> },
  { snapshot?: RoomSnapshot<number, string>; conflict?: boolean }
>({
  auth: true,
  expose: true,
  func: async (_services, { request }, { session }) => {
    try {
      return { snapshot: await counter.handle(session, request) }
    } catch (error) {
      if (error instanceof RoomError && error.code === 'forbidden') {
        throw new ForbiddenError()
      }
      if (error instanceof RoomError && error.code === 'conflict') {
        return { conflict: true }
      }
      throw error
    }
  },
})
