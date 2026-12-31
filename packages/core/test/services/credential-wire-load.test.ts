import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PikkuCredentialWireService } from '../../src/services/credential-wire-service.js'
import { LocalCredentialService } from '../../src/services/local-credential-service.js'

test('readers share one failed load and the next read retries it', async () => {
  class UnavailableOnce extends LocalCredentialService {
    batches = 0

    override async getAll(userId: string) {
      this.batches++
      if (this.batches === 1) throw new Error('test provider unavailable')
      return super.getAll(userId)
    }
  }
  const store = new UnavailableOnce()
  await store.set('calendar', 2, 'sam')
  const wire = new PikkuCredentialWireService(store, { pikkuUserId: 'sam' })

  await Promise.all([
    assert.rejects(
      async () => wire.get('calendar'),
      /test provider unavailable/
    ),
    assert.rejects(async () => wire.getAll(), /test provider unavailable/),
    assert.rejects(
      async () => wire.getScoped(['calendar']),
      /test provider unavailable/
    ),
  ])
  assert.equal(store.batches, 1)
  assert.equal(await wire.get('calendar'), 2)
  assert.equal(store.batches, 2)
  assert.deepEqual(wire.getAll(), { calendar: 2 })
  assert.equal(store.batches, 2)
})

test('a late failure discards both user and deployment reads from that attempt', async () => {
  class FailsOnLastRead extends LocalCredentialService {
    fail = true

    override async get<T = unknown>(name: string, userId?: string) {
      if (name === 'last' && this.fail) {
        this.fail = false
        throw new Error('last read failed')
      }
      return super.get<T>(name, userId)
    }
  }
  const store = new FailsOnLastRead()
  await store.set('calendar', 1, 'sam')
  await store.set('venue', 2)
  await store.set('last', 3)
  const wire = new PikkuCredentialWireService(
    store,
    { pikkuUserId: 'sam' },
    undefined,
    {
      resolutions: {
        venue: { mode: 'singleton' },
        last: { mode: 'singleton' },
      },
    }
  )
  wire.set('manual', 4)
  await assert.rejects(async () => wire.getAll(), /last read failed/)
  await store.set('calendar', 5, 'sam')
  await store.set('venue', 6)
  assert.deepEqual(await wire.getAll(), {
    manual: 4,
    calendar: 5,
    venue: 6,
    last: 3,
  })
})

test('a manual assignment wins while a singleton read is in flight', async () => {
  const started = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  class Paused extends LocalCredentialService {
    override async get<T = unknown>(name: string, userId?: string) {
      started.resolve()
      await resume.promise
      return super.get<T>(name, userId)
    }
  }
  const store = new Paused()
  await store.set('venue', 5)
  const wire = new PikkuCredentialWireService(
    store,
    undefined,
    { calendar: 'venue' },
    { resolutions: { venue: { mode: 'singleton' } } }
  )
  const pending = wire.get('calendar')
  await started.promise
  wire.set('calendar', 7)
  resume.resolve()
  assert.equal(await pending, 7)
  assert.equal(wire.get('calendar'), 7)
  assert.equal(await store.get('venue'), 5)
})
