import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createRunStitcher } from '../../../src/otlp/runs/index.js'
import { collect, syn, T0, toOpen } from './stitcher-test-helpers.js'

describe('the total span limit also applies to a single trace', () => {
  const root = syn({ id: 'root', startMs: T0, endMs: T0 + 10 })
  const child = (id: string) => syn({ id, parent: 'root', startMs: T0 + 1 })

  test('a live root still closes after the budget runs out', () => {
    const runs = createRunStitcher({ limits: { maxTotalSpans: 2 } })
    runs.start(toOpen(root), T0)
    runs.end(child('first'), T0 + 2)
    runs.start(toOpen(child('extra')), T0 + 3)
    runs.end(child('extra'), T0 + 4)
    runs.end(root, T0 + 10)
    const snapshot = runs.snapshot(T0 + 11)
    assert.deepEqual(
      snapshot.recent[0]?.hops.map((hop) => hop.spanId),
      ['root', 'first']
    )
    assert.equal(snapshot.health.entries.length, 2)
  })

  test('a late root gets the last slot and keeps the earliest child', () => {
    const runs = createRunStitcher({ limits: { maxTotalSpans: 2 } })
    runs.end(child('first'), T0 + 2)
    runs.end(child('second'), T0 + 3)
    runs.end(root, T0 + 10)
    const recent = runs.snapshot(T0 + 11).recent
    assert.equal(recent[0]?.rootSpanId, 'root')
    assert.deepEqual(recent[0]?.hops.map((hop) => hop.spanId).sort(), [
      'first',
      'root',
    ])
  })

  test('a displaced open child cannot delay the root', () => {
    const runs = createRunStitcher({ limits: { maxTotalSpans: 2 } })
    runs.end(child('first'), T0 + 2)
    runs.start(toOpen(child('pending')), T0 + 3)
    runs.start(toOpen(root), T0 + 4)
    runs.end(root, T0 + 10)
    assert.equal(runs.snapshot(T0 + 11).recent[0]?.status, 'finished')
  })

  test('a zero budget emits no partial run', () => {
    const runs = createRunStitcher({ limits: { maxTotalSpans: 0 } })
    const events = collect(runs)
    runs.start(toOpen(root), T0)
    runs.end(root, T0 + 10)
    assert.deepEqual(events, [])
  })
})

describe('closed run retention', () => {
  const a = syn({ trace: 'a', id: 'a', startMs: T0 })
  const b = syn({ trace: 'b', id: 'b', startMs: T0 + 10 })
  const c = syn({ trace: 'c', id: 'c', startMs: T0 + 30 })
  const db = syn({
    trace: 'a',
    id: 'db',
    parent: 'a',
    startMs: T0 + 2,
    attributes: { 'db.system': 'pg', 'db.operation.name': 'select' },
  })
  const hop = syn({ trace: 'a', id: 'child', parent: 'a', startMs: T0 + 3 })
  const survivors = (
    frame: typeof a,
    { start = false, duplicate = false, maxSpansPerRun = 3 } = {}
  ) => {
    const runs = createRunStitcher({
      limits: { maxRetained: 2, maxSpansPerRun },
    })
    runs.end(a, T0 + 1)
    if (duplicate) runs.end(frame, T0 + 3)
    runs.end(b, T0 + 11)
    if (start) runs.start(toOpen(frame), T0 + 20)
    runs.end(frame, T0 + 21)
    runs.end(c, T0 + 31)
    return runs.snapshot(T0 + 32).recent.map((r) => r.rootSpanId)
  }

  test('a database start followed by an end leaves the run in place', () => {
    assert.deepEqual(survivors(db, { start: true }), ['c', 'b'])
  })

  test('a duplicate database end leaves the run in place', () => {
    assert.deepEqual(survivors(db, { duplicate: true }), ['c', 'b'])
  })

  test('a duplicate root leaves the run in place', () => {
    assert.deepEqual(survivors(a), ['c', 'b'])
  })

  test('a hop rejected by the per-run limit leaves the run in place', () => {
    assert.deepEqual(survivors(hop, { maxSpansPerRun: 1 }), ['c', 'b'])
  })

  test('an accepted late hop refreshes its run', () => {
    assert.deepEqual(survivors(hop, { start: true }), ['c', 'a'])
  })

  test('a late database record cannot pin its own run at the global limit', () => {
    const runs = createRunStitcher({ limits: { maxTotalSpans: 2 } })
    runs.end(a, T0 + 1)
    runs.end(b, T0 + 11)
    runs.end(db, T0 + 20)
    assert.deepEqual(
      runs.snapshot(T0 + 21).recent.map((r) => r.rootSpanId),
      ['b']
    )
  })
})
