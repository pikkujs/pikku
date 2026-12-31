import { test } from 'node:test'
import assert from 'node:assert/strict'
import { InMemoryLeaseService } from '../../../../src/services/in-memory-lease-service.js'
import { lockLifetime } from '../../../../src/wirings/channel/define-room.js'
import {
  MemberLeases,
  type LockUpdate,
} from '../../../../src/wirings/channel/local/room-leases.js'

test('the room owns the lease lifetime', () => {
  assert.equal(lockLifetime(true), 30000)
  assert.equal(lockLifetime({ ttl: '2min' }), 120000)
  for (const ttl of ['0s', '1ms', '1year', 'broken'])
    assert.throws(() => lockLifetime({ ttl }))
})

test('resume cannot resurrect a lease taken by another channel at the TTL boundary', async () => {
  let now = Date.now()
  const service = new InMemoryLeaseService(() => now)
  const events: LockUpdate[] = []
  const member = (id: string) =>
    new MemberLeases(service, 'topic', id, 30000, async (update) => {
      events.push(update)
    })
  const a = member('a')
  const b = member('b')
  try {
    const first = await a.acquire('x')
    assert.ok(first)
    await a.suspend()
    await assert.rejects(a.assertOwnership('x'))
    now += 30000
    const next = await b.acquire('x')
    assert.ok(next)
    await a.resume()
    assert.deepEqual(a.snapshot(), [])
    await assert.rejects(a.assertOwnership('x'))
    await a.release('x', first.token)
    await a.close()
    assert.equal(await b.assertOwnership('x'), next.token)
    assert.ok(next.token > first.token)
    assert.equal(events.at(-1)?.expiresAt, undefined)
  } finally {
    await a.close()
    await b.close()
  }
})

test('a late acquisition after leave immediately returns its lease', async () => {
  const service = new InMemoryLeaseService()
  const member = (id: string) =>
    new MemberLeases(service, 'room', id, 30000, async () => {})
  const a = member('a')
  const b = member('b')
  const pending = a.acquire('A')
  await a.close()
  await assert.rejects(pending, /ended/)
  assert.ok(await b.acquire('A'))
  await b.close()
})

test('retrying after a failed release restarts renewal and cancels the previous expiry', async () => {
  const service = new InMemoryLeaseService()
  const release = service.release.bind(service)
  service.release = async () => {
    throw new Error('unavailable')
  }
  const events: LockUpdate[] = []
  const member = new MemberLeases(
    service,
    'topic',
    'a',
    240,
    async (update) => {
      events.push(update)
    }
  )
  const first = await member.acquire('x')
  assert.ok(first)
  await assert.rejects(member.release('x', first.token), /unavailable/)
  service.release = release
  const again = await member.acquire('x')
  assert.equal(again?.token, first.token)
  try {
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.ok(events.length > 2)
    assert.ok(events.every((event) => event.expiresAt !== undefined))
    assert.equal(await member.assertOwnership('x'), first.token)
  } finally {
    await member.close()
  }
})
