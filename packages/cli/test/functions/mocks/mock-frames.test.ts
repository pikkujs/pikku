import assert from 'node:assert'
import { describe, test } from 'node:test'
import {
  createFrameStore,
  MAX_SEEN,
  parseSituation,
} from '../../../src/functions/mocks/mock-frames.js'

describe('parseSituation', () => {
  test('accepts scenarios and delays, ignoring the frame param', () => {
    assert.deepStrictEqual(
      parseSituation({
        frame: 'v',
        scenarios: { a: 'empty' },
        delays: { a: 5 },
      }),
      { situation: { scenarios: { a: 'empty' }, delays: { a: 5 } } }
    )
    assert.deepStrictEqual(parseSituation({}), { situation: { scenarios: {} } })
  })
  test('keeps whether real answers may be used', () => {
    assert.deepStrictEqual(parseSituation({ samples: false }), {
      situation: { scenarios: {}, samples: false },
    })
  })
  test('refuses what is not a situation', () => {
    for (const bad of [
      null,
      [],
      { scenarios: { a: 1 } },
      { scenarios: [] },
      { delays: { a: -1 } },
      { delays: { a: 60001 } },
      { delays: { a: 1.5 } },
      { samples: 'no' },
      { other: 1 },
    ])
      assert.ok('error' in parseSituation(bad), JSON.stringify(bad))
  })
})

describe('createFrameStore', () => {
  test('replaces, deletes and expires a frame by last use', () => {
    let clock = 0
    const store = createFrameStore(100, () => clock)
    store.put('a', { scenarios: { f: 'empty' } })
    assert.deepStrictEqual(store.get('a'), { scenarios: { f: 'empty' } })
    store.put('a', { scenarios: {} })
    assert.deepStrictEqual(store.get('a'), { scenarios: {} })
    clock = 90
    store.get('a', true)
    clock = 180
    assert.ok(store.get('a'), 'use renewed the expiry')
    clock = 290
    assert.strictEqual(store.get('a'), undefined)
    store.put('b', { scenarios: {} })
    store.delete('b')
    assert.strictEqual(store.get('b'), undefined)
  })
  test('reading without touching does not renew', () => {
    let clock = 0
    const store = createFrameStore(100, () => clock)
    store.put('a', { scenarios: {} })
    clock = 60
    store.get('a')
    clock = 120
    assert.strictEqual(store.get('a'), undefined)
  })
})

describe('seen rpc names', () => {
  test('are unique, in first-seen order, capped, kept by put, cleared by delete', () => {
    const store = createFrameStore()
    assert.strictEqual(store.seen('a'), undefined)
    for (const rpc of ['x', 'y', 'x']) store.see('a', rpc)
    assert.deepStrictEqual(store.seen('a'), ['x', 'y'])
    assert.strictEqual(store.get('a'), undefined, 'seen is not a situation')
    store.put('a', { scenarios: { x: 'empty' } })
    assert.deepStrictEqual(store.seen('a'), ['x', 'y'])
    for (let i = 0; i < MAX_SEEN + 10; i++) store.see('a', `f${i}`)
    assert.strictEqual(store.seen('a')!.length, MAX_SEEN)
    store.delete('a')
    assert.strictEqual(store.seen('a'), undefined)
  })
  test('expire with the frame', () => {
    let clock = 0
    const store = createFrameStore(100, () => clock)
    store.see('a', 'x')
    clock = 150
    assert.strictEqual(store.seen('a'), undefined)
  })
})

describe('eviction and names', () => {
  test('the frame used longest ago is evicted, and a get or see renews', () => {
    const store = createFrameStore()
    for (let i = 0; i < 500; i++) store.put(`f${i}`, { scenarios: {} })
    store.get('f0', true)
    store.see('f1', 'x')
    store.put('extra', { scenarios: {} })
    assert.ok(store.get('f0'), 'f0 was used last, it stays')
    assert.ok(store.seen('f1'), 'f1 was seen, it stays')
    assert.strictEqual(store.get('f2'), undefined, 'f2 was used longest ago')
    assert.ok(store.get('extra'))
  })
  test('an rpc name over 200 characters is not recorded', () => {
    const store = createFrameStore()
    store.see('a', 'x'.repeat(201))
    store.see('a', 'x'.repeat(200))
    assert.deepStrictEqual(store.seen('a'), ['x'.repeat(200)])
  })
})
