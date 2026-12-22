import assert from 'node:assert/strict'
import { test } from 'bun:test'
import {
  createRealtimeRoom,
  RoomError,
  type RoomRecord,
  type RoomRequest,
} from '../../../../src/wirings/channel/realtime/index.js'

const authorize = (id: string) =>
  id !== 'guest'
    ? {
        id,
        name: id.toUpperCase(),
        kind: id === 'agent' ? ('agent' as const) : ('human' as const),
        writable: id !== 'reader',
      }
    : undefined
const join = (connectionId: string) => ({ type: 'sync' as const, connectionId })
const edit = (
  connectionId: string,
  id: string,
  base: number,
  operation = 1
) => ({ type: 'edit' as const, connectionId, id, base, operation })
const failure = (code: string) => (error: unknown) =>
  error instanceof RoomError && error.code === code

test('membership is per connection, transient and isolated from committed state', async () => {
  let now = 0
  let revoked = false
  let invalidations = 0
  const room = createRealtimeRoom<number, number, string, string>({
    initial: 0,
    now: () => now,
    ttlMs: 100,
    authorize: (id) => (!revoked ? authorize(id) : undefined),
    apply: (n, v) => n + v,
    notify: () => {
      invalidations++
    },
  })
  await assert.rejects(room.handle('guest', join('x')), failure('forbidden'))
  await room.handle('a', { ...join('1'), presence: 'south' })
  await room.handle('a', join('1'))
  assert.equal(invalidations, 1)
  await room.handle('a', join('2'))
  await assert.rejects(room.handle('b', join('2')), failure('forbidden'))
  await assert.rejects(
    room.handle('reader', edit('3', 'e', 0)),
    failure('forbidden')
  )
  const late = await room.handle('agent', { ...join('4'), since: 0 })
  assert.equal(late.version, 0)
  assert.equal(Object.hasOwn(late, 'state'), false)
  assert.equal(late.members.length, 3)
  assert.equal(late.members[0].presence, 'south')
  assert.equal(late.members[2].actor.kind, 'agent')
  await room.handle('a', { type: 'leave', connectionId: '2' })
  assert.equal((await room.handle('a', join('1'))).members.length, 2)
  now += 101
  assert.equal((await room.handle('a', join('1'))).members.length, 1)
  revoked = true
  await assert.rejects(room.handle('a', join('1')), failure('forbidden'))
  await assert.rejects(
    room.handle('a', edit('1', 'e', 0)),
    failure('forbidden')
  )
})

test('commit before acknowledgement, retries survive restart, no duplicate writes on conflicts', async () => {
  let saved: RoomRecord<number> | undefined
  let transient = true
  let applies = 0
  const open = () =>
    createRealtimeRoom<number, number, string>({
      initial: 0,
      authorize,
      apply: (n, v) => {
        applies++
        return n + v
      },
      allowStale: () => true,
      storage: {
        read: async () => saved,
        commit: async (expected, record) => {
          if (transient) throw new Error('disk full')
          if ((saved?.version ?? 0) !== expected) return false
          saved = structuredClone(record)
          return true
        },
      },
    })
  const a = open()
  const msg = edit('1', 'e', 0)
  await assert.rejects(a.handle('a', msg), /disk full/)
  assert.equal((await a.handle('a', join('1'))).state, 0)
  transient = false
  const pair = await Promise.all([
    a.handle('a', msg),
    a.handle('b', edit('2', 'e', 0, 2)),
  ])
  assert.deepEqual(
    pair.map((p) => p.version),
    [1, 2]
  )
  assert.equal(pair[1].state, 3)
  const b = open()
  const retry = await b.handle('a', { ...msg, connectionId: 'reconnected' })
  assert.equal(retry.receipt!.version, 1)
  assert.equal(retry.receipt!.actor.id, 'a')
  assert.equal(retry.state, 3)
  assert.equal(applies, 3)
  await assert.rejects(
    b.handle('a', { ...msg, operation: 9 }),
    failure('id-reuse')
  )
  await assert.rejects(b.handle('a', edit('1', 'x', 3)), failure('conflict'))
})

test('stale edits require a policy and a known base, including after receipt eviction', async () => {
  const room = createRealtimeRoom<number, number, string>({
    initial: 0,
    authorize,
    apply: (n, v) => n + v,
    receiptLimit: 1,
    allowStale: () => true,
  })
  await room.handle('a', edit('a', '1', 0))
  await room.handle('a', edit('a', '2', 1))
  await assert.rejects(room.handle('a', edit('a', '1', 0)), failure('conflict'))
  const strict = createRealtimeRoom<number, number, string>({
    initial: 0,
    authorize,
    apply: (n, v) => n + v,
  })
  await strict.handle('b', edit('b', '1', 0))
  await assert.rejects(
    strict.handle('a', edit('a', '1', 0)),
    failure('conflict')
  )
  await assert.rejects(
    strict.handle('a', {} as RoomRequest<number>),
    failure('invalid')
  )
  assert.equal((await room.handle('a', join('a'))).state, 2)
})

test('untrusted input and failed reducers cannot change snapshots or impersonate participants', async () => {
  const room = createRealtimeRoom<{ n: number }, number, string>({
    initial: { n: 0 },
    authorize,
    apply(state) {
      state.n++
      throw new Error('rejected')
    },
  })
  const a = await room.handle('a', join('1'))
  a.state!.n = 8
  a.members[0].actor.name = 'Fake'
  await assert.rejects(room.handle('a', edit('1', 'e', 0)), /rejected/)
  const b = await room.handle('b', join('2'))
  assert.equal(b.state!.n, 0)
  assert.equal(b.members[0].actor.name, 'A')
})

test('two owners cannot acknowledge different operations for the same revision', async () => {
  let saved: RoomRecord<number> | undefined
  const open = () =>
    createRealtimeRoom<number, number, string>({
      initial: 0,
      authorize,
      apply: (n, v) => n + v,
      storage: {
        read: () => saved,
        commit: (base, next) => {
          if ((saved?.version ?? 0) !== base) return false
          saved = next
          return true
        },
      },
    })
  const a = open()
  const b = open()
  const results = await Promise.allSettled([
    a.handle('a', edit('a', '1', 0)),
    b.handle('b', edit('b', '2', 0, 2)),
  ])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(
    (await a.handle('a', join('a'))).state,
    (await b.handle('b', join('b'))).state
  )
  assert.equal(saved?.version, 1)
})
