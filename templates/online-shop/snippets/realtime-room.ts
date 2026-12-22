// @snippet start realtimeRoom
import {
  createRealtimeRoom,
  connectRealtimeRoom,
  RoomError,
  type RoomClientOptions,
} from '@pikku/core/realtime'

type Session = { userId: string; canReview: boolean; canEdit: boolean }

export const reviewRoom = (publish: () => Promise<void>) =>
  createRealtimeRoom<number, number, Session, { line: number }>({
    initial: 0,
    authorize: (session) =>
      session.canReview
        ? {
            id: session.userId,
            name: session.userId,
            writable: session.canEdit,
            kind: 'human',
          }
        : undefined,
    apply(count, increment) {
      if (!Number.isSafeInteger(increment)) throw new RoomError('invalid')
      return count + increment
    },
    allowStale: () => true,
    notify: publish,
  })

export const followReview = (
  transport: RoomClientOptions<number, number, { line: number }>
) => connectRealtimeRoom(transport)
// @snippet end realtimeRoom
