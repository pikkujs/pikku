import { describe, test, beforeEach, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import {
  InMemoryTriggerSourceStore,
  type TriggerSourceStore,
} from '../../src/services/trigger-source-store.js'
import {
  createRuntimeStatusRecorder,
  runtimeStatusFor,
} from '../../src/services/runtime-status-recorder.js'

describe('runtime status recorder', () => {
  beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'] }))
  afterEach(() => mock.timers.reset())

  test('records a listener starting, failing and stopping', async () => {
    const store = new InMemoryTriggerSourceStore()
    const status = createRuntimeStatusRecorder(store)!

    status.listenerStarted('poller')
    await status.flush()
    assert.deepEqual(await store.listListenerStatuses(), [
      {
        name: 'poller',
        state: 'running',
        startedAt: new Date(0).toISOString(),
        lastFiredAt: null,
        error: null,
      },
    ])

    status.listenerFailed('poller', new Error('teardown blew up'))
    await status.flush()
    const [failed] = await store.listListenerStatuses()
    assert.equal(failed!.state, 'failed')
    assert.equal(failed!.error!.message, 'teardown blew up')
    assert.equal(failed!.startedAt, new Date(0).toISOString())

    status.listenerStarted('poller')
    status.listenerStopped('poller')
    await status.flush()
    const [stopped] = await store.listListenerStatuses()
    assert.equal(stopped!.state, 'stopped')
    assert.equal(stopped!.error, null)
  })

  test('writes for one listener complete in the order they were issued', async () => {
    const order: string[] = []
    const releases: Array<() => void> = []
    const store = {
      recordListenerStatus: (_name: string, patch: { state?: string }) =>
        new Promise<void>((resolve) => {
          order.push(`start:${patch.state}`)
          releases.push(() => {
            order.push(`end:${patch.state}`)
            resolve()
          })
        }),
    } as unknown as TriggerSourceStore
    const status = createRuntimeStatusRecorder(store)!

    status.listenerStarted('poller')
    status.listenerStopped('poller')
    assert.deepEqual(order, ['start:running'])
    releases[0]!()
    await new Promise((r) => setImmediate(r))
    assert.deepEqual(order, ['start:running', 'end:running', 'start:stopped'])
    releases[1]!()
    await status.flush()
  })

  test('coalesces firings: one write per window, carrying the newest time', async () => {
    const store = new InMemoryTriggerSourceStore()
    const writes: unknown[] = []
    const record = store.recordListenerStatus.bind(store)
    store.recordListenerStatus = async (name, patch) => {
      writes.push(patch)
      await record(name, patch)
    }
    const status = createRuntimeStatusRecorder(store, { debounceMs: 1000 })!

    for (let i = 0; i < 50; i++) {
      status.listenerFired('poller')
      mock.timers.tick(10)
    }
    assert.equal(writes.length, 1, 'only the first firing is written at once')

    mock.timers.tick(1000)
    await status.flush()
    assert.equal(writes.length, 2, 'the window closing writes the newest once')
    const [row] = await store.listListenerStatuses()
    assert.equal(row!.lastFiredAt, new Date(490).toISOString())
  })

  test('flush writes a firing still held back', async () => {
    const store = new InMemoryTriggerSourceStore()
    const status = createRuntimeStatusRecorder(store, { debounceMs: 60_000 })!
    status.listenerFired('poller')
    mock.timers.tick(5)
    status.listenerFired('poller')
    await status.flush()
    const [row] = await store.listListenerStatuses()
    assert.equal(row!.lastFiredAt, new Date(5).toISOString())
  })

  test('a store that throws never reaches the caller, and is warned about once', async () => {
    const warnings: string[] = []
    const store: TriggerSourceStore = {
      ...new InMemoryTriggerSourceStore(),
      recordListenerStatus: async () => {
        throw new Error('db down')
      },
    } as never
    const status = createRuntimeStatusRecorder(store, {
      warn: (message) => warnings.push(message),
    })!
    status.listenerStarted('a')
    status.listenerFailed('a', 'x')
    await status.flush()
    assert.equal(warnings.length, 1)
    assert.match(warnings[0]!, /db down/)
  })

  test('no recorder at all for an app with no store, or a store without status methods', () => {
    assert.equal(runtimeStatusFor({}), undefined)
    const old = {
      syncTriggerSources: async () => {},
      listTriggerSources: async () => [],
    } as unknown as TriggerSourceStore
    assert.equal(createRuntimeStatusRecorder(old), undefined)
    assert.equal(runtimeStatusFor({ triggerSourceStore: old }), undefined)
  })

  test('messaging events keep their other fields', async () => {
    const store = new InMemoryTriggerSourceStore()
    const status = createRuntimeStatusRecorder(store)!
    status.messagingVerified('slack')
    status.messagingRejected('slack', 'bad signature')
    status.messageReceived('slack')
    await status.flush()
    assert.deepEqual(await store.listMessagingStatuses(), [
      {
        name: 'slack',
        verifiedAt: new Date(0).toISOString(),
        lastMessageAt: new Date(0).toISOString(),
        rejected: { at: new Date(0).toISOString(), reason: 'bad signature' },
      },
    ])
  })

  test('refusals are coalesced and keep the last reason, cut to a bounded length', async () => {
    const store = new InMemoryTriggerSourceStore()
    let writes = 0
    const record = store.recordMessagingStatus.bind(store)
    store.recordMessagingStatus = async (name, patch) => {
      writes++
      await record(name, patch)
    }
    const status = createRuntimeStatusRecorder(store, { debounceMs: 1000 })!
    status.messagingRejected('slack', 'first')
    for (let i = 0; i < 30; i++)
      status.messagingRejected('slack', `reason ${i}`)
    status.messagingRejected('slack', 'x'.repeat(5000))
    assert.equal(writes, 1)
    await status.flush()
    assert.equal(writes, 2)
    const [row] = await store.listMessagingStatuses()
    assert.equal(row!.rejected!.reason.length, 200)
  })

  const settle = () => new Promise((resolve) => setImmediate(resolve))

  test('a firing repairs a start that was never stored', async () => {
    const store = new InMemoryTriggerSourceStore()
    const record = store.recordListenerStatus.bind(store)
    store.recordListenerStatus = async () => {}
    const status = createRuntimeStatusRecorder(store)!
    status.listenerStarted('poller')
    await status.flush()

    store.recordListenerStatus = record
    mock.timers.tick(5)
    status.listenerFired('poller')
    await status.flush()
    assert.deepEqual(await store.listListenerStatuses(), [
      {
        name: 'poller',
        state: 'running',
        startedAt: new Date(0).toISOString(),
        lastFiredAt: new Date(5).toISOString(),
        error: null,
      },
    ])
  })

  test('a held firing does not undo the stop that follows it, nor does a late one', async () => {
    const store = new InMemoryTriggerSourceStore()
    const status = createRuntimeStatusRecorder(store)!
    status.listenerStarted('poller')
    status.listenerFired('poller')
    status.listenerFired('poller')
    status.listenerStopped('poller')
    status.listenerFired('poller')
    await status.flush()
    const [row] = await store.listListenerStatuses()
    assert.equal(row!.state, 'stopped')
  })

  test('an old process stopping after a new one started leaves it running', async () => {
    const store = new InMemoryTriggerSourceStore()
    const before = createRuntimeStatusRecorder(store)!
    before.listenerStarted('poller')
    await before.flush()
    mock.timers.tick(1000)
    const after = createRuntimeStatusRecorder(store)!
    after.listenerStarted('poller')
    await after.flush()

    before.listenerStopped('poller')
    await before.flush()
    const [row] = await store.listListenerStatuses()
    assert.equal(row!.state, 'running')
    assert.equal(row!.startedAt, new Date(1000).toISOString())
  })

  test('an old process stopping does not hide that the new one failed to start', async () => {
    const store = new InMemoryTriggerSourceStore()
    const before = createRuntimeStatusRecorder(store)!
    before.listenerStarted('poller')
    await before.flush()
    mock.timers.tick(1000)
    const after = createRuntimeStatusRecorder(store)!
    after.listenerFailed('poller', new Error('bad creds'))
    await after.flush()

    before.listenerFired('poller')
    before.listenerStopped('poller')
    await before.flush()
    const [row] = await store.listListenerStatuses()
    assert.equal(row!.state, 'failed')
    assert.equal(row!.error!.message, 'bad creds')
  })

  test('a failed write is retried when the window closes, without another event', async () => {
    const store = new InMemoryTriggerSourceStore()
    const record = store.recordListenerStatus.bind(store)
    let calls = 0
    store.recordListenerStatus = async (name, patch) => {
      if (++calls === 1) throw new Error('blip')
      await record(name, patch)
    }
    const status = createRuntimeStatusRecorder(store, { debounceMs: 1000 })!
    status.listenerStarted('poller')
    await settle()
    assert.equal(calls, 1)
    mock.timers.tick(1000)
    await settle()
    const [row] = await store.listListenerStatuses()
    assert.equal(row!.state, 'running')
  })

  test('a write that never settles is given up on, and its values go out again', async () => {
    const store = new InMemoryTriggerSourceStore()
    const record = store.recordListenerStatus.bind(store)
    let calls = 0
    store.recordListenerStatus = (name, patch) =>
      ++calls === 1 ? new Promise<void>(() => {}) : record(name, patch)
    const warnings: string[] = []
    const status = createRuntimeStatusRecorder(store, {
      debounceMs: 1000,
      writeTimeoutMs: 500,
      warn: (message) => warnings.push(message),
    })!
    status.listenerStarted('poller')
    for (let i = 0; i < 200; i++) status.listenerFired('poller')
    assert.equal(calls, 1, 'one write out at a time')

    mock.timers.tick(500)
    mock.timers.tick(1000)
    await settle()
    const [row] = await store.listListenerStatuses()
    assert.equal(row!.state, 'running')
    assert.equal(row!.lastFiredAt, new Date(0).toISOString())
    assert.equal(calls, 2)
    assert.equal(warnings.length, 1)
  })

  test('an event writes what an overdue timer never did', async () => {
    const store = new InMemoryTriggerSourceStore()
    const status = createRuntimeStatusRecorder(store, { debounceMs: 1000 })!
    status.messageReceived('slack')
    await settle()
    status.messageReceived('slack')
    // The platform drops the timer: time passes and it never fires.
    mock.timers.reset()
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 5000 })
    status.messageReceived('slack')
    await settle()
    const [row] = await store.listMessagingStatuses()
    assert.equal(row!.lastMessageAt, new Date(5000).toISOString())
  })
})

describe('flush deadline', () => {
  test('a store that never settles cannot hold flush forever, and is warned about once', async () => {
    const store = new InMemoryTriggerSourceStore()
    store.recordListenerStatus = () => new Promise<void>(() => {})
    const warnings: string[] = []
    const status = createRuntimeStatusRecorder(store, {
      flushTimeoutMs: 20,
      warn: (m) => warnings.push(m),
    })!
    status.listenerStarted('a')
    const started = Date.now()
    await status.flush()
    await status.flush()
    assert.ok(Date.now() - started < 1000)
    assert.equal(warnings.length, 1)
    assert.match(warnings[0]!, /did not settle/)
  })

  test('a flush that settles in time does not warn', async () => {
    const warnings: string[] = []
    const status = createRuntimeStatusRecorder(
      new InMemoryTriggerSourceStore(),
      {
        flushTimeoutMs: 1000,
        warn: (m) => warnings.push(m),
      }
    )!
    status.listenerStarted('a')
    await status.flush()
    assert.deepEqual(warnings, [])
  })
})
