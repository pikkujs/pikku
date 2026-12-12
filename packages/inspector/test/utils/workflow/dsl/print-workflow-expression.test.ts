import { strict as assert } from 'assert'
import { describe, test } from 'node:test'
import {
  printAssocAssignment,
  printExpression,
  printJsonValue,
  quoteString,
  UnprintableExpressionError,
} from '../../../../src/utils/workflow/dsl/print-workflow-expression.js'

const print = (tree: unknown) => printExpression(tree, { dataName: 'data' })

describe('printExpression — references', () => {
  test('each root prints as the name the source used', () => {
    assert.equal(print(['data']), 'data')
    assert.equal(
      print(['data', 'order', 'items', 0, 'price']),
      'data.order.items[0].price'
    )
    assert.equal(print(['state', 'total']), 'total')
    assert.equal(print(['step', 'order', 'id']), 'order.id')
    assert.equal(print(['item', 'row', 'a-b']), "row['a-b']")
    assert.equal(
      printExpression(['wire', 'virtualUsers', 'shopper'], {
        dataName: 'data',
        wireNames: ['virtualUsers'],
      }),
      'virtualUsers.shopper'
    )
  })

  test('a wire root with no source form is refused', () => {
    assert.throws(() => print(['wire', 'virtualUsers']), /no source form/)
  })

  test("the run's id and name print off the wire object the source names", () => {
    const on = (wireObject: string) => (tree: unknown) =>
      printExpression(tree, { dataName: 'data', wireObject })
    assert.equal(on('workflow')(['wire', 'runId']), 'workflow.runId')
    assert.equal(on('workflow')(['wire', 'name']), 'workflow.name')
    assert.equal(
      on('scenario')(['wire', 'runId', 'length']),
      'scenario.runId.length'
    )
    assert.throws(() => print(['wire', 'runId']), /no source form/)
    assert.throws(() => on('workflow')(['wire', 'getRun']), /no source form/)
  })

  test('the input parameter prints under the name it is given', () => {
    assert.equal(
      printExpression(['data', 'x'], { dataName: 'input' }),
      'input.x'
    )
  })

  test('a name that is not an identifier is refused, not printed', () => {
    assert.throws(
      () => print(['step', 'not valid', 'x']),
      UnprintableExpressionError
    )
  })

  test('optional chains keep their short-circuit', () => {
    assert.equal(print(['get?', ['data', 'list'], 0]), 'data.list?.[0]')
    assert.equal(
      print(['get', ['get?', ['data'], 'user'], 'name']),
      'data?.user.name'
    )
    assert.equal(
      print(['get', ['data', 'items'], ['state', 'i']]),
      'data.items[i]'
    )
  })
})

describe('printExpression — precedence', () => {
  test('parentheses appear only where the grouping needs them', () => {
    assert.equal(print(['*', ['+', 1, 2], 3]), '(1 + 2) * 3')
    assert.equal(print(['+', 1, ['*', 2, 3]]), '1 + 2 * 3')
    assert.equal(print(['-', 1, ['-', 2, 3]]), '1 - (2 - 3)')
    assert.equal(print(['-', ['-', 1, 2], 3]), '1 - 2 - 3')
    assert.equal(print(['!', ['===', ['data', 'a'], 1]]), '!(data.a === 1)')
    assert.equal(
      print(['===', ['!', ['data', 'a']], false]),
      '!data.a === false'
    )
  })

  test('?? never sits beside || or && without parentheses', () => {
    assert.equal(
      print(['??', ['data', 'a'], ['||', ['data', 'b'], ['data', 'c']]]),
      'data.a ?? (data.b || data.c)'
    )
    assert.equal(
      print(['||', ['??', ['data', 'a'], ['data', 'b']], ['data', 'c']]),
      '(data.a ?? data.b) || data.c'
    )
  })

  test('a ternary groups on the condition and the true branch', () => {
    assert.equal(
      print([
        '?:',
        ['?:', ['data', 'a'], 1, 2],
        ['?:', ['data', 'b'], 3, 4],
        5,
      ]),
      '(data.a ? 1 : 2) ? (data.b ? 3 : 4) : 5'
    )
    assert.equal(
      print(['+', ['?:', ['data', 'a'], 1, 2], 3]),
      '(data.a ? 1 : 2) + 3'
    )
  })

  test('unary signs do not fuse into ++ or --', () => {
    assert.equal(print(['neg', ['neg', ['data', 'n']]]), '-(-data.n)')
    assert.equal(print(['neg', -1]), '-(-1)')
    assert.equal(print(['-', ['data', 'a'], -1]), 'data.a - -1')
    assert.equal(print(['neg', ['+', 1, 2]]), '-(1 + 2)')
  })

  test('a method call on a number literal is parenthesised', () => {
    assert.equal(print(['call', 'toFixed', 5, 2]), '(5).toFixed(2)')
  })
})

describe('printExpression — literals and collections', () => {
  test('strings pick the quote that needs fewer escapes', () => {
    assert.equal(quoteString("it's"), '"it\'s"')
    assert.equal(quoteString('plain'), "'plain'")
    assert.equal(quoteString('a\nb\\c'), "'a\\nb\\\\c'")
    assert.equal(quoteString(' '), "'\\u2028'")
  })

  test('templates escape backticks and ${', () => {
    assert.equal(
      print(['tpl', 'a`b', ['data', 'x'], '${c}']),
      '`a\\`b${data.x}\\${c}`'
    )
  })

  test('objects and arrays, with spreads, shorthand and quoted keys', () => {
    assert.equal(
      print([
        'obj',
        ['a', ['step', 'a']],
        ['b-c', 1],
        ['...', ['data', 'rest']],
      ]),
      "{ a, 'b-c': 1, ...data.rest }"
    )
    assert.equal(
      print(['arr', 1, ['...', ['data', 'xs']], null]),
      '[1, ...data.xs, null]'
    )
    assert.equal(print(['obj']), '{}')
    assert.equal(print(['undef']), 'undefined')
  })

  test('lambdas print as arrows, an object body in parentheses', () => {
    assert.equal(
      print([
        'call',
        'map',
        ['data', 'xs'],
        ['lambda', ['x'], ['obj', ['v', ['item', 'x']]]],
      ]),
      'data.xs.map((x) => ({ v: x }))'
    )
    assert.equal(
      print([
        'call',
        'reduce',
        ['data', 'xs'],
        ['lambda', ['a', 'x'], ['+', ['item', 'a'], ['item', 'x']]],
        0,
      ]),
      'data.xs.reduce((a, x) => a + x, 0)'
    )
  })

  test('functions print as calls', () => {
    assert.equal(
      print(['fn', 'Math.max', ['data', 'a'], 1]),
      'Math.max(data.a, 1)'
    )
  })

  test('JSON values print as literals', () => {
    assert.equal(
      printJsonValue({ a: [1, 'x', null], 'b-c': true }),
      "{ a: [1, 'x', null], 'b-c': true }"
    )
  })
})

describe('printExpression — refusals', () => {
  test('an unknown operator is named', () => {
    assert.throws(
      () => print(['pow', 1, 2]),
      /unknown expression operator 'pow'/
    )
  })

  test('a bare object is not an expression', () => {
    assert.throws(() => print({ a: 1 }), /not an expression/)
  })

  test('a number with no literal form is refused', () => {
    assert.throws(() => print(Number.NaN), /no literal form/)
  })
})

describe('printAssocAssignment', () => {
  test('an assoc on the variable prints as a property assignment', () => {
    assert.equal(
      printAssocAssignment(
        ['assoc', ['state', 'cfg'], ['a', 'b'], ['state', 'total']],
        'cfg',
        { dataName: 'data' }
      ),
      'cfg.a.b = total'
    )
  })

  test('a tree that is not an assoc is left to the caller', () => {
    assert.equal(
      printAssocAssignment(['state', 'x'], 'x', { dataName: 'data' }),
      undefined
    )
  })

  test('an assoc on another variable is refused', () => {
    assert.throws(
      () =>
        printAssocAssignment(['assoc', ['state', 'other'], ['a'], 1], 'cfg', {
          dataName: 'data',
        }),
      UnprintableExpressionError
    )
  })
})
