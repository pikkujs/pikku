export type RoomErrorCode =
  'forbidden' | 'invalid' | 'conflict' | 'capacity' | 'id-reuse' | 'closed'

/** @example snippet: realtimeRoom */
export class RoomError extends Error {
  constructor(
    public readonly code: RoomErrorCode,
    message: string = code
  ) {
    super(message)
    this.name = 'RoomError'
  }
}
