import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  evaluateExpression,
  validateExpression,
  type ExpressionScope,
} from '../../../../src/wirings/workflow/graph/workflow-expression.js'

const casesFile = join(
  import.meta.dirname,
  '../../../../../../inspector-parity/fixtures/workflow_expr/cases.json'
)

type SharedCases = {
  scope: {
    data: unknown
    state: Record<string, unknown>
    step: Record<string, unknown>
    item: Record<string, unknown>
  }
  cases: Array<{ source: string; tree: unknown }>
}

const shared: SharedCases = JSON.parse(readFileSync(casesFile, 'utf8'))

const scope = (over: Partial<ExpressionScope> = {}): ExpressionScope => ({
  data: shared.scope.data,
  state: shared.scope.state,
  step: shared.scope.step,
  item: shared.scope.item,
  ...over,
})

const evalJs = (source: string): unknown => {
  const names = [
    ...Object.keys(shared.scope.state),
    ...Object.keys(shared.scope.step),
    ...Object.keys(shared.scope.item),
  ]
  const values = [
    ...Object.values(shared.scope.state),
    ...Object.values(shared.scope.step),
    ...Object.values(shared.scope.item),
  ]
  const fn = new Function('data', ...names, `return (${source})`)
  return fn(shared.scope.data, ...values)
}

const run = (tree: unknown, over?: Partial<ExpressionScope>) =>
  evaluateExpression(tree, scope(over))

describe('workflow expressions: compiled by the inspector, evaluated by core', () => {
  test('every shared case has a compiled tree', () => {
    const missing = shared.cases.filter((c) => c.tree === null)
    assert.deepEqual(
      missing.map((c) => c.source),
      [],
      'run the Go expression test with UPDATE_EXPR_CASES=1'
    )
  })

  for (const c of shared.cases) {
    if (c.tree === null) continue
    test(`matches JavaScript: ${c.source}`, () => {
      validateExpression(c.tree)
      assert.deepEqual(run(c.tree), evalJs(c.source))
    })
  }
})

describe('workflow expressions: semantics', () => {
  test('literals are values, arrays are nodes', () => {
    assert.equal(run(5), 5)
    assert.equal(run('s'), 's')
    assert.equal(run(null), null)
    assert.equal(run(['undef']), undefined)
    assert.deepEqual(run(['arr', 1, ['arr', 2]]), [1, [2]])
  })

  test('references read data, state, step results and items by path', () => {
    assert.equal(run(['data', 'order', 'total']), 120)
    assert.equal(run(['state', 'total']), 3)
    assert.equal(run(['step', 'order', 'items', 0, 'price']), 10)
    assert.equal(run(['item', 'item', 'quantity']), 3)
    assert.equal(run(['state', 'names', 'length']), 1)
  })

  test('reading through undefined throws like JavaScript, optional chains short-circuit', () => {
    assert.throws(
      () => run(['data', 'x', 'y']),
      /Cannot read properties of null/
    )
    assert.equal(run(['get', ['get?', ['data', 'x'], 'y'], 'z']), undefined)
    assert.equal(run(['get?', ['data', 'order'], 'total']), 120)
  })

  test('&&, || and ?? do not evaluate the right side when they need not', () => {
    const boom = ['data', 'x', 'y']
    assert.equal(run(['&&', false, boom]), false)
    assert.equal(run(['||', 'a', boom]), 'a')
    assert.equal(run(['??', 0, boom]), 0)
    assert.equal(run(['?:', true, 1, boom]), 1)
  })

  test('assoc copies the object with one path replaced', () => {
    const cfg = { a: { b: 1, c: 2 }, d: 3 }
    const out = run(['assoc', ['state', 'cfg'], ['a', 'b'], 9], {
      state: { cfg },
    }) as any
    assert.deepEqual(out, { a: { b: 9, c: 2 }, d: 3 })
    assert.equal(cfg.a.b, 1)
  })

  test('assoc through a missing object throws like obj.a.b = x would', () => {
    assert.throws(
      () =>
        run(['assoc', ['state', 'cfg'], ['z', 'b'], 1], { state: { cfg: {} } }),
      /Cannot set properties of undefined/
    )
  })

  test('push and += rewrites evaluate to the new value', () => {
    assert.deepEqual(run(['arr', ['...', ['state', 'names']], 'y']), ['x', 'y'])
    assert.equal(
      run([
        '+',
        ['state', 'total'],
        ['*', ['item', 'item', 'price'], ['item', 'item', 'quantity']],
      ]),
      24
    )
  })

  test('lambda parameters shadow outer items only inside the lambda', () => {
    const tree = [
      'call',
      'map',
      ['arr', 1, 2],
      ['lambda', ['item'], ['+', ['item', 'item'], 1]],
    ]
    assert.deepEqual(run(tree), [2, 3])
    assert.equal(run(['item', 'item', 'price']), 7)
  })

  test('reduce passes the accumulator and the element', () => {
    const tree = [
      'call',
      'reduce',
      ['arr', 1, 2, 3],
      ['lambda', ['acc', 'n'], ['+', ['item', 'acc'], ['item', 'n']]],
      10,
    ]
    assert.equal(run(tree), 16)
  })

  test('a method on the wrong type throws like JavaScript', () => {
    assert.throws(() => run(['call', 'trim', 5]), /trim is not a function/)
    assert.throws(
      () => run(['call', 'map', 'abc', ['lambda', ['x'], 1]]),
      /map is not a function/
    )
  })
})

describe('workflow expressions: safety', () => {
  test('prototype properties are refused', () => {
    for (const key of ['__proto__', 'constructor', 'prototype']) {
      assert.throws(() => run(['data', key]), /not allowed/)
      assert.throws(() => run(['get', ['data'], key]), /not allowed/)
    }
  })

  test('only own properties are read: an inherited member fails rather than read as undefined', () => {
    assert.throws(() => run(['get', ['obj'], 'toString']), /inherits/)
    assert.throws(() => run(['state', 'names', 'map']), /inherits/)
    assert.throws(() => run(['get', 'abc', 'toUpperCase']), /inherits/)
    assert.throws(() => run(['get', 5, 'toFixed']), /inherits/)
    assert.equal(run(['get', ['obj'], 'missing']), undefined)
    assert.equal(run(['get', ['obj', ['toString', 1]], 'toString']), 1)
    assert.equal(run(['get', 'abc', 'length']), 3)
    assert.equal(run(['get', 'abc', 1]), 'b')
    assert.equal(run(['get', 'abc', '1']), 'b')
    assert.equal(run(['get', 'abc', '01']), undefined)
    assert.equal(run(['get', 'abc', '1.0']), undefined)
  })

  test('__proto__ as an object key is data, not a prototype', () => {
    const out = run(['obj', ['__proto__', ['obj', ['polluted', true]]]]) as any
    assert.equal(({} as any).polluted, undefined)
    assert.equal(Object.getPrototypeOf(out), Object.prototype)
    assert.deepEqual(Object.keys(out), ['__proto__'])
  })

  test('assoc cannot write through __proto__', () => {
    assert.throws(
      () => run(['assoc', ['obj'], ['__proto__', 'x'], 1]),
      /not allowed/
    )
    assert.equal(({} as any).x, undefined)
  })

  test('validation refuses unknown operators, methods and functions', () => {
    assert.throws(
      () => validateExpression(['eval', 'x']),
      /unknown expression operator 'eval'/
    )
    assert.throws(
      () => validateExpression(['call', 'constructor', ['data']]),
      /method 'constructor'/
    )
    assert.throws(
      () => validateExpression(['fn', 'Function', 'x']),
      /function 'Function'/
    )
    assert.throws(() => validateExpression(['lambda', ['x'], 1]), /lambda/)
    assert.throws(() => validateExpression({ op: '+' }), /object/)
  })

  test('validation caps depth and size', () => {
    let deep: unknown = 1
    for (let i = 0; i < 100; i++) deep = ['!', deep]
    assert.throws(() => validateExpression(deep), /deeper than 64/)
    const wide = ['arr', ...Array.from({ length: 10_001 }, () => 1)]
    assert.throws(() => validateExpression(wide), /more than 10000 nodes/)
  })

  test('evaluation stops after the step budget', () => {
    const big = ['arr', ...Array.from({ length: 1000 }, (_, i) => i)]
    const nested = [
      'call',
      'map',
      big,
      [
        'lambda',
        ['a'],
        [
          'call',
          'map',
          big,
          ['lambda', ['b'], ['+', ['item', 'a'], ['item', 'b']]],
        ],
      ],
    ]
    assert.throws(() => run(nested), /evaluation budget/)
  })

  test('string results are capped', () => {
    const tree = [
      'call',
      'reduce',
      ['arr', ...Array.from({ length: 30 }, () => 0)],
      ['lambda', ['acc'], ['+', ['item', 'acc'], ['item', 'acc']]],
      'x'.repeat(1024),
    ]
    assert.throws(() => run(tree), /larger than/)
  })
})
