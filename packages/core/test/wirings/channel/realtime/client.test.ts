import { test } from 'bun:test'
import assert from 'node:assert/strict'
import {
  connectRealtimeRoom,
  createRealtimeRoom,
  RoomError,
} from '../../../../src/wirings/channel/realtime/index.js'

test('two clients recover after an interrupted edit, show conflicts and remove a single tab', async () => {
  const handlers = new Set<() => void>()
  const server = createRealtimeRoom<number, number, string, string>({
    initial: 0,
    authorize: (id) => ({ id, name: id, writable: true, kind: 'human' }),
    apply: (n, v) => n + v,
    notify() {
      for (const f of handlers) f()
    },
  })
  let lost = true
  const states: Record<string, number[]> = { a: [], b: [] }
  const client = (id: string) =>
    connectRealtimeRoom<number, number, string>({
      retryMs: 1,
      exchange: async (req) => {
        const result = await server.handle(id, req)
        if (req.type === 'edit' && lost) {
          lost = false
          throw new Error('lost acknowledgement')
        }
        return result
      },
      subscribe(invalidate) {
        handlers.add(invalidate)
        return {
          close: () => {
            handlers.delete(invalidate)
          },
        }
      },
      onSnapshot: (view) => {
        states[id].push(view.state)
      },
    })
  const a = client('a')
  const b = client('b')
  try {
    await Promise.all([a.ready, b.ready])
    a.setPresence('left')
    const receipt = await a.edit(3)
    assert.equal(receipt.version, 1)
    await b.sync()
    assert.equal(b.current!.state, 3)
    assert.equal(
      b.current!.members.find((m) => m.actor.id === 'a')!.presence,
      'left'
    )
    await assert.rejects(
      b.edit(1, { base: 0 }),
      (e: unknown) => e instanceof RoomError && e.code === 'conflict'
    )
    await b.edit(2)
    await a.sync()
    assert.equal(a.current!.state, 5)
    assert.equal(states.a.at(-1), states.b.at(-1))
    await a.close()
    await b.sync()
    assert.equal(b.current!.members.length, 1)
  } finally {
    await Promise.all([a.close(), b.close()])
  }
  assert.equal(handlers.size, 0)
})

test('an incomplete edit reply does not advance the view and a retry keeps the original receipt even after another edit', async () => {
  const room = createRealtimeRoom<number, number, string>({
    initial: 7,
    authorize: (id) => ({ id, kind: 'human', name: id, writable: true }),
    apply: (n, v) => n + v,
  })
  let attempts = 0
  const views: number[] = []
  const client = connectRealtimeRoom<number, number>({
    retryMs: 1,
    exchange: async (req) => {
      const result = await room.handle('a', req)
      if (req.type !== 'edit') return result
      assert.equal(req.base, 0)
      assert.equal(req.id, 'first')
      attempts++
      if (attempts === 1) {
        await room.handle('b', {
          type: 'edit',
          id: 'second',
          connectionId: 'b',
          base: 1,
          operation: 5,
        })
        return { ...result, receipt: undefined }
      }
      if (attempts === 2) return { ...result, state: undefined }
      if (attempts === 3)
        return { ...result, receipt: { ...result.receipt!, id: 'wrong' } }
      return result
    },
    onSnapshot: (v) => {
      views.push(v.state)
    },
  })
  try {
    await client.ready
    const saved = await client.edit(2, { id: 'first' })
    assert.equal(saved.version, 1)
    assert.equal(attempts, 4)
    assert.equal(client.current?.version, 2)
    assert.deepEqual(views, [7, 14])
  } finally {
    await client.close()
  }
})

test('exhausted or stale replies cannot associate an old value with a new revision', async () => {
  let total = 0
  const room = createRealtimeRoom<number, number, string>({
    initial: 0,
    authorize: (id) => ({ id, name: id, kind: 'human', writable: true }),
    apply: (n, v) => {
      total++
      return n + v
    },
  })
  let mode = 'incomplete'
  const client = connectRealtimeRoom<number, number>({
    retries: 1,
    retryMs: 1,
    exchange: async (req) => {
      const result = await room.handle('a', req)
      if (req.type === 'edit' && mode === 'incomplete')
        return {
          ...result,
          receipt: { ...result.receipt!, version: result.version + 1 },
        }
      if (req.type === 'sync' && result.version > 0) {
        if (mode === 'incomplete') return { ...result, state: undefined }
        if (mode === 'old') return { ...result, state: 0, version: 0 }
      }
      return result
    },
    onSnapshot() {},
  })
  try {
    await client.ready
    await assert.rejects(client.edit(2), /acknowledgement/i)
    assert.equal(total, 1)
    await assert.rejects(client.sync(), /snapshot/i)
    assert.equal(client.current!.version, 0)
    mode = 'complete'
    await client.sync()
    assert.equal(client.current!.version, 1)
    mode = 'old'
    await assert.rejects(client.sync(), /snapshot/i)
    assert.equal(client.current!.state, 2)
    assert.equal(client.current!.version, 1)
  } finally {
    await client.close()
  }
})

test('a replaced room restores presence and replaces a silent stream even when the first reply went missing', async () => {
  const events = new Set<() => void>()
  const spawn = () =>
    createRealtimeRoom<number, number, string, string>({
      initial: 5,
      authorize: (id) => ({ id, kind: 'human', name: id, writable: true }),
      apply: (n, v) => n + v,
      notify() {
        for (const refresh of events) refresh()
      },
    })
  let server = spawn()
  let lost = false
  let opened = 0
  let closed = 0
  const client = connectRealtimeRoom<number, number, string>({
    retryMs: 1,
    exchange: async (req) => {
      const result = await server.handle('a', req)
      if (lost) {
        lost = false
        throw new Error('dropped')
      }
      return result
    },
    subscribe(refresh) {
      opened++
      events.add(refresh)
      return {
        close() {
          closed++
          events.delete(refresh)
        },
      }
    },
    onSnapshot() {},
  })
  try {
    await client.ready
    client.setPresence('draft')
    await client.sync()
    assert.equal(opened, 1)
    events.clear()
    server = spawn()
    lost = true
    await client.sync()
    assert.equal(opened, 2)
    assert.equal(closed, 1)
    assert.equal(events.size, 1)
    assert.equal(client.current!.members[0].presence, 'draft')
    await client.sync()
    assert.equal(opened, 2)
    assert.equal(client.current!.state, 5)
  } finally {
    await client.close()
  }
  assert.equal(closed, 2)
})
