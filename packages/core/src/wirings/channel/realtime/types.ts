export type RoomActor = {
  id: string
  name: string
  kind: 'human' | 'agent'
  writable: boolean
}

export type RoomMember<Presence = unknown> = {
  actor: RoomActor
  connectionId: string
  presence?: Presence
}

export type RoomEdit<Operation> = {
  type: 'edit'
  connectionId: string
  id: string
  base: number
  operation: Operation
}

export type RoomRequest<Operation, Presence = unknown> =
  | { type: 'sync'; connectionId: string; since?: number; presence?: Presence }
  | RoomEdit<Operation>
  | { type: 'leave'; connectionId: string }

export type RoomReceipt = {
  actor: RoomActor
  id: string
  version: number
  at: number
}

export type RoomSnapshot<State, Presence = unknown> = {
  version: number
  /** Omitted only when the caller supplied the current version. */
  state?: State
  self: RoomActor
  /** Changes when this connection rejoins after a restart or expiry. */
  membershipId?: string
  members: RoomMember<Presence>[]
  receipt?: RoomReceipt
}

export type RoomRecord<State> = {
  state: State
  version: number
  receipts: (RoomReceipt & { digest: string })[]
}

export type RoomContext = RoomReceipt & {
  base: number
  connectionId: string
}

type MaybePromise<T> = T | Promise<T>

export type RoomStorage<State, Operation> = {
  read(): MaybePromise<RoomRecord<State> | undefined>
  /** Atomically save state and receipts. Return false if the head has moved. */
  commit(
    expectedVersion: number,
    next: RoomRecord<State>,
    edit: RoomEdit<Operation>,
    context: RoomContext
  ): MaybePromise<boolean>
}

export type RealtimeRoomOptions<
  State,
  Operation,
  Session,
  Presence = unknown,
> = {
  initial: State
  /** Resolve from a trusted server session for this resource on every call. */
  authorize(session: Session): MaybePromise<RoomActor | null | undefined>
  apply(
    state: State,
    operation: Operation,
    context: RoomContext
  ): MaybePromise<State>
  /** Explicitly opt in to merging a stale edit. Absent means refuse. */
  allowStale?(
    state: State,
    operation: Operation,
    context: RoomContext
  ): MaybePromise<boolean>
  validatePresence?(presence: Presence, actor: RoomActor): Presence
  storage?: RoomStorage<State, Operation>
  /** Publish an invalidation on a server-derived Event Hub topic. */
  notify?(event: {
    type: 'presence' | 'edit'
    version: number
  }): MaybePromise<void>
  onNotifyError?(error: unknown): void
  ttlMs?: number
  receiptLimit?: number
  maxConnections?: number
  now?: () => number
}

export type RealtimeRoom<State, Operation, Session, Presence = unknown> = {
  handle(
    session: Session,
    request: RoomRequest<Operation, Presence>
  ): Promise<RoomSnapshot<State, Presence>>
  /** Remove expired connections and return the remaining connection count. */
  sweep(): Promise<number>
}
