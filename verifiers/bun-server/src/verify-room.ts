import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { connectRealtimeRoom } from '@pikku/core/realtime'
import { PikkuFetch } from '../.pikku/sdk/api/exposed/pikku-fetch.gen.js'

export async function verifyRoomConnection(port: number) {
  const api = new PikkuFetch({ serverUrl: `http://localhost:${port}` })
  const attempts: string[] = []
  let subscriptions = 0
  let opened = 0
  let beforeOpen = false
  let connected = 0
  let ended = 0
  const room = connectRealtimeRoom<number, number, string>({
    retryMs: 5,
    heartbeatMs: 60_000,
    exchange: async (request) => {
      const result = await api.post('/api/counter/live', {
        ticket: 'ticket-one',
        request,
      })
      if (request.type === 'edit') {
        attempts.push(request.id)
        if (attempts.length === 1) return { ...result, receipt: undefined }
      }
      return result
    },
    subscribe(invalidate, disconnected) {
      subscriptions++
      return api.subscribeToSSE(
        '/api/counter/events',
        () => {
          if (opened <= connected) beforeOpen = true
          connected++
          invalidate()
        },
        (error) => {
          ended++
          disconnected(error)
        },
        () => {
          opened++
          invalidate()
        }
      )
    },
    onSnapshot() {},
  })
  try {
    await room.ready
    const total = room.current!.state
    const saved = await room.edit(4)
    assert.deepEqual(attempts, [saved.id, saved.id])
    assert.equal(room.current!.state, total + 4)
    const limit = Date.now() + 6000
    while (!ended && Date.now() < limit) await delay(20)
    assert.ok(ended, 'Server did not close the first event stream')
    await api.post('/api/counter/live', {
      ticket: 'ticket-two',
      request: {
        type: 'edit',
        connectionId: 'second',
        base: saved.version,
        id: 'during-drain',
        operation: 6,
      },
    })
    while (
      (connected < 2 || room.current!.state !== total + 10) &&
      Date.now() < limit
    )
      await delay(25)
    assert.equal(beforeOpen, false, 'An event arrived before the stream opened')
    assert.ok(
      opened >= 2,
      'Missing the stream-open notification on resubscribe'
    )
    assert.ok(connected >= 2, 'The client did not resubscribe to the stream')
    assert.equal(room.current!.state, total + 10)

    // The proxy hasn't closed its side of the stream, but the live roster was lost.
    const before = subscriptions
    await api.post('/api/counter/live', {
      ticket: 'ticket-one',
      request: { type: 'leave', connectionId: room.connectionId },
    })
    await room.sync()
    assert.equal(
      subscriptions,
      before + 1,
      'The client kept an orphaned subscription'
    )
    assert.equal(room.current!.state, total + 10)
  } finally {
    await room.close()
  }
}
