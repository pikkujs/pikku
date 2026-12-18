import { strict as assert } from 'assert'
import { describe, test } from 'node:test'
import {
  GraphNotStructuredError,
  GraphToDslError,
  graphToDslWorkflow,
} from '../../../../src/utils/workflow/dsl/graph-to-dsl.js'
import { graphToWorkflowCode } from '../../../../src/utils/workflow/dsl/graph-to-code.js'
import type { SerializedWorkflowGraph } from '../../../../src/utils/workflow/graph/workflow-graph.types.js'

type Nodes = Record<string, Record<string, unknown>>

const graph = (
  nodes: Nodes,
  extra: Record<string, unknown> = {},
  entry?: string
): SerializedWorkflowGraph => {
  const full: Nodes = {}
  for (const [id, node] of Object.entries(nodes))
    full[id] = { nodeId: id, ...node }
  return {
    name: 'wf',
    pikkuFuncId: 'wf',
    source: 'dsl',
    nodes: full,
    entryNodeIds: [entry ?? Object.keys(nodes)[0]!].filter(Boolean) as string[],
    ...extra,
  } as unknown as SerializedWorkflowGraph
}

const rpc = (name: string, extra: Record<string, unknown> = {}) => ({
  rpcName: `${name}Fn`,
  stepName: name,
  stepNameExpr: name,
  inputExpr: ['obj'],
  ...extra,
})

const body = (code: string): string[] => {
  const lines = code.split('\n')
  const start = lines.findIndex((l) => l.includes('=> {')) + 1
  const end = lines.lastIndexOf('  },')
  return lines.slice(start, end).map((l) => l.slice(4))
}

const gen = (g: SerializedWorkflowGraph) =>
  body(graphToDslWorkflow(g)).join('\n')

describe('graphToDslWorkflow — shape of the file', () => {
  test('wraps the body in the workflow function with its config', () => {
    const code = graphToDslWorkflow(
      graph(
        { a: rpc('A') },
        { title: 'T', tags: ['x'], expose: true, auth: false, skip: 'later' }
      ),
      { pikkuImportPath: './types.js' }
    )
    assert.equal(
      code,
      [
        "import { pikkuWorkflowFunc } from './types.js'",
        '',
        'export const wf = pikkuWorkflowFunc<any, any>({',
        "  title: 'T',",
        "  tags: ['x'],",
        '  expose: true,',
        '  auth: false,',
        "  skip: 'later',",
        '  func: async ({}, data, { workflow }) => {',
        "    await workflow.do('A', 'AFn', {})",
        '  },',
        '})',
        '',
      ].join('\n')
    )
  })

  test('preserves the orchestrator queue only when declared', () => {
    const workflow = graph({ a: rpc('A') })
    assert.doesNotMatch(graphToDslWorkflow(workflow), /queue:/)
    const code = graphToDslWorkflow({
      ...workflow,
      queue: { batchSize: 2, lockDuration: 30000 },
    })
    assert.ok(code.includes('  queue: { batchSize: 2, lockDuration: 30000 },'))
  })

  test('the input parameter avoids a name the workflow already uses', () => {
    const code = graphToDslWorkflow(
      graph({
        a: rpc('A', {
          outputVar: 'data',
          inputExpr: ['obj', ['x', ['data', 'x']]],
          next: 'b',
        }),
        b: rpc('B', { inputExpr: ['step', 'data'] }),
      })
    )
    assert.match(code, /func: async \(\{\}, input, \{ workflow \}\)/)
    assert.match(
      code,
      /const data = await workflow.do\('A', 'AFn', \{ x: input.x \}\)/
    )
  })

  test('an empty graph is an empty body', () => {
    assert.equal(gen(graph({}, {}, undefined)), '')
  })
})

describe('graphToDslWorkflow — steps', () => {
  test('function nodes: output binding, options, return and no input', () => {
    const out = gen(
      graph({
        a: rpc('A', {
          outputVar: 'a',
          options: { retries: 2, retryDelay: '1s' },
          compensate: false,
          next: 'b',
        }),
        b: { rpcName: 'bFn', stepName: 'B', stepNameExpr: 'B', next: 'c' },
        c: rpc('C', { returns: true, inputExpr: ['step', 'a'] }),
      })
    )
    assert.equal(
      out,
      [
        "const a = await workflow.do('A', 'AFn', {}, { retries: 2, retryDelay: '1s', compensate: false })",
        "await workflow.do('B', 'bFn')",
        "return await workflow.do('C', 'CFn', a)",
      ].join('\n')
    )
  })

  test('a templated step name prints as the template', () => {
    const out = gen(
      graph({
        a: rpc('Charge ${item.id}', {
          stepNameExpr: ['tpl', 'Charge ', ['item', 'item', 'id'], ''],
        }),
      })
    )
    assert.equal(
      out,
      "await workflow.do(`Charge ${item.id}`, 'Charge ${item.id}Fn', {})"
    )
  })

  test('sleep, suspend, milestone, waitFor, approval', () => {
    const out = gen(
      graph({
        s: {
          flow: 'sleep',
          stepName: 'Nap',
          stepNameExpr: 'Nap',
          duration: '5m',
          next: 'u',
        },
        u: { flow: 'suspend', reason: 'hold', next: 'm' },
        m: { flow: 'milestone', reason: 'half', next: 'w' },
        w: {
          flow: 'waitFor',
          stepName: 'Wait',
          stepNameExpr: 'Wait',
          checkRpc: 'check',
          inputExpr: ['obj', ['k', ['data', 'k']]],
          untilExpr: ['lambda', ['r'], ['item', 'r', 'done']],
          everyExpr: '5s',
          timeoutExpr: '1h',
          outputVar: 'w',
          next: 'p',
        },
        p: {
          flow: 'approval',
          reason: 'ok?',
          outputVar: 'gate',
          approversExpr: 'admins',
          expiryExpr: '1d',
          schemaKey: 'src/schemas#Decision',
        },
      })
    )
    assert.equal(
      out,
      [
        "await workflow.sleep('Nap', '5m')",
        "await workflow.suspend('hold')",
        "await workflow.milestone('half')",
        "const w = await workflow.waitFor('Wait', { check: 'check', input: { k: data.k }, until: (r) => r.done, every: '5s', timeout: '1h' })",
        "const gate = await workflow.approval('ok?', { approvers: 'admins', expiry: '1d', schema: Decision })",
      ].join('\n')
    )
  })

  test('an approval schema imports from the file its key names', () => {
    const code = graphToDslWorkflow(
      graph({
        p: {
          flow: 'approval',
          reason: 'ok?',
          schemaKey: 'src/schemas#Decision',
        },
      }),
      { schemaImportPath: ({ file }) => `../${file}.js` }
    )
    assert.match(code, /import \{ Decision \} from '..\/src\/schemas.js'/)
  })

  test('legacy cancellation keeps the run ID on the bound wire', () => {
    for (const source of ['scenario', 'dsl']) {
      const wire = source === 'scenario' ? 'scenario' : 'workflow'
      assert.equal(
        gen(graph({ c: { flow: 'cancel' } }, { source })),
        `throw new WorkflowCancelledException(${wire}.runId)`
      )
      assert.equal(
        gen(graph({ c: { flow: 'cancel', reason: 'stop' } }, { source })),
        `throw new WorkflowCancelledException(${wire}.runId, 'stop')`
      )
    }
    assert.equal(
      gen(graph({ c: { flow: 'cancel', cancelArgs: [] } })),
      'throw new WorkflowCancelledException()'
    )
  })

  test('return, fail and cancel end the chain', () => {
    assert.equal(
      gen(graph({ r: { flow: 'return', outputExpr: ['obj', ['ok', true]] } })),
      'return { ok: true }'
    )
    assert.equal(
      gen(
        graph({
          f: {
            flow: 'fail',
            errorName: 'Error',
            messageExpr: ['tpl', 'bad ', ['data', 'x'], ''],
          },
        })
      ),
      'throw new Error(`bad ${data.x}`)'
    )
    const code = graphToDslWorkflow(
      graph({ c: { flow: 'cancel', reason: 'stop' } })
    )
    assert.match(
      code,
      /import \{ pikkuWorkflowFunc, WorkflowCancelledException \}/
    )
    assert.match(
      code,
      /throw new WorkflowCancelledException\(workflow\.runId, 'stop'\)/
    )
    assert.equal(
      gen(graph({ c: { flow: 'cancel', cancelArgs: [['data', 'id']] } })),
      'throw new WorkflowCancelledException(data.id)'
    )
    assert.equal(
      gen(
        graph({
          c: {
            flow: 'cancel',
            cancelArgs: [
              ['wire', 'runId'],
              ['data', 'reason'],
            ],
          },
        })
      ),
      'throw new WorkflowCancelledException(workflow.runId, data.reason)'
    )
  })
})

describe('graphToDslWorkflow — control flow', () => {
  test('a branch continues after its arms, and an empty arm stays empty', () => {
    const out = gen(
      graph({
        b: {
          flow: 'branch',
          branches: [
            { conditionExpr: ['data', 'a'], entry: 'x' },
            { conditionExpr: ['data', 'b'] },
            { conditionExpr: ['data', 'c'], entry: 'y' },
          ],
          elseEntry: 'z',
          next: 'after',
        },
        x: rpc('X', { next: 'after' }),
        y: rpc('Y', { next: 'after' }),
        z: rpc('Z', { next: 'after' }),
        after: rpc('After'),
      })
    )
    assert.equal(
      out,
      [
        'if (data.a) {',
        "  await workflow.do('X', 'XFn', {})",
        '} else if (data.b) {',
        '} else if (data.c) {',
        "  await workflow.do('Y', 'YFn', {})",
        '} else {',
        "  await workflow.do('Z', 'ZFn', {})",
        '}',
        "await workflow.do('After', 'AfterFn', {})",
      ].join('\n')
    )
  })

  test('an if that ends an arm shares the continuation with the outer one', () => {
    const out = gen(
      graph({
        outer: {
          flow: 'branch',
          branches: [{ conditionExpr: ['data', 'a'], entry: 'inner' }],
          next: 'after',
        },
        inner: {
          flow: 'branch',
          branches: [{ conditionExpr: ['data', 'b'], entry: 'x' }],
          elseEntry: 'y',
          next: 'after',
        },
        x: rpc('X', { next: 'after' }),
        y: rpc('Y', { next: 'after' }),
        after: rpc('After'),
      })
    )
    assert.equal(
      out,
      [
        'if (data.a) {',
        '  if (data.b) {',
        "    await workflow.do('X', 'XFn', {})",
        '  } else {',
        "    await workflow.do('Y', 'YFn', {})",
        '  }',
        '}',
        "await workflow.do('After', 'AfterFn', {})",
      ].join('\n')
    )
  })

  test('a switch stacks labels that share a body and breaks the rest', () => {
    const out = gen(
      graph({
        sw: {
          flow: 'switch',
          expr: ['data', 'k'],
          cases: [
            { value: 'a', entry: 'x' },
            { value: 'b', entry: 'x' },
            { value: 'c' },
            { value: 1, entry: 'y' },
            { value: 'd', entry: 'z' },
          ],
          defaultEntry: 'z',
          next: 'after',
        },
        x: rpc('X', { next: 'after' }),
        y: { flow: 'return', outputExpr: 1 },
        z: rpc('Z', { next: 'after' }),
        after: rpc('After'),
      })
    )
    assert.equal(
      out,
      [
        'switch (data.k) {',
        "  case 'a':",
        "  case 'b':",
        "    await workflow.do('X', 'XFn', {})",
        '    break',
        "  case 'c':",
        '    break',
        '  case 1:',
        '    return 1',
        "  case 'd':",
        '  default:',
        "    await workflow.do('Z', 'ZFn', {})",
        '}',
        "await workflow.do('After', 'AfterFn', {})",
      ].join('\n')
    )
  })

  test('try and catch are blocks of their own, and the step after is not inside', () => {
    const out = gen(
      graph({
        t: {
          flow: 'try',
          tryEntry: 'a',
          catchEntry: 'b',
          errorVar: 'e',
          next: 'after',
        },
        a: rpc('A'),
        b: rpc('B', { inputExpr: ['obj', ['why', ['item', 'e', 'message']]] }),
        after: rpc('After'),
      })
    )
    assert.equal(
      out,
      [
        'try {',
        "  await workflow.do('A', 'AFn', {})",
        '} catch (e) {',
        "  await workflow.do('B', 'BFn', { why: e.message })",
        '}',
        "await workflow.do('After', 'AfterFn', {})",
      ].join('\n')
    )
  })

  test('sequential and parallel loops', () => {
    const out = gen(
      graph(
        {
          loop: {
            flow: 'fanout',
            mode: 'sequential',
            itemVar: 'item',
            sourceExpr: ['data', 'items'],
            childEntry: 'seq',
            next: 'par',
          },
          seq: rpc('Seq', {
            inputExpr: ['obj', ['id', ['item', 'item', 'id']]],
          }),
          par: {
            flow: 'fanout',
            mode: 'parallel',
            itemVar: 'u',
            indexVar: 'i',
            sourceExpr: ['data', 'users'],
            childEntry: 'mail',
            outputVar: 'ids',
            resultVar: 'mail',
            itemResultExpr: ['step', 'mail', 'id'],
            after: [
              {
                nodeId: 'par_after0',
                flow: 'set',
                variable: 'sent',
                expr: ['+', ['state', 'sent'], 1],
              },
            ],
          },
          mail: rpc('Mail', { outputVar: 'mail' }),
        },
        { context: { sent: { type: 'number', default: 0 } } }
      )
    )
    assert.equal(
      out,
      [
        'let sent = 0',
        'for (const item of data.items) {',
        "  await workflow.do('Seq', 'SeqFn', { id: item.id })",
        '}',
        'const ids = await Promise.all(data.users.map(async (u, i) => {',
        "  const mail = await workflow.do('Mail', 'MailFn', {})",
        '  sent++',
        '  return mail.id',
        '}))',
      ].join('\n')
    )
  })

  test('a literal array a loop iterates becomes a module constant', () => {
    const code = graphToDslWorkflow(
      graph({
        loop: {
          flow: 'fanout',
          mode: 'sequential',
          itemVar: 'q',
          sourceExpr: ['arr', 'a', 'b'],
          childEntry: 's',
        },
        s: rpc('S'),
      })
    )
    assert.match(code, /const loopSource1 = \['a', 'b'\]\n/)
    assert.match(code, /for \(const q of loopSource1\) \{/)
  })

  test('a parallel group destructures the results it binds', () => {
    const out = gen(
      graph({
        g: { flow: 'parallel', children: ['a', 'b'], next: 'h' },
        a: rpc('A', { outputVar: 'a', next: 'b' }),
        b: rpc('B', { outputVar: 'b' }),
        h: { flow: 'parallel', children: ['c', 'd'], outputVar: 'both' },
        c: rpc('C', { next: 'd' }),
        d: rpc('D'),
      })
    )
    assert.equal(
      out,
      [
        "const [a, b] = await Promise.all([workflow.do('A', 'AFn', {}), workflow.do('B', 'BFn', {})])",
        "const both = await Promise.all([workflow.do('C', 'CFn', {}), workflow.do('D', 'DFn', {})])",
      ].join('\n')
    )
  })
})

describe('graphToDslWorkflow — variables', () => {
  test('a step result written to a workflow variable is a let, then an assignment', () => {
    const out = gen(
      graph({
        a: rpc('A', { outputState: 'x', next: 'b' }),
        b: rpc('B', { outputState: 'x' }),
      })
    )
    assert.equal(
      out,
      [
        "let x = await workflow.do('A', 'AFn', {})",
        "x = await workflow.do('B', 'BFn', {})",
      ].join('\n')
    )
  })

  test('context variables come first, a scalar keeps its type and an any keeps object', () => {
    const out = gen(
      graph(
        { a: { flow: 'set', variable: 'n', value: 2, expr: 2 } },
        {
          context: {
            n: { type: 'number', default: 0 },
            label: { type: 'string', default: 'x' },
            loose: { type: 'object', default: 0 },
            list: { type: 'array', default: [] },
          },
        }
      )
    )
    assert.equal(
      out,
      [
        'let n = 0',
        "let label = 'x'",
        'let loose: any = 0',
        'let list = []',
        'n = 2',
      ].join('\n')
    )
  })

  test('each form of set prints as the statement that compiles to it', () => {
    const out = gen(
      graph(
        {
          a: {
            flow: 'set',
            variable: 'n',
            expression: 'n + 1',
            expr: ['+', ['state', 'n'], 1],
            next: 'b',
          },
          b: {
            flow: 'set',
            variable: 'n',
            expr: ['+', ['state', 'n'], 1],
            next: 'c',
          },
          c: {
            flow: 'set',
            variable: 'n',
            expr: ['-', ['state', 'n'], 3],
            next: 'd',
          },
          d: {
            flow: 'set',
            variable: 'xs',
            expr: ['arr', ['...', ['state', 'xs']], 1, ['data', 'y']],
            next: 'e',
          },
          e: {
            flow: 'set',
            variable: 'cfg',
            expr: ['assoc', ['state', 'cfg'], ['a', 'b'], 1],
            next: 'f',
          },
          f: {
            flow: 'set',
            variable: 'copy',
            expression: 'cfg',
            expr: ['state', 'cfg'],
          },
        },
        {
          context: {
            n: { type: 'number', default: 0 },
            xs: { type: 'array', default: [] },
            cfg: { type: 'object', default: { a: { b: 0 } } },
          },
        }
      )
    )
    assert.equal(
      out.split('\n').slice(3).join('\n'),
      [
        'n = n + 1',
        'n++',
        'n -= 3',
        'xs.push(1, data.y)',
        'cfg.a.b = 1',
        'const copy = cfg',
      ].join('\n')
    )
  })

  test('a literal assigned at the top of the body is declared bare first', () => {
    const out = gen(
      graph({ a: { flow: 'set', variable: 'n', value: 1, expr: 1 } })
    )
    assert.equal(out, ['let n', 'n = 1'].join('\n'))
  })

  test('a variable used after the arm that sets it is declared before the branch', () => {
    const out = gen(
      graph({
        b: {
          flow: 'branch',
          branches: [{ conditionExpr: ['data', 'a'], entry: 'x' }],
          elseEntry: 'y',
          next: 'use',
        },
        x: {
          flow: 'set',
          variable: 'tier',
          value: 'vip',
          expr: 'vip',
          next: 'use',
        },
        y: {
          flow: 'set',
          variable: 'tier',
          value: 'plain',
          expr: 'plain',
          next: 'use',
        },
        use: rpc('Use', { inputExpr: ['obj', ['tier', ['state', 'tier']]] }),
      })
    )
    assert.equal(
      out,
      [
        'let tier',
        'if (data.a) {',
        "  tier = 'vip'",
        '} else {',
        "  tier = 'plain'",
        '}',
        "await workflow.do('Use', 'UseFn', { tier })",
      ].join('\n')
    )
  })

  test('the same name in sibling arms is two local declarations', () => {
    const out = gen(
      graph({
        b: {
          flow: 'branch',
          branches: [{ conditionExpr: ['data', 'a'], entry: 'x' }],
          elseEntry: 'y',
        },
        x: rpc('X', { outputVar: 'r' }),
        y: rpc('Y', { outputVar: 'r' }),
      })
    )
    assert.equal(out.match(/const r = /g)?.length, 2)
  })

  test('a name defined in two switch clauses is declared before the switch', () => {
    const out = gen(
      graph({
        sw: {
          flow: 'switch',
          expr: ['data', 'k'],
          cases: [
            { value: 'a', entry: 'x' },
            { value: 'b', entry: 'y' },
          ],
        },
        x: rpc('X', { outputVar: 'r' }),
        y: rpc('Y', { outputVar: 'r' }),
      })
    )
    assert.match(out, /^let r\n/)
  })
})

describe('graphToDslWorkflow — scenarios', () => {
  const scenario = (nodes: Nodes) => ({
    ...graph(nodes),
    source: 'scenario' as const,
    scenario: true,
  })

  test('wire calls print as scenario calls with the virtual user named', () => {
    const code = graphToDslWorkflow(
      scenario({
        a: {
          flow: 'wireCall',
          method: 'do',
          stepName: 'places',
          args: ['places', 'placeOrder', ['obj', ['sku', ['data', 'sku']]]],
          options: ['obj', ['virtualUser', 'shopper'], ['retries', 1]],
          outputVar: 'order',
          next: 'b',
        },
        b: {
          flow: 'wireCall',
          method: 'expectEventually',
          args: [
            'settles',
            'getOrder',
            ['obj'],
            ['lambda', ['o'], ['===', ['item', 'o', 'status'], 'paid']],
          ],
          options: ['obj', ['virtualUser', 'admin'], ['within', '5s']],
          next: 'c',
        },
        c: {
          flow: 'wireCall',
          method: 'setContext',
          args: [
            ['arr', 'orderId'],
            ['step', 'order', 'id'],
          ],
          next: 'd',
        },
        d: {
          flow: 'wireCall',
          method: 'runScheduledTask',
          args: ['sweep'],
          returns: true,
        },
      }),
      { pikkuImportPath: './t.js' }
    )
    assert.match(code, /import \{ pikkuScenario \} from '.\/t.js'/)
    assert.match(
      code,
      /func: async \(\{\}, data, \{ scenario, virtualUsers \}\)/
    )
    assert.deepEqual(body(code), [
      "const order = await scenario.do('places', 'placeOrder', { sku: data.sku }, { virtualUser: virtualUsers.shopper, retries: 1 })",
      "await scenario.expectEventually('settles', 'getOrder', {}, (o) => o.status === 'paid', { virtualUser: virtualUsers.admin, within: '5s' })",
      'scenario.context.orderId = order.id',
      "return await scenario.runScheduledTask('sweep')",
    ])
  })

  test('a wire call outside a scenario is refused', () => {
    assert.throws(
      () =>
        graphToDslWorkflow(
          graph({ a: { flow: 'wireCall', method: 'do', args: [] } })
        ),
      /belongs to a scenario/
    )
  })

  test('a method outside the scenario API is refused', () => {
    assert.throws(
      () =>
        graphToDslWorkflow(
          scenario({ a: { flow: 'wireCall', method: 'getRun', args: [] } })
        ),
      /'getRun' is not a scenario call/
    )
  })
})

describe('graphToDslWorkflow — what it refuses', () => {
  test('a node kind with no construct is named, not approximated', () => {
    assert.throws(
      () =>
        graphToDslWorkflow(graph({ a: { flow: 'inline', description: 'x' } })),
      (e: unknown) =>
        e instanceof GraphToDslError &&
        !(e instanceof GraphNotStructuredError) &&
        e.nodeId === 'a' &&
        /'inline' flow has no DSL construct/.test(e.message)
    )
  })

  test('a join is not structured', () => {
    assert.throws(
      () =>
        graphToDslWorkflow(
          graph(
            {
              a: rpc('A', { next: 'c' }),
              b: rpc('B', { next: 'c' }),
              c: rpc('C'),
              s: rpc('S', { next: 'a' }),
            },
            {},
            's'
          )
        ),
      GraphNotStructuredError
    )
  })

  test('a back-edge is not structured', () => {
    assert.throws(
      () =>
        graphToDslWorkflow(
          graph({ a: rpc('A', { next: 'b' }), b: rpc('B', { next: 'a' }) })
        ),
      /reached by more than one path/
    )
  })

  test('a try block that runs on into the step after it is not structured', () => {
    assert.throws(
      () =>
        graphToDslWorkflow(
          graph({
            t: { flow: 'try', tryEntry: 'a', catchEntry: 'b', next: 'after' },
            a: rpc('A', { next: 'after' }),
            b: rpc('B'),
            after: rpc('After'),
          })
        ),
      (e: unknown) =>
        e instanceof GraphNotStructuredError &&
        e.nodeId === 'after' &&
        /more than one path/.test(e.message)
    )
  })

  test('a branch with no arm left is refused, not printed as an empty if', () => {
    assert.throws(
      () => graphToDslWorkflow(graph({ b: { flow: 'branch', branches: [] } })),
      /at least one condition/
    )
  })

  test('two entries, an array next and an orphan are not structured', () => {
    assert.throws(
      () =>
        graphToDslWorkflow({
          ...graph({ a: rpc('A'), b: rpc('B') }),
          entryNodeIds: ['a', 'b'],
        }),
      /2 entry nodes/
    )
    assert.throws(
      () =>
        graphToDslWorkflow(
          graph({ a: rpc('A', { next: ['b', 'c'] }), b: rpc('B'), c: rpc('C') })
        ),
      /conditional or parallel edge/
    )
    assert.throws(
      () => graphToDslWorkflow(graph({ a: rpc('A'), orphan: rpc('Orphan') })),
      (e: unknown) =>
        e instanceof GraphNotStructuredError && e.nodeId === 'orphan'
    )
  })

  test('an arm that ends the run early is not structured', () => {
    assert.throws(
      () =>
        graphToDslWorkflow(
          graph({
            b: {
              flow: 'branch',
              branches: [{ conditionExpr: ['data', 'a'], entry: 'x' }],
              next: 'after',
            },
            x: rpc('X'),
            after: rpc('After'),
          })
        ),
      /ends its chain before the continuation/
    )
  })

  test('a graph that is not a DSL workflow is not structured', () => {
    assert.throws(
      () => graphToDslWorkflow({ ...graph({ a: rpc('A') }), source: 'graph' }),
      GraphNotStructuredError
    )
  })

  test('a node without the tree its source needs is refused', () => {
    assert.throws(
      () => graphToDslWorkflow(graph({ r: { flow: 'return' } })),
      /no outputExpr/
    )
    assert.throws(
      () =>
        graphToDslWorkflow(
          graph({
            b: { flow: 'branch', branches: [{ entry: 'x' }] },
            x: rpc('X'),
          })
        ),
      /no conditionExpr/
    )
  })

  test('names that cannot be identifiers are refused', () => {
    assert.throws(
      () =>
        graphToDslWorkflow({ ...graph({ a: rpc('A') }), name: 'not valid' }),
      /not an identifier/
    )
    assert.throws(
      () => graphToDslWorkflow(graph({ a: rpc('A', { outputVar: 'a-b' }) })),
      /not an identifier/
    )
  })

  test('a virtual user named on a DSL step is refused, since the node does not keep it', () => {
    assert.throws(
      () =>
        graphToDslWorkflow({
          ...graph({ a: rpc('A') }),
          virtualUsers: ['bob'],
        }),
      /virtual user/
    )
  })
})

describe('graphToWorkflowCode', () => {
  test('a structured DSL graph comes back as DSL', () => {
    const result = graphToWorkflowCode(graph({ a: rpc('A') }))
    assert.equal(result.form, 'dsl')
    assert.match(result.code, /pikkuWorkflowFunc/)
  })

  test('a join falls back to the graph form and says why', () => {
    const result = graphToWorkflowCode(
      graph({
        s: rpc('S', { next: ['a', 'b'] }),
        a: rpc('A'),
        b: rpc('B'),
      })
    )
    assert.equal(result.form, 'graph')
    assert.match(result.reason ?? '', /next is not a single node id/)
    assert.match(result.code, /pikkuWorkflowGraph/)
  })

  test('a node the DSL cannot hold is an error, not a fallback', () => {
    assert.throws(
      () =>
        graphToWorkflowCode(graph({ a: { flow: 'inline', description: 'x' } })),
      /no DSL construct/
    )
  })
})

describe('graphToDslWorkflow — a graph that is not compiler output must not print as a different run', () => {
  const refuses = (g: SerializedWorkflowGraph, pattern: RegExp) =>
    assert.throws(
      () => graphToDslWorkflow(g),
      (e: unknown) => e instanceof GraphToDslError && pattern.test(e.message)
    )

  test('a label that jumps to the continuation does not fall through into a later case', () => {
    const out = gen(
      graph({
        sw: {
          flow: 'switch',
          expr: ['data', 'k'],
          cases: [
            { value: 1, entry: 'c' },
            { value: 2, entry: 'a' },
          ],
          next: 'c',
        },
        a: rpc('A', { next: 'c' }),
        c: rpc('C'),
      })
    )
    assert.match(
      out,
      /case 1:\n\s+break\n\s+case 2:\n\s+await workflow.do\('A'/
    )
  })

  test('a label that shares the default body but is followed by another case cannot be printed', () => {
    assert.throws(
      () =>
        graphToDslWorkflow(
          graph({
            sw: {
              flow: 'switch',
              expr: ['data', 'k'],
              cases: [
                { value: 1, entry: 'd' },
                { value: 2, entry: 'a' },
              ],
              defaultEntry: 'd',
              next: 'after',
            },
            a: rpc('A', { next: 'after' }),
            d: rpc('D', { next: 'after' }),
            after: rpc('After'),
          })
        ),
      GraphNotStructuredError
    )
  })

  test('one name in two namespaces is refused', () => {
    refuses(
      graph({
        loop: {
          flow: 'fanout',
          mode: 'sequential',
          itemVar: 'x',
          sourceExpr: ['data', 'xs'],
          childEntry: 'a',
          next: 'z',
        },
        a: rpc('A', { inputExpr: ['obj', ['v', ['step', 'x']]] }),
        z: rpc('Z'),
      }),
      /read as a step but bound as a item/
    )
    refuses(
      graph({
        a: rpc('A', { outputVar: 'x', next: 'b' }),
        b: {
          flow: 'set',
          variable: 'n',
          expression: 'x',
          expr: [
            'call',
            'map',
            ['data', 'xs'],
            ['lambda', ['x'], ['step', 'x']],
          ],
        },
      }),
      /read as a step but bound as a item/
    )
    refuses(
      graph(
        {
          a: rpc('A', { outputVar: 'y', next: 'b' }),
          b: rpc('B', { inputExpr: ['obj', ['v', ['state', 'y']]] }),
        },
        { context: { y: { type: 'number', default: 0 } } }
      ),
      /read as a state but bound as a step/
    )
    refuses(
      graph({
        a: rpc('A', { outputVar: 'r', next: 'b' }),
        b: { flow: 'set', variable: 'r', value: 1, expr: 1 },
      }),
      /used as a state and bound as a step/
    )
  })

  test('a workflow variable a step result is assigned to may be read as that step result', () => {
    const out = gen(
      graph(
        {
          a: rpc('A', { outputVar: 'y', next: 'b' }),
          b: rpc('B', { inputExpr: ['obj', ['v', ['step', 'y']]] }),
        },
        { context: { y: { type: 'boolean', default: false } } }
      )
    )
    assert.match(out, /y = await workflow.do\('A'/)
  })

  test('a key named like a keyword is never printed as shorthand', () => {
    const out = gen(
      graph({
        a: rpc('A', {
          inputExpr: ['obj', ['null', null], ['true', true], ['false', false]],
        }),
      })
    )
    assert.match(out, /\{ null: null, true: true, false: false \}/)
  })

  test('a variable named like a keyword or a generated name is refused', () => {
    refuses(graph({ a: rpc('A', { outputVar: 'class' }) }), /not an identifier/)
    for (const name of ['workflow', 'Promise', 'pikkuWorkflowFunc']) {
      refuses(graph({ a: rpc('A', { outputVar: name }) }), /would shadow it/)
    }
  })

  test('an assoc assignment counts its right-hand side as a use', () => {
    const out = gen(
      graph(
        {
          b: {
            flow: 'branch',
            branches: [{ conditionExpr: ['data', 'a'], entry: 'x' }],
            next: 'set',
          },
          x: rpc('X', { outputVar: 'r', next: 'set' }),
          set: {
            flow: 'set',
            variable: 'cfg',
            expr: ['assoc', ['state', 'cfg'], ['a'], ['step', 'r']],
          },
        },
        { context: { cfg: { type: 'object', default: {} } } }
      )
    )
    assert.match(out, /let r\nif \(data.a\) \{\n\s+r = await/)
    assert.match(out, /cfg.a = r/)
  })

  test('an assoc on another variable surfaces as a GraphToDslError', () => {
    refuses(
      graph({
        s: {
          flow: 'set',
          variable: 'cfg',
          expr: ['assoc', ['state', 'other'], ['a'], 1],
        },
      }),
      /does not rewrite/
    )
  })

  test('a wire root is only printable as virtualUsers in a scenario', () => {
    refuses(
      graph({ a: rpc('A', { inputExpr: ['wire', 'virtualUsers', 'x'] }) }),
      /no source form/
    )
    refuses(
      {
        ...graph({ a: rpc('A', { inputExpr: ['wire', 'getRun'] }) }),
        source: 'scenario',
      } as SerializedWorkflowGraph,
      /no source form/
    )
  })

  test('a step name that differs from its name expression is refused', () => {
    refuses(graph({ a: rpc('A', { stepNameExpr: 'B' }) }), /name expression/)
  })

  test('a parallel loop whose resultVar is not the step result is refused', () => {
    refuses(
      graph({
        par: {
          flow: 'fanout',
          mode: 'parallel',
          itemVar: 'u',
          sourceExpr: ['data', 'us'],
          childEntry: 'm',
          resultVar: 'other',
        },
        m: rpc('M', { outputVar: 'mail' }),
      }),
      /resultVar/
    )
  })

  test('a parallel loop body of several steps is refused', () => {
    refuses(
      graph({
        par: {
          flow: 'fanout',
          mode: 'parallel',
          itemVar: 'u',
          sourceExpr: ['data', 'us'],
          childEntry: 'm',
        },
        m: rpc('M', { next: 'n' }),
        n: rpc('N'),
      }),
      /only its first step/
    )
  })

  test('a sleep with no duration is refused', () => {
    refuses(
      graph({ s: { flow: 'sleep', stepName: 'Nap', stepNameExpr: 'Nap' } }),
      /no duration/
    )
  })

  test('a step after a return is refused', () => {
    assert.throws(
      () =>
        graphToDslWorkflow(
          graph({ a: rpc('A', { returns: true, next: 'b' }), b: rpc('B') })
        ),
      GraphNotStructuredError
    )
  })
})

describe('graphToDslWorkflow — harness workflows', () => {
  const harnessGraph = (node: Record<string, unknown>, extra = {}) =>
    graph(
      {
        run: {
          flow: 'wireCall',
          method: 'runHarness',
          stepName: 'Run the harness',
          returns: true,
          ...node,
        },
      },
      extra
    )

  test('a runHarness graph prints as the pikkuHarnessWorkflowFunc it came from', () => {
    assert.equal(
      graphToDslWorkflow(
        harnessGraph({ args: ['build', ['data']] }, { auth: false })
      ),
      [
        `import { pikkuHarnessWorkflowFunc } from '@pikku/harness'`,
        '',
        'export const wf = pikkuHarnessWorkflowFunc({',
        `  harness: 'build',`,
        '  auth: false,',
        '})',
        '',
      ].join('\n')
    )
  })

  test('a runHarness call that is not runHarness(name, data) is refused', () => {
    assert.throws(
      () => graphToDslWorkflow(harnessGraph({ args: ['build', ['obj']] })),
      GraphToDslError
    )
    assert.throws(
      () =>
        graphToDslWorkflow(
          harnessGraph({ args: ['build', ['data']], returns: false })
        ),
      GraphToDslError
    )
  })
})
