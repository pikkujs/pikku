import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import {
  Continuation,
  MemoryResumptions,
  resumeTiming,
} from '../../../../src/wirings/channel/local/resume-store.js'
import type { ChannelResumptionStore } from '../../../../src/wirings/channel/channel-store.js'
import { LocalResumption } from '../../../../src/wirings/channel/local/resumption.js'
import { PikkuLocalChannelHandler } from '../../../../src/wirings/channel/local/local-channel-handler.js'

test('resumption requires a positive heartbeat shorter than its timeout', () => {
  assert.deepEqual(resumeTiming(true), { timeout: 30000, heartbeat: 10000 })
  for (const heartbeat of ['0s', '30s', '1min', 'bad'])
    assert.throws(() => resumeTiming({ heartbeat }))
})

test('continuations bind to the authenticated resource, rotate once and fence stale operations', async () => {
  const store = new MemoryResumptions()
  const original = await Continuation.open(store, 'one', 30000, 'alice/sheet1')
  await original.link.save({ state: 42 })
  assert.ok(
    !(await store.read('one'))?.payload.includes(original.key.split('.')[1]!)
  )
  for (const [binding, key] of [
    ['bob/sheet1', original.key],
    ['alice/sheet2', original.key],
    ['alice/sheet1', 'one.bad'],
  ] as const) {
    const fresh = await Continuation.open(
      store,
      crypto.randomUUID(),
      30000,
      binding,
      key
    )
    assert.equal(fresh.resumed, false)
    assert.equal(fresh.link.saved.state, undefined)
  }
  const claims = await Promise.all(
    ['two', 'three'].map((id) =>
      Continuation.open(store, id, 30000, 'alice/sheet1', original.key)
    )
  )
  assert.equal(claims.filter((c) => c.resumed).length, 1)
  const winner = claims.find((c) => c.resumed)!
  assert.equal(winner.link.id, 'one')
  assert.equal(winner.link.saved.state, 42)
  assert.notEqual(winner.key, original.key)
  assert.equal(await original.link.current(), false)
  await assert.rejects(original.link.save({ state: 5 }))
  assert.equal(await original.link.remove(), false)
  assert.equal(await winner.link.current(), true)
  const replay = await Continuation.open(
    store,
    'four',
    30000,
    'alice/sheet1',
    original.key
  )
  assert.equal(replay.resumed, false)
})

test('expiry is last confirmed activity plus timeout even if no close ran', async () => {
  const store = new MemoryResumptions()
  const first = await Continuation.open(store, 'a', 10000, 'alice')
  await first.link.save({ lastHeartbeat: Date.now() - 10001 })
  assert.ok((await store.read('a'))!.expiresAt > Date.now())
  const next = await Continuation.open(store, 'b', 10000, 'alice', first.key)
  assert.equal(next.resumed, false)
  assert.equal(next.link.id, 'b')
})

const control = '\u001epikku:'
async function open(
  store: ChannelResumptionStore,
  id: string,
  key = '',
  heartbeat = 5000,
  timeout = 30000
) {
  const frames: string[] = []
  const errors: unknown[] = []
  const handler = new PikkuLocalChannelHandler(id, 'sheet', {})
  handler.registerOnSend((frame) => frames.push(String(frame)))
  const resumption = new LocalResumption(handler, {
    store,
    binding: 'alice/sheet1',
    heartbeat,
    timeout,
    authorized: () => true,
    onError: (error) => errors.push(error),
    initialize: async () => {
      handler.registerOnMessage(async () => 'ok')
    },
    restore: async () => {},
  })
  await handler.open()
  assert.equal(frames.shift(), control + 'hello')
  await handler.message(control + 'open:' + key)
  const ready = frames.shift()!
  assert.ok(ready.startsWith(control + 'ready:'))
  return {
    handler,
    resumption,
    frames,
    key: ready.slice((control + 'ready:').length),
    errors,
  }
}

test('unexpected loss resumes, late closes are harmless and leaving invalidates the key', async () => {
  const store = new MemoryResumptions()
  const first = await open(store, 'a')
  await first.handler.getChannel().setState({ k: 1 })
  await first.handler.transportClosed(1006)
  const next = await open(store, 'b', first.key)
  assert.equal(next.handler.channelId, 'a')
  assert.deepEqual(await next.handler.getChannel().getState(), { k: 1 })
  assert.equal(first.resumption.finalOwner, false)
  await first.handler.transportClosed(1000)
  assert.equal(await next.handler.message('{}'), 'ok')
  await next.handler.transportClosed(1000)
  assert.equal(await store.read('a'), undefined)
  const last = await open(store, 'c', next.key)
  assert.equal(last.handler.channelId, 'c')
  await last.handler.close()
})

test('a late close on another host cannot duplicate the final disconnect after the winner leaves', async () => {
  const store = new MemoryResumptions()
  const first = await open(store, 'a')
  await first.handler.transportClosed(1006)
  const otherHost: ChannelResumptionStore = {
    read: store.read.bind(store),
    swap: store.swap.bind(store),
  }
  const next = await open(otherHost, 'b', first.key)
  assert.equal(next.handler.channelId, 'a')
  await next.handler.close()
  assert.equal(next.resumption.finalOwner, true)
  await first.handler.close()
  assert.equal(first.resumption.finalOwner, false)
})

test('only idle sockets are pinged, pong counts as activity and silence expires', async () => {
  const store = new MemoryResumptions()
  const { handler, frames, errors } = await open(store, 'alive', '', 100, 500)
  for (let i = 0; i < 6; i++) {
    await wait(30)
    assert.equal(await handler.message('{}'), 'ok')
  }
  assert.deepEqual(frames, [])
  await wait(140)
  assert.equal(frames[0], control + 'ping')
  const before = await store.read('alive')
  await handler.message(control + 'pong')
  // An idle pong can share the previous activity's write interval.
  await wait(140)
  assert.ok((await store.read('alive'))!.expiresAt > before!.expiresAt)
  await wait(570)
  assert.equal(await store.read('alive'), undefined)
  assert.equal(handler.getChannel().state, 'closed')
  assert.deepEqual(errors, [])
})
