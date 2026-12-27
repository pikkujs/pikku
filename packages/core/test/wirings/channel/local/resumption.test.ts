import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PikkuSessionService } from '../../../../src/services/user-session-service.js'
import { InMemorySessionStore } from '../../../../src/services/in-memory-session-store.js'
import { InMemoryChannelStore } from '../../../../src/wirings/channel/in-memory-channel-store.js'
import { ResumableChannelHandler } from '../../../../src/wirings/channel/local/resumable-channel-handler.js'

const control = '\u001epikku:'
const logger = { info() {}, debug() {}, warn() {}, error() {}, setLevel() {} }

async function open(store: InMemoryChannelStore, id: string, key = '') {
  const frames: string[] = []
  const sessionStore = new InMemorySessionStore()
  const userSession = new PikkuSessionService(sessionStore)
  const handler = new ResumableChannelHandler(id, 'sheet', {}, logger, {
    store,
    sessionStore,
    userSession,
    timing: { interval: 5000, timeout: 30000 },
  })
  handler.registerPing(() => {})
  handler.registerOnSend((frame) => frames.push(String(frame)))
  handler.registerOnOpen(() =>
    userSession.set({ userId: 'alice', sessionId: 'one' })
  )
  handler.registerOnMessage(async () => 'ok')
  await handler.open()
  assert.equal(frames.shift(), control + 'hello')
  await handler.message(control + 'open:' + key)
  const ready = frames.shift()!
  assert.ok(ready.startsWith(control + 'ready:'))
  return {
    handler,
    sessionStore,
    frames,
    key: ready.slice((control + 'ready:').length),
  }
}

test('reclaim binds the same stored state and the previous owner cannot finalize it', async () => {
  const store = new InMemoryChannelStore()
  const first = await open(store, 'a')
  await first.handler.getChannel().setState({ k: 1 })
  assert.deepEqual(store.getState('a'), { k: 1 })
  await first.handler.transportClosed(1006)
  const next = await open(store, 'b', first.key)
  assert.equal(next.handler.channelId, 'a')
  assert.deepEqual(await next.handler.getChannel().getState(), { k: 1 })
  assert.equal(await next.handler.message('{}'), 'ok')
  await next.handler.transportClosed(1000)
  assert.equal(next.handler.finalOwner, true)
  await first.handler.close()
  assert.equal(first.handler.finalOwner, false)
  assert.throws(() => store.getChannel('a'))
  const last = await open(store, 'c', next.key)
  assert.equal(last.handler.channelId, 'c')
  await last.handler.close()
})

test('revocation blocks event delivery before the next heartbeat', async () => {
  const store = new InMemoryChannelStore()
  const { handler, sessionStore, frames } = await open(store, 'a')
  await sessionStore.clear('alice')
  await handler.send('private')
  assert.deepEqual(frames, [])
  assert.equal(handler.getChannel().state, 'closed')
  assert.throws(() => store.getChannel('a'))
})

test('revalidation supplies the authenticated login to a multi-session store', async () => {
  const { handler, sessionStore, frames } = await open(
    new InMemoryChannelStore(),
    'one'
  )
  sessionStore.get = async (userId, sessionId?: string) =>
    sessionId === 'one' ? { userId, sessionId } : undefined
  await handler.send('current')
  assert.deepEqual(frames, ['current'])
  await handler.close()
})
