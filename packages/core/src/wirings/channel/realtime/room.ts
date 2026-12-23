import { RoomError } from './error.js'
import type {
  RealtimeRoom,
  RealtimeRoomOptions,
  RoomActor,
  RoomEdit,
  RoomMember,
  RoomRecord,
  RoomReceipt,
  RoomRequest,
  RoomSnapshot,
} from './types.js'

const validId = (id: string) =>
  typeof id === 'string' && id.length > 0 && id.length <= 256
const validVersion = (n: number) => Number.isSafeInteger(n) && n >= 0
const check = <O, P>(request: RoomRequest<O, P>) => {
  if (
    !request ||
    !validId(request.connectionId) ||
    !['sync', 'edit', 'leave'].includes(request.type) ||
    (request.type === 'sync' &&
      request.since !== undefined &&
      !validVersion(request.since)) ||
    (request.type === 'edit' &&
      (!validId(request.id) ||
        !validVersion(request.base) ||
        request.operation === undefined))
  )
    throw new RoomError('invalid')
}

const digest = async (value: unknown) => {
  const data = new TextEncoder().encode(JSON.stringify(value))
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

const sameActor = (a: RoomActor, b: RoomActor) =>
  a.id === b.id && a.kind === b.kind
const publicActor = ({ id, name, kind, writable }: RoomActor): RoomActor => ({
  id,
  name,
  kind,
  writable,
})

/**
 * Create one serial writer and presence roster per authorized resource.
 * State and operations must be serializable. Keep ephemeral selections in presence.
 * @example snippet: realtimeRoom
 */
export const createRealtimeRoom = <
  State,
  Operation,
  Session,
  Presence = unknown,
>(
  options: RealtimeRoomOptions<State, Operation, Session, Presence>
): RealtimeRoom<State, Operation, Session, Presence> => {
  const {
    ttlMs = 45_000,
    now = Date.now,
    receiptLimit = 256,
    maxConnections = 256,
    storage,
  } = options
  if (
    ![ttlMs, receiptLimit, maxConnections].every(
      (n) => Number.isSafeInteger(n) && n > 0
    )
  ) {
    throw new RoomError('invalid', 'Expected positive room limits')
  }
  let record: RoomRecord<State> = {
    version: 0,
    state: structuredClone(options.initial),
    receipts: [],
  }
  const members = new Map<
    string,
    { member: RoomMember<Presence>; membershipId: string; expires: number }
  >()
  let tail = Promise.resolve()
  const run = <T>(task: () => Promise<T>) => {
    const next = tail.then(task)
    tail = next.then(
      () => {},
      () => {}
    )
    return next
  }

  const signal = (type: 'presence' | 'edit') => {
    if (!options.notify) return
    const event = { type, version: record.version }
    // A failed broadcast must not turn a durable commit into a rejected edit.
    void Promise.resolve()
      .then(() => options.notify!(event))
      .catch((error) => options.onNotifyError?.(error))
  }
  const expire = () => {
    const count = members.size
    const time = now()
    for (const [id, entry] of members) {
      if (entry.expires <= time) members.delete(id)
    }
    if (count !== members.size) signal('presence')
    return members.size
  }

  const accept = async (actor: RoomActor, edit: RoomEdit<Operation>) => {
    const hash = await digest([edit.base, edit.operation])
    const previous = record.receipts.find(
      (r) => sameActor(r.actor, actor) && edit.id === r.id
    )
    if (previous) {
      if (previous.digest !== hash) throw new RoomError('id-reuse')
      const { id, version, actor, at } = previous
      return { id, version, actor, at }
    }

    // Before the retained window an old retry is indistinguishable from a new edit.
    if (
      edit.base < record.version - record.receipts.length ||
      edit.base > record.version
    ) {
      throw new RoomError('conflict', 'Refresh the room before editing')
    }
    const receipt: RoomReceipt = {
      id: edit.id,
      actor,
      version: record.version + 1,
      at: now(),
    }
    const context = {
      ...receipt,
      base: edit.base,
      connectionId: edit.connectionId,
    }
    const state = structuredClone(record.state)
    if (
      edit.base !== record.version &&
      !(await options.allowStale?.(state, edit.operation, context))
    ) {
      throw new RoomError('conflict', 'The edited resource changed')
    }
    const next: RoomRecord<State> = {
      version: receipt.version,
      state: await options.apply(state, edit.operation, context),
      receipts: [...record.receipts, { ...receipt, digest: hash }].slice(
        -receiptLimit
      ),
    }
    if (
      storage &&
      !(await storage.commit(record.version, next, edit, context))
    ) {
      throw new RoomError('conflict', 'Another writer committed first')
    }
    record = next
    signal('edit')
    return receipt
  }

  const handle = async (
    session: Session,
    request: RoomRequest<Operation, Presence>
  ): Promise<RoomSnapshot<State, Presence>> => {
    check(request)
    const resolved = await options.authorize(session)
    if (
      !resolved ||
      !validId(resolved.id) ||
      (request.type === 'edit' && !resolved.writable)
    ) {
      throw new RoomError('forbidden')
    }
    const actor = publicActor(resolved)
    expire()
    const { connectionId } = request
    const entry = members.get(connectionId)
    if (entry && !sameActor(actor, entry.member.actor))
      throw new RoomError('forbidden')
    if (!entry && request.type !== 'leave' && members.size >= maxConnections) {
      throw new RoomError('capacity')
    }
    if (storage) {
      const loaded = await storage.read()
      if ((loaded?.version ?? 0) < record.version)
        throw new RoomError('conflict', 'Storage is behind')
      if (loaded) record = loaded
    }
    const result: RoomSnapshot<State, Presence> = {
      version: record.version,
      self: actor,
      members: [],
    }
    if (request.type === 'leave') {
      if (members.delete(connectionId)) signal('presence')
    } else {
      const member: RoomMember<Presence> = {
        ...entry?.member,
        actor,
        connectionId,
      }
      if (request.type === 'sync' && request.presence !== undefined) {
        member.presence = options.validatePresence
          ? options.validatePresence(request.presence, actor)
          : request.presence
      }
      if (request.type === 'edit') {
        result.receipt = await accept(actor, request)
        result.version = record.version
      }
      const membershipId = entry?.membershipId ?? crypto.randomUUID()
      members.set(connectionId, {
        member,
        membershipId,
        expires: now() + ttlMs,
      })
      result.membershipId = membershipId
      if (JSON.stringify(entry?.member) !== JSON.stringify(member))
        signal('presence')
    }
    result.members = Array.from(members.values(), ({ member }) => member)
    if (request.type !== 'sync' || request.since !== record.version)
      result.state = record.state
    return structuredClone(result)
  }

  return {
    handle: (session, request) => {
      const input = structuredClone(request)
      return run(() => handle(session, input))
    },
    sweep: () => run(async () => expire()),
  }
}
