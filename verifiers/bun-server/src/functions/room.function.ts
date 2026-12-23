import {
  createRealtimeRoom,
  RoomError,
  type RoomRequest,
  type RoomSnapshot,
} from '@pikku/core/realtime'
import { pikkuSessionlessFunc } from '#pikku/function'

const seats = new Map([
  ['ticket-one', { id: 'one', name: 'One', writable: true }],
  ['ticket-two', { id: 'two', name: 'Two', writable: true }],
  ['ticket-view', { id: 'viewer', name: 'Viewer', writable: false }],
])

const counter = createRealtimeRoom<number, number, string, string>({
  initial: 0,
  authorize(ticket) {
    const seat = seats.get(ticket)
    return seat && { ...seat, kind: 'human' }
  },
  allowStale: () => true,
  apply: (total, add) => total + add,
})

export const editCounter = pikkuSessionlessFunc<
  { ticket: string; tab: string; id: string; base: number; add: number },
  { total: number; version: number; accepted?: number; refused?: string }
>({
  auth: false,
  func: async (_, { ticket, tab, id, base, add }) => {
    try {
      const result = await counter.handle(
        ticket,
        id
          ? { type: 'edit', connectionId: tab, id, base, operation: add }
          : { type: 'sync', connectionId: tab }
      )
      return {
        total: result.state!,
        version: result.version,
        accepted: result.receipt?.version,
      }
    } catch (error) {
      if (!(error instanceof RoomError)) throw error
      return { total: -1, version: -1, refused: error.code }
    }
  },
})

export const liveCounter = pikkuSessionlessFunc<
  { ticket: string; request: RoomRequest<number, string> },
  RoomSnapshot<number, string>
>({
  auth: false,
  func: async (_, { ticket, request }) => counter.handle(ticket, request),
})

// End the connection cleanly, as when a server drains during a deployment.
export const endStream = pikkuSessionlessFunc<void, { tick: number } | void>(
  async (_services, _input, { channel }) => {
    if (!channel) throw new Error('Expected SSE')
    setTimeout(() => {
      void channel.send({ tick: 1 })
    }, 15)
    setTimeout(() => {
      void channel.close()
    }, 100)
  }
)
