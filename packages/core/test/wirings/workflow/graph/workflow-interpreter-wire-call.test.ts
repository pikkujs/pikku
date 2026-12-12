import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { runCompiledWorkflow } from '../../../../src/wirings/workflow/graph/workflow-interpreter.js'
import { declareWireExtension } from '../../../../src/wirings/workflow/workflow-wire-extension.js'
import { resolveVersionFallback } from '../../../../src/wirings/workflow/workflow-version-fallback.js'
import {
  evaluateExpression,
  validateExpression,
} from '../../../../src/wirings/workflow/graph/workflow-expression.js'

type Call = unknown[]

/** A wire with an extension method, and a record of what it was called with. */
const extendedWire = (extra: Record<string, unknown> = {}) => {
  const calls: Call[] = []
  const wire: any = {
    runId: 'run-1',
    extend: async (...args: unknown[]) => {
      calls.push(args)
      return { echoed: args.length }
    },
    ...extra,
  }
  declareWireExtension(wire, {
    methods: ['extend', 'second'],
    readable: ['virtualUsers'],
  })
  return { wire, calls }
}

const one = (node: Record<string, unknown>) => ({
  name: 'wf',
  wireMethods: ['extend', 'second', 'missing', 'constructor'],
  nodes: { n: { nodeId: 'n', flow: 'wireCall', method: 'extend', ...node } },
  entryNodeIds: ['n'],
})

describe('a wireCall node', () => {
  test('calls the wire method with its arguments evaluated, then its options', async () => {
    const { wire, calls } = extendedWire()
    await runCompiledWorkflow(
      one({
        args: ['literal', ['data', 'n'], ['obj', ['k', ['data', 'n']]]],
        options: ['obj', ['retries', 0]],
      }),
      { n: 5 },
      wire
    )
    assert.deepEqual(calls, [['literal', 5, { k: 5 }, { retries: 0 }]])
  })

  test("adds no options of its own: retries are the wire method's to decide", async () => {
    const { wire, calls } = extendedWire()
    await runCompiledWorkflow(one({ args: ['a'] }), {}, wire)
    assert.deepEqual(calls, [['a']])
  })

  test('a falsy argument or option is passed, not read as absent', async () => {
    const { wire, calls } = extendedWire()
    await runCompiledWorkflow(
      one({
        args: [0, false, '', null, ['undef']],
        options: ['obj', ['times', 0], ['calledWith', null]],
      }),
      {},
      wire
    )
    assert.deepEqual(calls, [
      [0, false, '', null, undefined, { times: 0, calledWith: null }],
    ])
  })

  test('binds its result to outputVar, for the nodes after it', async () => {
    const { wire } = extendedWire()
    const nodes = {
      a: {
        nodeId: 'a',
        flow: 'wireCall',
        method: 'extend',
        args: [1, 2],
        outputVar: 'r',
        next: 'b',
      },
      b: { nodeId: 'b', flow: 'return', outputExpr: ['step', 'r', 'echoed'] },
    }
    assert.equal(
      await runCompiledWorkflow(
        { name: 'wf', wireMethods: ['extend'], nodes, entryNodeIds: ['a'] },
        {},
        wire
      ),
      2
    )
  })

  test('a lambda argument becomes a function the method can call back', async () => {
    const seen: unknown[] = []
    const { wire } = extendedWire({
      extend: async (predicate: (v: unknown) => boolean) => {
        seen.push(predicate({ ok: true }), predicate({ ok: false }))
      },
    })
    await runCompiledWorkflow(
      one({ args: [['lambda', ['o'], ['item', 'o', 'ok']]] }),
      {},
      wire
    )
    assert.deepEqual(seen, [true, false])
  })

  test('a wire the run does not extend fails naming the method and the workflow', async () => {
    const { wire, calls } = extendedWire()
    await assert.rejects(
      runCompiledWorkflow(
        one({ method: 'missing', stepName: 'asks', args: [] }),
        {},
        wire
      ),
      /Workflow 'wf' calls the wire method 'missing' at step 'asks', which this run's wire does not have/
    )
    assert.deepEqual(calls, [])
  })

  test('a method name that reaches the prototype is refused before anything runs', async () => {
    const { wire } = extendedWire()
    await assert.rejects(
      runCompiledWorkflow(one({ method: 'constructor', args: [] }), {}, wire),
      /wire method 'constructor'/
    )
  })

  test('an argument outside the expression format is refused', async () => {
    const { wire, calls } = extendedWire()
    await assert.rejects(
      runCompiledWorkflow(one({ args: [['eval', 'x']] }), {}, wire),
      /unknown expression operator 'eval'/
    )
    assert.deepEqual(calls, [])
  })

  test('reads what the wire exposes through the wire root, optionally', async () => {
    const { wire } = extendedWire({ virtualUsers: { shopper: { name: 's' } } })
    const nodes = {
      guard: {
        nodeId: 'guard',
        flow: 'branch',
        branches: [
          {
            conditionExpr: ['!', ['get?', ['wire', 'virtualUsers'], 'admin']],
            entry: 'missing',
          },
        ],
        next: 'done',
      },
      missing: { nodeId: 'missing', flow: 'fail', messageExpr: 'needs admin' },
      done: {
        nodeId: 'done',
        flow: 'return',
        outputExpr: ['wire', 'virtualUsers', 'shopper', 'name'],
      },
    }
    const workflow = { name: 'wf', nodes, entryNodeIds: ['guard'] }
    await assert.rejects(runCompiledWorkflow(workflow, {}, wire), /needs admin/)
    wire.virtualUsers.admin = {}
    assert.equal(await runCompiledWorkflow(workflow, {}, wire), 's')
    delete wire.virtualUsers
    await assert.rejects(runCompiledWorkflow(workflow, {}, wire), /needs admin/)
  })
})

describe('a wireCall is held to what was declared', () => {
  test('a graph that does not list the method among its wire methods is refused', async () => {
    const { wire, calls } = extendedWire()
    const graph = one({ args: [] })
    delete (graph as any).wireMethods
    await assert.rejects(
      runCompiledWorkflow(graph, {}, wire),
      /does not declare among its wire methods/
    )
    assert.deepEqual(calls, [])
  })

  test('a method the run extension did not declare is refused, even one the wire has', async () => {
    const { wire } = extendedWire({ getRun: async () => 'run' })
    await assert.rejects(
      runCompiledWorkflow(
        { ...one({ method: 'getRun', args: [] }), wireMethods: ['getRun'] },
        {},
        wire
      ),
      /which this run's wire does not have/
    )
  })

  test('a wire with no extension declared provides no methods at all', async () => {
    const wire: any = { runId: 'r', extend: async () => 1 }
    await assert.rejects(
      runCompiledWorkflow(one({ args: [] }), {}, wire),
      /which this run's wire does not have/
    )
  })

  test("only the wire's own functions are called, never an inherited or prototype one", async () => {
    const { wire } = extendedWire()
    declareWireExtension(wire, { methods: ['__defineGetter__', 'toString'] })
    for (const method of ['__defineGetter__', 'toString']) {
      await assert.rejects(
        runCompiledWorkflow(
          { ...one({ method, args: [] }), wireMethods: [method] },
          {},
          wire
        ),
        /which this run's wire does not have/
      )
    }
  })

  test('the wire root reads only properties the extension declared readable, and never a function', async () => {
    const { wire } = extendedWire({
      virtualUsers: { a: 1, run: () => 1 },
      secret: { token: 'x' },
      getRun: () => 1,
    })
    const read = (tree: unknown) =>
      runCompiledWorkflow(
        {
          name: 'wf',
          nodes: { r: { nodeId: 'r', flow: 'return', outputExpr: tree } },
          entryNodeIds: ['r'],
        },
        {},
        wire
      )
    assert.equal(await read(['wire', 'virtualUsers', 'a']), 1)
    await assert.rejects(
      read(['wire', 'secret', 'token']),
      /'secret' is not readable/
    )
    await assert.rejects(read(['wire', 'getRun']), /'getRun' is not readable/)
    await assert.rejects(
      read(['wire', 'virtualUsers', 'run']),
      /is not a value/
    )
  })

  test('a lambda callback gets its own evaluation budget on every call', async () => {
    let result = false
    const { wire } = extendedWire({
      extend: async (predicate: (o: unknown) => boolean) => {
        // Far more calls than one evaluation's budget would allow in total.
        for (let i = 0; i < 100_000; i++) {
          result = predicate({ done: i === 99_999 })
        }
      },
    })
    const heavy = [
      '&&',
      ['&&', ['&&', ['item', 'o', 'done'], true], true],
      ['&&', ['&&', true, true], ['arr', 1, 2, 3, 4, 5, 6, 7, 8, 9]],
    ]
    await runCompiledWorkflow(
      one({ args: [['lambda', ['o'], heavy]] }),
      {},
      wire
    )
    assert.ok(result)
  })

  test("a return flag makes the call's result the workflow output", async () => {
    const { wire } = extendedWire()
    const nodes = {
      a: {
        nodeId: 'a',
        flow: 'wireCall',
        method: 'extend',
        args: [1, 2, 3],
        returns: true,
      },
    }
    assert.deepEqual(
      await runCompiledWorkflow(
        { name: 'wf', wireMethods: ['extend'], nodes, entryNodeIds: ['a'] },
        {},
        wire
      ),
      { echoed: 3 }
    )
  })
})

describe('a catch binding', () => {
  test('carries the error status next to its name, message and code', async () => {
    const { wire } = extendedWire()
    wire.do = async () => {
      throw Object.assign(new Error('nope'), {
        name: 'HttpError',
        code: 'E_NOPE',
        status: 404,
      })
    }
    const nodes = {
      t: {
        nodeId: 't',
        flow: 'try',
        tryEntry: 'call',
        catchEntry: 'out',
        errorVar: 'e',
      },
      call: { nodeId: 'call', rpcName: 'getJob', stepName: 'call' },
      out: {
        nodeId: 'out',
        flow: 'return',
        outputExpr: [
          'obj',
          ['status', ['item', 'e', 'status']],
          ['code', ['item', 'e', 'code']],
          ['name', ['item', 'e', 'name']],
        ],
      },
    }
    assert.deepEqual(
      await runCompiledWorkflow(
        { name: 'c', nodes, entryNodeIds: ['t'] },
        {},
        wire
      ),
      { status: 404, code: 'E_NOPE', name: 'HttpError' }
    )
  })
})

describe('Boolean and JSON.stringify', () => {
  const scope = {
    data: { x: 0, o: { a: [1, 'b'] } },
    state: {},
    step: {},
    item: {},
  }
  test('evaluate as the JavaScript they stand for', () => {
    for (const [tree, want] of [
      [['fn', 'Boolean', ['data', 'x']], false],
      [['fn', 'Boolean', ['data', 'o']], true],
      [['fn', 'JSON.stringify', ['data', 'o']], '{"a":[1,"b"]}'],
    ] as const) {
      validateExpression(tree)
      assert.equal(evaluateExpression(tree, scope), want)
    }
  })

  test('JSON.stringify takes no replacer', () => {
    assert.equal(
      evaluateExpression(
        ['fn', 'JSON.stringify', ['data', 'o'], ['arr'], 2],
        scope
      ),
      '{"a":[1,"b"]}'
    )
  })
})

describe('a run whose definition changed', () => {
  const failed = async (graph: unknown, current: Record<string, unknown>) => {
    const statuses: unknown[][] = []
    const service: any = {
      getWorkflowVersion: async () => ({ source: 'dsl', graph }),
      updateRunStatus: async (...args: unknown[]) => statuses.push(args),
    }
    const run: any = { id: 'r1', workflow: 'wf', graphHash: 'old' }
    const resumed = await resolveVersionFallback(service, run, {
      source: 'dsl',
      ...current,
    } as any)
    return { resumed, statuses }
  }

  test('fails when its graph calls wire methods, which a resumed pass cannot provide', async () => {
    const withCall = { nodes: { n: { flow: 'wireCall' } } }
    for (const [graph, current] of [
      [{ nodes: {} }, withCall],
      [withCall, { nodes: {} }],
    ] as const) {
      const { resumed, statuses } = await failed(graph, current)
      assert.equal(resumed, undefined)
      assert.equal((statuses[0]![3] as any).code, 'VERSION_CONFLICT')
      assert.match((statuses[0]![3] as any).message, /calls wire methods/)
    }
  })

  test('fails for a scenario source, and for node kinds this interpreter does not run', async () => {
    const olderMeta = { nodes: { n: { flow: 'expectError' } } }
    for (const [graph, current] of [
      [{ nodes: {} }, { source: 'scenario' }],
      [olderMeta, {}],
    ] as const) {
      const { resumed, statuses } = await failed(graph, current as any)
      assert.equal(resumed, undefined)
      assert.equal((statuses[0]![3] as any).code, 'VERSION_CONFLICT')
    }
  })

  test('resumes a graph with no wire calls as before', async () => {
    const { resumed } = await failed(
      { nodes: { n: { rpcName: 'x' } } },
      { nodes: {} }
    )
    assert.ok(resumed)
  })
})
