import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import {
  ChannelHeartbeat,
  heartbeatTiming,
} from '../../../../src/wirings/channel/local/channel-heartbeat.js'

test('channel liveness requires a positive heartbeat shorter than its timeout', () => {
  assert.deepEqual(heartbeatTiming(undefined), {
    timeout: 30000,
    interval: 10000,
  })
  assert.equal(heartbeatTiming(false), undefined)
  for (const heartbeat of ['0s', '30s', '1min', 'bad'])
    assert.throws(() => heartbeatTiming({ interval: heartbeat }))
})

test('only idle sockets are pinged, pong counts as activity and silence expires', async () => {
  let pings = 0,
    closes = 0
  const writes: number[] = []
  const timer = new ChannelHeartbeat(
    { interval: 100, timeout: 500 },
    {
      ping: () => {
        pings++
      },
      close: async () => {
        closes++
      },
      check: async (until) => {
        writes.push(until)
      },
    }
  )
  timer.start()
  try {
    for (let i = 0; i < 6; i++) {
      await wait(30)
      assert.equal(timer.received(), true)
    }
    assert.equal(pings, 0)
    await wait(145)
    assert.ok(pings > 0)
    const before = timer.deadline
    assert.ok(timer.received())
    assert.ok(timer.deadline > before)
    await wait(555)
    assert.equal(writes.at(-1), timer.deadline)
    assert.equal(closes, 1)
    assert.equal(timer.received(), false)
  } finally {
    timer.stop()
  }
})
