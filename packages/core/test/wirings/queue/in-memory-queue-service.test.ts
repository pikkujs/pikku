import { describe, test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

import { InMemoryQueueService } from '../../../src/wirings/queue/in-memory-queue-service.js'
import {
  QueueJobDiscardedError,
  wireQueueWorker,
} from '../../../src/wirings/queue/queue-runner.js'
import { resetPikkuState, pikkuState } from '../../../src/pikku-state.js'

beforeEach(() => {
  resetPikkuState()
  pikkuState(null, 'package', 'singletonServices', {
    logger: { error() {}, info() {}, warn() {}, debug() {} },
  } as any)
  pikkuState(null, 'package', 'factories', {
    createWireServices: async () => ({}),
  } as any)
})

// Register a queue worker whose handler runs `behavior` (which may throw) and
// counts invocations. Returns the live call counter.
const registerWorker = (
  queueName: string,
  behavior: (count: number) => void
) => {
  const calls = { count: 0 }
  const funcId = `queue_${queueName}`
  pikkuState(null, 'queue', 'meta')[queueName] = {
    pikkuFuncId: funcId,
    name: queueName,
  }
  pikkuState(null, 'function', 'meta')[funcId] = {
    pikkuFuncId: funcId,
    inputSchemaName: null,
    outputSchemaName: null,
    sessionless: true,
  } as any
  wireQueueWorker({
    name: queueName,
    func: {
      auth: false,
      func: async () => {
        calls.count++
        behavior(calls.count)
      },
    },
  } as any)
  return calls
}

const waitUntil = async (
  predicate: () => boolean,
  timeoutMs = 2000
): Promise<boolean> => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return true
    await new Promise((r) => setTimeout(r, 10))
  }
  return predicate()
}

// Register a queue worker that records the payload each delivery carried.
const registerRecordingWorker = (queueName: string) => {
  const received: any[] = []
  const funcId = `queue_${queueName}`
  pikkuState(null, 'queue', 'meta')[queueName] = {
    pikkuFuncId: funcId,
    name: queueName,
  }
  pikkuState(null, 'function', 'meta')[funcId] = {
    pikkuFuncId: funcId,
    inputSchemaName: null,
    outputSchemaName: null,
    sessionless: true,
  } as any
  wireQueueWorker({
    name: queueName,
    func: {
      auth: false,
      func: async (_services: any, data: any) => {
        received.push(data)
      },
    },
  } as any)
  return received
}

describe('InMemoryQueueService payload isolation', () => {
  test('a job carries the payload as it was when added', async () => {
    const received = registerRecordingWorker('mutated')
    const queue = new InMemoryQueueService()
    const payload = { items: ['a'] }

    await queue.add('mutated', payload, { delay: 0 })
    payload.items.push('b')

    assert.equal(await waitUntil(() => received.length === 1), true)
    assert.deepEqual(
      received[0].items,
      ['a'],
      'the worker saw a mutation made after the job was queued — a real queue would have serialised it away'
    )
  })

  test('a payload arrives shaped the way a real queue would deliver it', async () => {
    const received = registerRecordingWorker('serialised')
    const queue = new InMemoryQueueService()

    await queue.add(
      'serialised',
      { when: new Date('2020-01-01T00:00:00.000Z') },
      { delay: 0 }
    )

    assert.equal(await waitUntil(() => received.length === 1), true)
    assert.equal(
      received[0].when,
      '2020-01-01T00:00:00.000Z',
      'a Date survived as a Date, so dev behaviour diverges from every real queue backend'
    )
  })
})

describe('InMemoryQueueService retry', () => {
  test('redelivers a transiently-failing job until it succeeds', async () => {
    const calls = registerWorker('flaky', (count) => {
      if (count <= 2) throw new Error(`transient ${count}`)
    })
    const queue = new InMemoryQueueService()

    await queue.add('flaky', {}, { attempts: 5, delay: 0 })

    // Succeeds on the 3rd attempt; must not exceed the configured attempts.
    assert.equal(await waitUntil(() => calls.count >= 3), true)
    await new Promise((r) => setTimeout(r, 150))
    assert.equal(calls.count, 3, 'should stop retrying once the job succeeds')
  })

  test('stops after `attempts` when a job always fails', async () => {
    const calls = registerWorker('always-fails', () => {
      throw new Error('boom')
    })
    const queue = new InMemoryQueueService()

    await queue.add('always-fails', {}, { attempts: 3, delay: 0 })

    assert.equal(await waitUntil(() => calls.count >= 3), true)
    await new Promise((r) => setTimeout(r, 150))
    assert.equal(calls.count, 3, 'must not redeliver beyond `attempts`')
  })

  test('runs once and does not retry when no attempts are configured', async () => {
    const calls = registerWorker('no-retry', () => {
      throw new Error('boom')
    })
    const queue = new InMemoryQueueService()

    await queue.add('no-retry', {}, { delay: 0 })

    await new Promise((r) => setTimeout(r, 150))
    assert.equal(calls.count, 1, 'a job without attempts runs exactly once')
  })
})

describe('InMemoryQueueService discard', () => {
  test('a job its worker discarded ends there, and not as a failure', async () => {
    const calls = registerWorker('discarded', () => {
      throw new QueueJobDiscardedError('job', 'not wanted')
    })
    const queue = new InMemoryQueueService()
    await queue.add(
      'discarded',
      {},
      { attempts: 3, backoff: { type: 'fixed', delay: 1 } }
    )

    assert.ok(await waitUntil(() => calls.count >= 1))
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(calls.count, 1)
    const { counts, recent } = await queue.inspect('discarded')
    assert.equal(counts.completed, 1)
    assert.equal(counts.failed, 0)
    assert.equal(recent[0]!.error, null)
  })
})

describe('InMemoryQueueService inspect', () => {
  test('counts live jobs and keeps finished ones with their outcome', async () => {
    registerWorker('inspected', (count) => {
      if (count === 2) throw new Error('boom')
    })
    const queue = new InMemoryQueueService()

    const first = await queue.add('inspected', {})
    const before = await queue.inspect('inspected')
    assert.equal(before.counts.waiting, 1)
    assert.equal(before.recent[0]!.jobId, first)

    const second = await queue.add('inspected', {})
    assert.ok(
      await waitUntil(() => {
        const totals = (queue as any).finishedTotals.get('inspected')
        return totals?.completed === 1 && totals?.failed === 1
      })
    )

    const after = await queue.inspect('inspected')
    assert.deepEqual(after.counts, {
      waiting: 0,
      active: 0,
      delayed: 0,
      completed: 1,
      failed: 1,
    })
    const byId = new Map(after.recent.map((job) => [job.jobId, job]))
    const failed = [...byId.values()].find((job) => job.status === 'failed')!
    assert.equal(failed.error, 'boom')
    assert.equal(failed.attemptsMade, 1)
    assert.ok(failed.durationMs! >= 0)
    assert.ok(byId.has(first) && byId.has(second))
    assert.deepEqual((await queue.inspect('unknown')).recent, [])
  })

  test('a job waiting on a retry counts as delayed', async () => {
    registerWorker('retrying', () => {
      throw new Error('again')
    })
    const queue = new InMemoryQueueService()
    await queue.add(
      'retrying',
      {},
      { attempts: 3, backoff: { type: 'fixed', delay: 1000 } }
    )

    assert.ok(
      await waitUntil(
        () => (queue as any).jobs.get('retrying')[0].attemptsMade === 1
      )
    )
    await new Promise((r) => setTimeout(r, 20))
    const { counts, recent } = await queue.inspect('retrying')
    assert.equal(counts.delayed, 1)
    assert.equal(recent[0]!.error, 'again')
  })
})
