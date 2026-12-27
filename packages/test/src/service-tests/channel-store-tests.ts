import { describe, test, before } from 'node:test'
import assert from 'node:assert/strict'

import type { ChannelStore } from '@pikku/core/channel'
import type { ServiceTestConfig } from '../service-tests.js'

/** Conformance suite for `channelStore`. Runs only when a backend supplies one. */
export const defineChannelStoreTests = (
  name: string,
  channelStore: NonNullable<ServiceTestConfig['services']['channelStore']>
): void => {
  const factory = channelStore
  describe(`ChannelStore [${name}]`, () => {
    let store: ChannelStore

    before(async () => {
      store = await factory()
    })

    test('a claim changes ownership without changing the user or channel state', async () => {
      if (!store.updateChannel) return
      const id = crypto.randomUUID()
      const original = crypto.randomUUID()
      const resumeUntil = Date.now() + 60_000
      await store.addChannel({
        channelId: id,
        channelName: 'test',
        pikkuUserId: 'alice',
        resumeKeyHash: original,
        resumeUntil,
      })
      await store.setState(id, { counter: 42 }, original)
      const candidates = [crypto.randomUUID(), crypto.randomUUID()]
      const claims = await Promise.all(
        candidates.map(async (resumeKeyHash) =>
          store.updateChannel!(id, original, { resumeKeyHash, resumeUntil })
        )
      )
      assert.equal(claims.filter(Boolean).length, 1)
      const winner = candidates[claims.indexOf(true)]!
      assert.equal(await store.updateChannel(id, original, null), false)
      assert.equal(
        await store.updateChannel(id, original, { resumeUntil: 0 }),
        false
      )
      await assert.rejects(async () => store.setState(id, {}, original))
      await assert.rejects(async () => store.clearState(id, original))
      assert.deepEqual(await store.getState(id), { counter: 42 })
      const channel = await store.getChannel(id)
      assert.equal(channel.pikkuUserId, 'alice')
      assert.equal(channel.resumeKeyHash, winner)
      assert.equal(channel.resumeUntil, resumeUntil)
      await store.updateChannel(id, winner, { resumeUntil: Date.now() - 1 })
      assert.equal(
        await store.updateChannel(id, winner, {
          resumeKeyHash: original,
          resumeUntil,
        }),
        false
      )
      assert.equal(await store.updateChannel(id, winner, null), true)
      await assert.rejects(async () => store.getChannel(id))
    })

    test('addChannel and getChannel', async () => {
      await store.addChannel({
        channelId: 'ch-1',
        channelName: 'test-channel',
        openingData: { foo: 'bar' },
      })

      const result = await store.getChannel('ch-1')
      assert.equal(result.channelId, 'ch-1')
      assert.equal(result.channelName, 'test-channel')
      assert.deepEqual(result.openingData, { foo: 'bar' })
      assert.equal(result.pikkuUserId, undefined)
    })

    test('keeps the traceparent the channel was added with', async () => {
      const traceparent = `00-${'a'.repeat(32)}-${'b'.repeat(16)}-01`
      await store.addChannel({
        channelId: 'ch-traced',
        channelName: 'test-channel',
        traceparent,
      })

      assert.equal(
        (await store.getChannel('ch-traced')).traceparent,
        traceparent
      )
      assert.equal((await store.getChannel('ch-1')).traceparent, undefined)
      await store.removeChannels(['ch-traced'])
    })

    test('setPikkuUserId', async () => {
      await store.setPikkuUserId('ch-1', 'user-1')

      const result = await store.getChannel('ch-1')
      assert.equal(result.pikkuUserId, 'user-1')
    })

    test('setPikkuUserId to null', async () => {
      await store.setPikkuUserId('ch-1', null)

      const result = await store.getChannel('ch-1')
      assert.equal(result.pikkuUserId, undefined)
    })

    test('getChannel throws for missing channel', async () => {
      await assert.rejects(
        async () => {
          await store.getChannel('missing')
        },
        { message: 'Channel not found: missing' }
      )
    })

    test('removeChannels', async () => {
      await store.addChannel({
        channelId: 'ch-2',
        channelName: 'temp-channel',
      })
      await store.removeChannels(['ch-2'])
      await assert.rejects(async () => {
        await store.getChannel('ch-2')
      })
    })

    test('removeChannels with empty array is no-op', async () => {
      await store.removeChannels([])
    })

    test('session round-trip — set / get / clear', async () => {
      await store.addChannel({
        channelId: 'ch-state',
        channelName: 'test-channel',
      })

      const empty = await store.getState('ch-state')
      assert.equal(empty, undefined)

      const payload = { userId: 'u-7', meta: { foo: 1 } }
      await store.setState('ch-state', payload)
      const got = await store.getState('ch-state')
      assert.deepEqual(got, payload)

      const next = { userId: 'u-8' }
      await store.setState('ch-state', next)
      const got2 = await store.getState('ch-state')
      assert.deepEqual(got2, next)

      await store.clearState('ch-state')
      const after = await store.getState('ch-state')
      assert.equal(after, undefined)

      await store.removeChannels(['ch-state'])
    })
  })
}
