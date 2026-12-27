import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ChannelRooms, ROOM_FRAME } from '../src/rooms.js'

const member = { channelId: 'a', userId: 'alice', status: 'connected' }
function setup() {
  const sent: string[] = []
  const rooms = new ChannelRooms((frame) => sent.push(frame))
  const receive = (reply: object) =>
    rooms.receive(
      ROOM_FRAME +
        JSON.stringify({ roomId: 'sheet', instanceId: '123', ...reply })
    )
  return { rooms, receive, sent }
}

test('duplicate joins and leaves share a request, and an old handle cannot leave a later join', async () => {
  const { rooms, receive, sent } = setup()
  const first = rooms.join('sheet', '123')
  const second = rooms.join('sheet', '123')
  receive({ type: 'joined', members: [member] })
  const room = await first
  assert.equal(room, await second)
  const leaving = Promise.all([room.leave(), room.leave()])
  receive({ type: 'left' })
  await leaving
  assert.deepEqual(room.members.get(), {})
  const next = rooms.join('sheet', '123')
  receive({ type: 'joined', members: [member] })
  await room.leave()
  assert.equal(sent.length, 3)
  assert.deepEqual((await next).members.get('a'), member)
})

test('an interrupted request rejects and only established memberships retry', async () => {
  const { rooms, receive, sent } = setup()
  const ok = rooms.join('sheet', '123')
  receive({ type: 'joined', members: [member] })
  const room = await ok
  const interrupted = rooms.join('sheet', '456')
  rooms.disconnect(true)
  await assert.rejects(interrupted, /closed/)
  rooms.reconnect()
  assert.deepEqual(sent, [sent[0], sent[1], sent[0]])
  receive({ type: 'denied' })
  assert.deepEqual(room.members.get(), {})
  rooms.reconnect()
  assert.equal(sent.length, 3)
})

test('rejoining many rooms sends only one frame before the handshake finishes', async () => {
  const { rooms, receive, sent } = setup()
  for (let i = 0; i < 20; i++) {
    const joined = rooms.join('sheet', String(i))
    receive({ type: 'joined', instanceId: String(i), members: [member] })
    await joined
  }
  rooms.disconnect(true)
  sent.length = 0
  rooms.reconnect()
  assert.equal(sent.length, 1)
  receive({ type: 'denied', instanceId: '0' })
  assert.equal(sent.length, 20)
})

test('location keys are data and edits require an authorized live membership', async () => {
  const { rooms, receive, sent } = setup()
  const joined = rooms.join('sheet', '123')
  receive({
    type: 'joined',
    members: [member],
    locations: { a: { ['__proto__']: 1 } },
  })
  const room = await joined
  assert.equal(room.locations.get('a')?.['__proto__'], 1)
  const edit = room.locations.delete('__proto__')
  rooms.disconnect(true)
  await assert.rejects(edit, /disconnected/)
  rooms.reconnect()
  await assert.rejects(room.locations.clear(), /active/)
  assert.equal(sent.length, 3)
  receive({ type: 'denied' })
  assert.deepEqual(room.locations.get(), {})
  await assert.rejects(room.locations.set('x', 1), /active/)
})

test('a queued cursor cannot escape after a disconnect', async () => {
  const { rooms, receive, sent } = setup()
  const join = rooms.join('sheet', '123')
  receive({ type: 'joined', members: [member], cursors: { a: 0 } })
  const room = await join
  assert.equal(room.cursor.get('a'), 0)
  const move = room.cursor.set(1)
  assert.equal(move, room.cursor.set(2))
  rooms.disconnect(true)
  await assert.rejects(move, /interrupted/)
  await assert.rejects(room.cursor.set(3), /active/)
  assert.deepEqual(room.cursor.get(), {})
  assert.equal(sent.length, 1)
})

test('silent renewal and late cleanup cannot displace a newer lock', async () => {
  const { rooms, receive } = setup()
  const join = rooms.join('sheet', '123')
  const lock = { key: 'A1', channelId: 'a', token: 1, expiresAt: 100 }
  receive({ type: 'joined', members: [member], locks: [lock] })
  const room = await join
  const seen: unknown[] = []
  const stop = room.locks.subscribe('A1', (change) => seen.push(change))
  receive({ type: 'lock', update: { ...lock, expiresAt: 200 } })
  assert.equal(room.locks.get('A1')?.expiresAt, 200)
  assert.equal(seen.length, 0)
  receive({ type: 'lock', update: { ...lock, token: 2, expiresAt: 300 } })
  receive({ type: 'lock', update: { ...lock, expiresAt: undefined } })
  assert.deepEqual(room.locks.get('A1'), { channelId: 'a', expiresAt: 300 })
  assert.equal(seen.length, 1)
  stop()
})

test('a denied rejoin lets the next queued room recover', async () => {
  const { rooms, receive, sent } = setup()
  const first = rooms.join('sheet', '123')
  receive({ type: 'joined', members: [member] })
  const second = rooms.join('sheet', '456')
  receive({ type: 'joined', instanceId: '456', members: [member] })
  rooms.disconnect(true)
  rooms.reconnect()
  receive({ type: 'denied' })
  assert.equal(
    JSON.parse(sent.at(-1)!.slice(ROOM_FRAME.length)).instanceId,
    '456'
  )
  receive({ type: 'joined', instanceId: '456', members: [member] })
  assert.deepEqual((await first).members.get(), {})
  assert.deepEqual((await second).members.get('a'), member)
})

test('joining during resume waits for the current snapshot even with the same members', async () => {
  const { rooms, receive, sent } = setup()
  const first = rooms.join('sheet', '123')
  receive({ type: 'joined', members: [member] })
  const room = await first
  rooms.disconnect(true)
  rooms.reconnect()
  const resumed = rooms.join('sheet', '123').then((current) =>
    current.locations.set('active', 'C4')
  )
  // No roster change signals the rejoin. The acknowledgement must do it.
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(sent.length, 2)
  receive({ type: 'joined', members: [member] })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(sent.length, 3)
  receive({ type: 'result', requestId: 1 })
  await resumed
  rooms.disconnect(true)
  rooms.reconnect()
  const denied = rooms.join('sheet', '123')
  receive({ type: 'denied' })
  await assert.rejects(denied, /denied/)
  assert.deepEqual(room.members.get(), {})
})
