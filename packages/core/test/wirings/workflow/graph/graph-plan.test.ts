import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import {
  closesCycle,
  planGraphTransitions,
  stripInstanceOrdinal,
} from '../../../../src/wirings/workflow/graph/graph-plan.js'

type Inst = { stepName: string; status: string; fromStepName?: string }

const plan = (
  nodes: Record<string, any>,
  instances: Inst[],
  options: {
    branches?: Record<string, string>
    entry?: string[]
    widths?: Record<string, number>
    recovered?: string[]
  } = {}
) =>
  planGraphTransitions(
    nodes,
    instances,
    options.branches ?? {},
    options.entry ?? ['a'],
    'g',
    options.widths ?? {},
    new Set(options.recovered ?? [])
  )

const fired = (result: ReturnType<typeof plan>) =>
  result.toFire.map((f) => f.instanceKey)

const ok = (stepName: string, fromStepName?: string): Inst => ({
  stepName,
  status: 'succeeded',
  fromStepName,
})
const bad = (stepName: string, fromStepName?: string): Inst => ({
  stepName,
  status: 'failed',
  fromStepName,
})

describe('planGraphTransitions: entries and chains', () => {
  test('an empty run fires the entry nodes', () => {
    const result = plan({ a: {}, b: {} }, [], { entry: ['a', 'b'] })
    assert.deepEqual(fired(result), ['a', 'b'])
  })

  test('a succeeded node fires its next, once', () => {
    const nodes = { a: { next: 'b' }, b: {} }
    assert.deepEqual(fired(plan(nodes, [ok('a')])), ['b'])
    assert.deepEqual(fired(plan(nodes, [ok('a'), ok('b', 'a')])), [])
  })

  test('a node still running is in flight and nothing else fires', () => {
    const result = plan({ a: { next: 'b' }, b: {} }, [
      { stepName: 'a', status: 'running' },
    ])
    assert.equal(result.hasInFlight, true)
    assert.deepEqual(fired(result), [])
  })
})

describe('planGraphTransitions: branch keys', () => {
  const nodes = { a: { next: { yes: 'b', no: 'c' } }, b: {}, c: {} }

  test('only the taken branch fires', () => {
    assert.deepEqual(
      fired(plan(nodes, [ok('a')], { branches: { a: 'yes' } })),
      ['b']
    )
    assert.deepEqual(fired(plan(nodes, [ok('a')], { branches: { a: 'no' } })), [
      'c',
    ])
  })

  test('no branch taken, or an unknown one, fires nothing', () => {
    assert.deepEqual(fired(plan(nodes, [ok('a')])), [])
    assert.deepEqual(
      fired(plan(nodes, [ok('a')], { branches: { a: 'maybe' } })),
      []
    )
  })
})

describe('planGraphTransitions: joins', () => {
  const nodes = {
    a: { next: ['b', 'c'] },
    b: { next: 'join' },
    c: { next: 'join' },
    join: { input: { x: { $ref: 'b' }, y: { $ref: 'c' } } },
  }

  test('a join waits for every node it reads', () => {
    const result = plan(nodes, [ok('a'), ok('b', 'a')])
    assert.deepEqual(fired(result), ['c'])
    const half = plan(nodes, [ok('a'), ok('b', 'a'), bad('c', 'a')])
    assert.deepEqual(fired(half), [])
    assert.equal(half.blockedWaiting, true)
  })

  test('a join fires once, when its last dependency lands', () => {
    const done = [ok('a'), ok('b', 'a'), ok('c', 'a')]
    assert.deepEqual(fired(plan(nodes, done)), ['join'])
    assert.deepEqual(fired(plan(nodes, [...done, ok('join', 'b')])), [])
  })
})

describe('planGraphTransitions: back-edges', () => {
  const nodes = {
    begin: { next: 'attempt' },
    attempt: { next: { again: 'attempt', done: 'finish' } },
    finish: {},
  }

  test('a back-edge re-fires its target under a new ordinal', () => {
    const result = plan(nodes, [ok('begin'), ok('attempt', 'begin')], {
      entry: ['begin'],
      branches: { attempt: 'again' },
    })
    assert.deepEqual(fired(result), ['attempt#1'])
  })

  test('a consumed back-edge does not fire twice', () => {
    const result = plan(
      nodes,
      [ok('begin'), ok('attempt', 'begin'), ok('attempt#1', 'attempt')],
      { entry: ['begin'], branches: { attempt: 'again', 'attempt#1': 'done' } }
    )
    assert.deepEqual(fired(result), ['finish'])
  })

  test('a forward edge into a visited node is dropped', () => {
    const result = plan({ a: { next: ['b', 'c'] }, b: { next: 'c' }, c: {} }, [
      ok('a'),
      ok('b', 'a'),
      ok('c', 'a'),
    ])
    assert.deepEqual(fired(result), [])
  })

  test('closesCycle follows both next and recover edges', () => {
    const graph = {
      a: { next: 'done', recover: 'fallback' },
      fallback: { next: 'a' },
      done: {},
    }
    assert.equal(closesCycle('fallback', 'a', graph), true)
    assert.equal(closesCycle('a', 'fallback', graph), true)
    assert.equal(closesCycle('a', 'done', graph), false)
  })
})

describe('planGraphTransitions: forEach widths', () => {
  const nodes = {
    list: { next: 'fan' },
    fan: { forEach: { $ref: 'list', path: 'rows' }, next: 'after' },
    after: {},
  }

  test('the fan-out waits for its width to be known', () => {
    const result = plan(nodes, [ok('list')], { entry: ['list'] })
    assert.deepEqual(fired(result), [])
    assert.equal(result.blockedWaiting, true)
  })

  test('one instance per item fires, in parallel', () => {
    const result = plan(nodes, [ok('list')], {
      entry: ['list'],
      widths: { fan: 3 },
    })
    assert.deepEqual(fired(result), ['fan[0]', 'fan[1]', 'fan[2]'])
    assert.deepEqual(
      result.toFire.map((f) => f.itemIndex),
      [0, 1, 2]
    )
  })

  test('sequential mode fires one at a time', () => {
    const seq = { ...nodes, fan: { ...nodes.fan, mode: 'sequential' } }
    assert.deepEqual(
      fired(plan(seq, [ok('list')], { entry: ['list'], widths: { fan: 3 } })),
      ['fan[0]']
    )
    assert.deepEqual(
      fired(
        plan(seq, [ok('list'), ok('fan[0]', 'list')], {
          entry: ['list'],
          widths: { fan: 3 },
        })
      ),
      ['fan[1]']
    )
  })

  test('only missing instances fire', () => {
    const result = plan(nodes, [ok('list'), ok('fan[1]', 'list')], {
      entry: ['list'],
      widths: { fan: 3 },
    })
    assert.deepEqual(fired(result), ['fan[0]', 'fan[2]'])
  })

  test('next fires once every instance has succeeded', () => {
    const items = [0, 1, 2].map((i) => ok(`fan[${i}]`, 'list'))
    assert.deepEqual(
      fired(
        plan(nodes, [ok('list'), ...items.slice(0, 2)], {
          entry: ['list'],
          widths: { fan: 3 },
        })
      ),
      ['fan[2]']
    )
    assert.deepEqual(
      fired(
        plan(nodes, [ok('list'), ...items], {
          entry: ['list'],
          widths: { fan: 3 },
        })
      ),
      ['after']
    )
  })

  test('an empty fan-out carries on to next', () => {
    const result = plan(nodes, [ok('list')], {
      entry: ['list'],
      widths: { fan: 0 },
    })
    assert.deepEqual(fired(result), ['after'])
  })
})

describe('planGraphTransitions: recover edges', () => {
  test('a recovered failure fires its recover node, recording what failed', () => {
    const nodes = { a: { recover: 'fallback' }, fallback: {} }
    const result = plan(nodes, [bad('a')], { recovered: ['a'] })
    assert.deepEqual(fired(result), ['fallback'])
    assert.deepEqual(result.toFire[0]!.recoveringFrom, {
      nodeId: 'a',
      stepName: 'a',
    })
    assert.equal(result.hasInFlight, false)
  })

  test('the recover edge is consumed once the recover node exists', () => {
    const nodes = { a: { recover: 'fallback' }, fallback: {} }
    const result = plan(nodes, [bad('a'), ok('fallback', 'a')], {
      recovered: ['a'],
    })
    assert.deepEqual(fired(result), [])
  })

  test("recover: 'ignore' counts as done and carries on to next", () => {
    const nodes = { a: { recover: 'ignore', next: 'b' }, b: {} }
    const result = plan(nodes, [bad('a')], { recovered: ['a'] })
    assert.deepEqual(fired(result), ['b'])
  })

  test('a node reading a recovered failure is skipped, not waited on', () => {
    const nodes = {
      a: { recover: 'fallback', next: 'b' },
      fallback: {},
      b: { input: { x: { $ref: 'a' } } },
    }
    const result = plan(nodes, [bad('a'), ok('fallback', 'a')], {
      recovered: ['a'],
    })
    assert.deepEqual(fired(result), [])
    assert.equal(result.blockedWaiting, false)
  })

  test('a recover node already visited fires again, per failing instance', () => {
    const nodes = {
      a: { recover: 'fallback', next: { again: 'a' } },
      fallback: { next: { again: 'a' } },
    }
    const result = plan(
      nodes,
      [bad('a'), ok('fallback', 'a'), bad('a#1', 'fallback')],
      { recovered: ['a', 'a#1'], branches: { fallback: 'again' } }
    )
    assert.deepEqual(fired(result), ['fallback#1'])
    assert.deepEqual(result.toFire[0]!.recoveringFrom, {
      nodeId: 'a',
      stepName: 'a#1',
    })
  })

  test('a recover edge back into the failing node loops', () => {
    const nodes = {
      work: { recover: 'fallback', next: 'finish' },
      fallback: { next: { again: 'work', done: 'finish' } },
      finish: {},
    }
    const result = plan(nodes, [bad('work'), ok('fallback', 'work')], {
      entry: ['work'],
      recovered: ['work'],
      branches: { fallback: 'again' },
    })
    assert.deepEqual(fired(result), ['work#1'])
  })

  test('each failing fanned instance fires its own recover instance', () => {
    const nodes = {
      list: { next: 'fan' },
      fan: { forEach: { $ref: 'list', path: 'rows' }, recover: 'handler' },
      handler: {},
    }
    const result = plan(
      nodes,
      [
        ok('list'),
        bad('fan[0]', 'list'),
        ok('fan[1]', 'list'),
        bad('fan[2]', 'list'),
      ],
      { entry: ['list'], widths: { fan: 3 }, recovered: ['fan[0]', 'fan[2]'] }
    )
    assert.deepEqual(fired(result), ['handler', 'handler#1'])
    assert.deepEqual(
      result.toFire.map((f) => f.recoveringFrom?.stepName),
      ['fan[0]', 'fan[2]']
    )
  })
})

describe('stripInstanceOrdinal', () => {
  test('removes loop ordinals and fan-out indexes', () => {
    assert.equal(stripInstanceOrdinal('a'), 'a')
    assert.equal(stripInstanceOrdinal('a#2'), 'a')
    assert.equal(stripInstanceOrdinal('fan[3]'), 'fan')
    assert.equal(stripInstanceOrdinal('a#x'), 'a#x')
  })
})
