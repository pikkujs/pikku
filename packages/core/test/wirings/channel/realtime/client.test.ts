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
