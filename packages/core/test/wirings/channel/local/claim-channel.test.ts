import { test } from 'node:test'
import assert from 'node:assert/strict'
import { InMemoryChannelStore } from '../../../../src/wirings/channel/in-memory-channel-store.js'
import {
  claimChannel,
  channelIdentity,
} from '../../../../src/wirings/channel/local/claim-channel.js'

const session = { userId: 'alice', sessionId: 'one', orgId: 'team' }
const identity = channelIdentity(session)!
test('a session must identify a user and a login', () => {
  assert.equal(channelIdentity({ userId: 'alice' }), undefined)
  assert.equal(channelIdentity({ sessionId: 'one' }), undefined)
  assert.equal(channelIdentity({ ...session, sessionId: ' ' }), undefined)
})

test('login, tenant, authority, route and opening data are bound to a single use key', async () => {
  const store = new InMemoryChannelStore()
  const fresh = () => ({
    channelId: crypto.randomUUID(),
    channelName: 'test',
    pikkuUserId: 'alice',
    resumeUntil: Date.now() + 10000,
  })
  const first = await claimChannel(store, fresh(), '/sheet', identity, '')
  const ticket = first.id + '.' + first.secret
  assert.ok(!JSON.stringify(store.getChannel(first.id)).includes(first.secret))
  store.setState(first.id, 42, first.resumeKeyHash)
  for (const other of [
    { sessionId: 'two' },
    { orgId: 'other' },
    { userId: 'bob' },
    { readonly: true },
    { impersonated: { by: 'admin' } },
  ]) {
    const next = await claimChannel(
      store,
      fresh(),
      '/sheet',
      channelIdentity({ ...session, ...other })!,
      ticket
    )
    assert.notEqual(next.id, first.id)
  }
  assert.notEqual(
    (await claimChannel(store, fresh(), '/other', identity, ticket)).id,
    first.id
  )
  assert.notEqual(
    (
      await claimChannel(
        store,
        { ...fresh(), openingData: { project: 1 } },
        '/sheet',
        identity,
        ticket
      )
    ).id,
    first.id
  )
  const claim = () => claimChannel(store, fresh(), '/sheet', identity, ticket)
  const claims = await Promise.all([claim(), claim()])
  assert.equal(claims.filter((c) => c.id === first.id).length, 1)
  assert.notEqual((await claim()).id, first.id)
  assert.throws(() => store.setState(first.id, 0, first.resumeKeyHash))
  assert.equal(store.updateChannel(first.id, first.resumeKeyHash, null), false)
  assert.equal(store.getState(first.id), 42)
})

test('a dead server cannot extend a channel beyond its last activity', async () => {
  const store = new InMemoryChannelStore()
  const record = {
    channelId: 'old',
    channelName: 'test',
    resumeUntil: Date.now() - 1,
  }
  const first = await claimChannel(store, record, '/sheet', identity, '')
  const next = await claimChannel(
    store,
    { ...record, channelId: 'new' },
    '/sheet',
    identity,
    first.id + '.' + first.secret
  )
  assert.equal(next.id, 'new')
})
