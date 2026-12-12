import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { runCompiledWorkflow } from '../../../../src/wirings/workflow/graph/workflow-interpreter.js'
import { resolveVersionFallback } from '../../../../src/wirings/workflow/workflow-version-fallback.js'
import {
  evaluateExpression,
  validateExpression,
} from '../../../../src/wirings/workflow/graph/workflow-expression.js'

type Call = unknown[]

/** A scenario wire that records every call and answers `do` with a fixed result. */
const scenarioWire = (answers: Record<string, unknown> = {}) => {
  const calls: Call[] = []
  const context: Record<string, unknown> = {}
  const record =
    (kind: string, result?: (...args: any[]) => unknown) =>
    async (...args: any[]) => {
      calls.push([kind, ...args])
      return result?.(...args)
    }
  const wire: any = {
    runId: 'run-1',
    context,
    do: record('do', (_n, rpc) => answers[rpc]),
    given: record('given', (_n, fn) => answers[fn]),
    when: record('when', (_n, fn) => answers[fn]),
    then: record('then', (_n, fn) => answers[fn]),
    expectEventually: async (
      name: string,
      rpc: string,
      input: unknown,
      predicate: (o: unknown) => boolean,
      options: unknown
    ) => {
      const out = answers[rpc]
      calls.push([
        'expectEventually',
        name,
        rpc,
        input,
        predicate(out),
        options,
      ])
      return out
    },
    expectError: record('expectError', () => 'refused'),
    expectService: record('expectService'),
    expectScore: record('expectScore', () => ({ score: 0.9 })),
    runScheduledTask: record('runScheduledTask'),
  }
  return { wire, calls, context }
}

const shopper = { name: 'shopper' }
const admin = { name: 'admin' }
const virtualUsers = { shopper, admin }

describe('a compiled scenario', () => {
  const nodes = {
    guard: {
      nodeId: 'guard',
      flow: 'branch',
      branches: [
        {
          conditionExpr: ['!', ['get?', ['vu'], 'shopper']],
          entry: 'missing',
        },
      ],
      next: 'places',
    },
    missing: {
      nodeId: 'missing',
      flow: 'fail',
      messageExpr: 'needs shopper',
    },
    places: {
      nodeId: 'places',
      rpcName: 'placeOrder',
      stepName: 'places',
      virtualUser: 'shopper',
      options: { retries: 1 },
      inputExpr: ['obj', ['sku', ['data', 'sku']]],
      outputVar: 'order',
      next: 'sees',
    },
    sees: {
      nodeId: 'sees',
      rpcName: 'seesIt',
      stepName: 'sees',
      scenarioStepPhase: 'then',
      virtualUser: 'shopper',
      options: { description: 'sees it' },
      inputExpr: ['obj', ['id', ['step', 'order', 'id']]],
      next: 'settles',
    },
    settles: {
      nodeId: 'settles',
      rpcName: 'getOrder',
      stepName: 'settles',
      virtualUser: 'admin',
      expectEventually: true,
      predicateExpr: [
        'lambda',
        ['o'],
        ['===', ['item', 'o', 'status'], 'paid'],
      ],
      withinExpr: '5s',
      intervalExpr: 50,
      inputExpr: ['obj'],
      outputVar: 'settled',
      next: 'refuses',
    },
    refuses: {
      nodeId: 'refuses',
      flow: 'expectError',
      stepName: 'refuses',
      targetRpc: 'placeOrder',
      virtualUser: 'shopper',
      matchesExpr: 'sku',
      inputExpr: ['obj'],
      outputVar: 'message',
      next: 'emails',
    },
    emails: {
      nodeId: 'emails',
      flow: 'expectService',
      stepName: 'emails',
      serviceMethod: 'email.send',
      virtualUser: 'admin',
      calledWithExpr: ['obj', ['to', 'a@b.c']],
      timesExpr: 1,
      next: 'grades',
    },
    grades: {
      nodeId: 'grades',
      flow: 'expectScore',
      stepName: 'grades',
      scorer: 'brevity',
      runIdExpr: ['step', 'order', 'runId'],
      atLeastExpr: 0.8,
      virtualUser: 'admin',
      outputVar: 'grade',
      next: 'sweeps',
    },
    sweeps: {
      nodeId: 'sweeps',
      flow: 'runScheduledTask',
      taskExpr: 'sweep',
      next: 'remembers',
    },
    remembers: {
      nodeId: 'remembers',
      flow: 'scenarioContext',
      path: ['orderId'],
      expr: ['step', 'order', 'id'],
      next: 'done',
    },
    done: {
      nodeId: 'done',
      flow: 'return',
      outputExpr: [
        'obj',
        ['status', ['step', 'settled', 'status']],
        ['message', ['step', 'message']],
        ['score', ['step', 'grade', 'score']],
      ],
    },
  }
  const workflow = { name: 'scn', nodes, entryNodeIds: ['guard'] }
  const answers = {
    placeOrder: { id: 'o1', runId: 'r1' },
    getOrder: { status: 'paid' },
  }

  test('calls the scenario wire as each call says, as the virtual user it names', async () => {
    const { wire, calls, context } = scenarioWire(answers)
    const result = await runCompiledWorkflow(
      workflow,
      { sku: 's1' },
      wire,
      null,
      virtualUsers
    )
    assert.deepEqual(result, {
      status: 'paid',
      message: 'refused',
      score: 0.9,
    })
    assert.deepEqual(calls, [
      [
        'do',
        'places',
        'placeOrder',
        { sku: 's1' },
        { virtualUser: shopper, retries: 1 },
      ],
      [
        'then',
        'sees',
        'seesIt',
        { id: 'o1' },
        { virtualUser: shopper, description: 'sees it' },
      ],
      [
        'expectEventually',
        'settles',
        'getOrder',
        {},
        true,
        { virtualUser: admin, within: '5s', interval: 50 },
      ],
      [
        'expectError',
        'refuses',
        'placeOrder',
        {},
        { virtualUser: shopper, matches: 'sku' },
      ],
      [
        'expectService',
        'emails',
        'email.send',
        { virtualUser: admin, calledWith: { to: 'a@b.c' }, times: 1 },
      ],
      [
        'expectScore',
        'grades',
        'r1',
        'brevity',
        { virtualUser: admin, atLeast: 0.8 },
      ],
      ['runScheduledTask', 'sweep'],
    ])
    assert.deepEqual(context, { orderId: 'o1' })
  })

  test('a guard on a missing virtual user fails before any step runs', async () => {
    const { wire, calls } = scenarioWire(answers)
    await assert.rejects(
      runCompiledWorkflow(workflow, { sku: 's1' }, wire, null, { admin }),
      /needs shopper/
    )
    assert.deepEqual(calls, [])
  })

  test('a guard reads virtual users that were never handed over as missing', async () => {
    const { wire } = scenarioWire(answers)
    await assert.rejects(
      runCompiledWorkflow(workflow, { sku: 's1' }, wire),
      /needs shopper/
    )
  })
})

describe('a catch binding', () => {
  test('carries the error status next to its name, message and code', async () => {
    const { wire } = scenarioWire()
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

describe('a compiled scenario refuses to run as nobody', () => {
  const one = (node: Record<string, unknown>) => ({
    name: 'scn',
    nodes: { n: { nodeId: 'n', ...node } },
    entryNodeIds: ['n'],
  })

  test('a virtual user the run was not given fails the step before the call', async () => {
    for (const given of [undefined, { admin }]) {
      const { wire, calls } = scenarioWire()
      await assert.rejects(
        runCompiledWorkflow(
          one({
            rpcName: 'getOrder',
            stepName: 'reads',
            virtualUser: 'shopper',
          }),
          {},
          wire,
          null,
          given
        ),
        /runs 'reads' as virtual user 'shopper', which this run was not given/
      )
      assert.deepEqual(calls, [])
    }
  })

  test('a call with a description and no virtual user keeps the description', async () => {
    const { wire, calls } = scenarioWire()
    await runCompiledWorkflow(
      one({
        rpcName: 'getOrder',
        stepName: 'reads',
        options: { description: 'reads the order', retries: 2 },
      }),
      {},
      wire
    )
    assert.deepEqual(calls, [
      [
        'do',
        'reads',
        'getOrder',
        undefined,
        { retries: 2, description: 'reads the order' },
      ],
    ])
  })

  test('a falsy option is passed on, not read as absent', async () => {
    const { wire, calls } = scenarioWire()
    await runCompiledWorkflow(
      one({
        flow: 'expectService',
        stepName: 'never emails',
        serviceMethod: 'email.send',
        virtualUser: 'admin',
        calledWithExpr: null,
        timesExpr: 0,
      }),
      {},
      wire,
      null,
      virtualUsers
    )
    assert.deepEqual(calls, [
      [
        'expectService',
        'never emails',
        'email.send',
        { virtualUser: admin, calledWith: null, times: 0 },
      ],
    ])
  })

  test('a context write through a missing value throws, as the body did', async () => {
    const { wire } = scenarioWire()
    await assert.rejects(
      runCompiledWorkflow(
        one({ flow: 'scenarioContext', path: ['order', 'id'], expr: 'o1' }),
        {},
        wire
      ),
      /Cannot set properties of undefined \(setting 'id'\)/
    )
    const ok = scenarioWire()
    ok.context.order = {}
    await runCompiledWorkflow(
      one({ flow: 'scenarioContext', path: ['order', 'id'], expr: 'o1' }),
      {},
      ok.wire
    )
    assert.deepEqual(ok.context, { order: { id: 'o1' } })
  })
})

describe('a scenario whose definition changed mid-run', () => {
  test('fails the run instead of resuming it without a scenario wire', async () => {
    const statuses: unknown[][] = []
    const service: any = {
      getWorkflowVersion: async () => ({
        source: 'scenario',
        graph: { nodes: {} },
      }),
      updateRunStatus: async (...args: unknown[]) => statuses.push(args),
    }
    const run: any = { id: 'r1', workflow: 'scn', graphHash: 'old' }
    assert.equal(
      await resolveVersionFallback(service, run, { source: 'scenario' }),
      undefined
    )
    assert.equal(statuses.length, 1)
    assert.equal(statuses[0]![1], 'failed')
    assert.equal((statuses[0]![3] as any).code, 'VERSION_CONFLICT')
    assert.match(
      (statuses[0]![3] as any).message,
      /Scenario 'scn' definition changed/
    )
  })
})
