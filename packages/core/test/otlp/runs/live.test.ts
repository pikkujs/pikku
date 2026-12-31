import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  OTLP_RUNS_TOPIC,
  createOtlpLive,
  type OtlpLiveClock,
  type OtlpRunsBatch,
} from '../../../src/otlp/runs/live.js'
import { syn, toOpen, T0 } from './stitcher-test-helpers.js'
import type { RunEvent } from '../../../src/otlp/runs/types.js'

const manualClock = (): OtlpLiveClock & {
  tick(): void
  at: number
} => {
  const timers: Array<() => void> = []
  return {
    at: T0,
    now() {
      return this.at
    },
    every(fn) {
      timers.push(fn)
      return () => {}
    },
    tick() {
      for (const fn of timers) fn()
    },
  }
}

const setup = (options: { maxQueue?: number; maxBatch?: number } = {}) => {
  const clock = manualClock()
  const batches: OtlpRunsBatch[] = []
  const live = createOtlpLive({
    serviceName: 'test',
    publish: (topic, batch) => {
      assert.equal(topic, OTLP_RUNS_TOPIC)
      batches.push(batch)
    },
    clock,
    ...options,
  })
  const published = (): RunEvent[] => batches.flatMap((b) => b.events)
  return { clock, live, batches, published }
}

const finish = (live: ReturnType<typeof setup>['live'], id: string) => {
  const span = syn({ id, trace: id, startMs: T0, endMs: T0 + 5 })
  live.onStart(toOpen(span))
  live.onEnd(span)
}

describe('createOtlpLive', () => {
  test('a full queue drops its oldest frame and counts it', () => {
    const { live } = setup({ maxQueue: 2 })
    for (const id of ['a', 'b', 'c']) {
      live.onStart(toOpen(syn({ id, trace: id, startMs: T0 })))
    }
    assert.deepEqual(live.stats(), {
      queued: 2,
      dropped: 1,
      publishFailures: 0,
    })
    const open = live.snapshot().open.map((r) => r.rootSpanId)
    assert.deepEqual(open.sort(), ['b', 'c'])
  })

  test('the snapshot seq is the last seq the stream published', () => {
    const { live, clock, published } = setup()
    finish(live, 'a')
    clock.tick()
    const seqs = published().map((e) => e.seq)
    assert.ok(seqs.length > 0)
    assert.deepEqual(
      seqs,
      seqs.map((_, i) => seqs[0] + i)
    )
    const snapshot = live.snapshot()
    assert.equal(snapshot.seq, seqs[seqs.length - 1])

    finish(live, 'b')
    const next = live.snapshot()
    clock.tick()
    const after = published().filter((e) => e.seq > snapshot.seq)
    assert.ok(after.length > 0)
    assert.equal(next.seq, after[after.length - 1].seq)
  })

  test('a failing publish is counted and never thrown', () => {
    const clock = manualClock()
    const live = createOtlpLive({
      serviceName: 'test',
      publish: () => {
        throw new Error('hub down')
      },
      clock,
    })
    finish(live, 'a')
    clock.tick()
    assert.ok(live.stats().publishFailures > 0)
  })
})

describe('createOtlpLive lifecycle', () => {
  test('a maxBatch below one is refused at construction', () => {
    for (const maxBatch of [0, -1, 1.5, Number.NaN]) {
      assert.throws(
        () =>
          createOtlpLive({
            serviceName: 'test',
            publish: () => {},
            maxBatch,
          }),
        /maxBatch/
      )
    }
  })

  test('the snapshot publishes the update it emits, with no sweep in between', () => {
    const { live, clock, published } = setup()
    finish(live, 'r')
    clock.tick()
    const dbSpan = syn({
      id: 'd0',
      trace: 'r',
      parent: 'r',
      startMs: T0 + 1,
      endMs: T0 + 6,
      attributes: { 'db.system': 'pg', 'db.operation.name': 'select' },
    })
    live.onEnd(dbSpan)

    const snapshot = live.snapshot()

    const last = published()[published().length - 1]
    assert.equal(last.seq, snapshot.seq)
    assert.equal(last.type, 'run.hop')
    assert.equal((last as { phase?: string }).phase, 'update')
  })

  test('flushing the feed publishes what is queued', () => {
    const { live, published } = setup()
    finish(live, 'a')
    assert.equal(published().length, 0)
    live.flush()
    assert.ok(published().length > 0)
  })

  test('the publisher cannot enqueue more frames during the final drain', () => {
    const closed: boolean[] = []
    const live = createOtlpLive({
      serviceName: 'test',
      clock: manualClock(),
      publish: () => {
        closed.push(live.closed)
        finish(live, 'from-publish')
      },
    })
    finish(live, 'before-close')
    live.close()
    assert.ok(closed.length > 0)
    assert.ok(closed.every(Boolean))
    assert.equal(live.stats().queued, 0)
    const published = closed.length
    live.close()
    assert.equal(closed.length, published)
    assert.deepEqual(
      live.snapshot().recent.map((r) => r.rootSpanId),
      ['before-close']
    )
  })

  test('a zero-capacity queue drops every frame', () => {
    const { live, published } = setup({ maxQueue: 0 })
    finish(live, 'a')
    live.close()
    assert.deepEqual(live.stats(), {
      queued: 0,
      dropped: 2,
      publishFailures: 0,
    })
    assert.deepEqual(published(), [])
  })

  test('closing the feed drains pending frames and refuses new ones', () => {
    const { live, published } = setup()
    finish(live, 'a')
    live.close()
    assert.ok(published().length > 0)
    live.onEnd(syn({ id: 'b', trace: 'b', startMs: T0, endMs: T0 + 1 }))
    assert.equal(live.stats().queued, 0)
  })
})

describe('failure reporting', () => {
  const logged: string[] = []
  const logger = {
    warn(message: unknown, ..._details: unknown[]) {
      if (typeof message === 'string') logged.push(message)
    },
  }

  test('a publish failure is logged once, then at most once a minute with its count', () => {
    logged.length = 0
    const clock = manualClock()
    const live = createOtlpLive({
      serviceName: 't',
      publish: () => {
        throw new Error('hub down')
      },
      clock,
      logger,
    })
    finish(live, 'a')
    clock.tick()
    assert.equal(logged.length, 1)
    assert.match(logged[0]!, /publish failed \(hub down\)/)
    finish(live, 'b')
    clock.tick()
    assert.equal(logged.length, 1)
    clock.at += 61_000
    finish(live, 'c')
    clock.tick()
    assert.equal(logged.length, 2)
    assert.match(logged[1]!, /\d+ since the last report/)
  })

  test('dropped frames are logged', () => {
    logged.length = 0
    const clock = manualClock()
    const live = createOtlpLive({
      serviceName: 't',
      publish: () => {},
      clock,
      logger,
      maxQueue: 1,
    })
    finish(live, 'a')
    finish(live, 'b')
    clock.tick()
    assert.ok(logged.some((m) => /queue full/.test(m)))
  })
})
