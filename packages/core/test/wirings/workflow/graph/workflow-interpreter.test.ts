import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { runCompiledWorkflow } from '../../../../src/wirings/workflow/graph/workflow-interpreter.js'
import { addWorkflowApprovalSchema } from '../../../../src/wirings/workflow/workflow-approval-schemas.js'
import { resetPikkuState } from '../../../../src/pikku-state.js'
import {
  WorkflowAsyncException,
  WorkflowSuspendedException,
} from '../../../../src/wirings/workflow/workflow-errors.js'

const FIXTURE = join(
  import.meta.dirname,
  '../../../../../../inspector-parity/fixtures/workflow_expr'
)

const golden = JSON.parse(readFileSync(join(FIXTURE, 'golden.json'), 'utf8'))
const graphs: Record<string, any> = golden.workflows.graphMeta

;(globalThis as any).pikkuWorkflowFunc = (func: unknown) => func
const bodies: Record<string, Function> = await import(join(FIXTURE, 'wf.ts'))

type Call = unknown[]

const fakeOutputs = (rpcName: string, input: any): unknown => {
  switch (rpcName) {
    case 'orderGet':
      return {
        id: input.orderId,
        total: 200,
        items: [
          {
            productId: 'p1',
            price: 10,
            quantity: 2,
            restock: true,
            units: [{ fee: 1 }],
          },
          { productId: 'p2', price: 5, quantity: 1, restock: false, units: [] },
          {
            productId: 'p3',
            price: 7,
            quantity: 3,
            restock: true,
            units: [{ fee: 2 }, { fee: 3 }],
          },
        ],
      }
    case 'count':
      return 10
    case 'maybeNothing':
      return input.kind === 'none'
        ? undefined
        : input.kind === 'null'
          ? null
          : { x: input.kind }
    case 'emailSend':
      return { id: `mail-${input.to}` }
    default:
      return { ok: true, rpcName }
  }
}

const recordingWire = () => {
  const calls: Call[] = []
  const wire: any = {
    runId: 'run-1',
    name: 'expr-workflow',
    do: async (
      name: string,
      rpcName: string,
      input: unknown,
      options?: unknown
    ) => {
      calls.push(['do', name, rpcName, input, options ?? null])
      if (rpcName === 'fail') throw new Error(`boom ${name}`)
      return structuredClone(fakeOutputs(rpcName, input))
    },
    sleep: async (name: string, duration: unknown) => {
      calls.push(['sleep', name, duration])
    },
    suspend: async (reason: string) => {
      calls.push(['suspend', reason])
    },
    milestone: async (name: string) => {
      calls.push(['milestone', name])
    },
    approval: async (reason: string, options: any) => {
      calls.push([
        'approval',
        reason,
        options.approvers ?? null,
        options.expiry ?? null,
      ])
      return { approved: true }
    },
  }
  return { calls, wire }
}

const runBoth = async (name: string, data: unknown) => {
  const settle = async (fn: () => Promise<unknown>) => {
    try {
      return { result: await fn() }
    } catch (e: any) {
      return { error: `${e.name}: ${e.message}` }
    }
  }
  const body = recordingWire()
  const fromBody = await settle(() =>
    (bodies[name] as any)({}, structuredClone(data), { workflow: body.wire })
  )
  const graph = recordingWire()
  const fromGraph = await settle(() =>
    runCompiledWorkflow(graphs[name], structuredClone(data), graph.wire)
  )
  return {
    body: { calls: body.calls, ...fromBody },
    graph: { calls: graph.calls, ...fromGraph },
  }
}

const baseInput = {
  orderId: 'o1',
  itemsToCancel: ['p1', 'p2', 'p3'],
  reason: 'changed mind',
  notify: true,
  late: false,
  coolOff: '1m',
  recipients: ['a@x', 'b@x'],
}

describe('a DSL workflow run from its compiled graph makes the same wire calls as its body', () => {
  test('cancellation evaluates the constructor arguments and preserves stored reasons', async () => {
    for (const [node, runId, message] of [
      [{ cancelArgs: [['data', 'id']] }, 'requested', 'Workflow cancelled'],
      [
        {
          cancelArgs: [
            ['wire', 'runId'],
            ['data', 'why'],
          ],
        },
        'run-1',
        'declined',
      ],
      [{ reason: 'stored reason' }, 'run-1', 'stored reason'],
    ] as const) {
      await assert.rejects(
        runCompiledWorkflow(
          {
            name: 'cancel',
            entryNodeIds: ['end'],
            nodes: { end: { nodeId: 'end', flow: 'cancel', ...node } },
          },
          { id: 'requested', why: 'declined' },
          recordingWire().wire
        ),
        { name: 'WorkflowCancelledException', runId, message }
      )
    }
  })

  test('a step can opt out of compensation with or without retry options', async () => {
    for (const options of [undefined, {}, { retries: 2, retryDelay: '1s' }]) {
      const { calls, wire } = recordingWire()
      await runCompiledWorkflow(
        {
          name: 'notify',
          entryNodeIds: ['send'],
          nodes: {
            send: {
              nodeId: 'send',
              stepName: 'Notify',
              rpcName: 'notifyUser',
              compensate: false,
              options,
            },
          },
        },
        {},
        wire
      )
      assert.deepEqual(calls, [
        [
          'do',
          'Notify',
          'notifyUser',
          undefined,
          { ...options, compensate: false },
        ],
      ])
    }
  })

  const inputs: Array<[string, unknown]> = [
    ['every item cancelled', baseInput],
    ['one item cancelled', { ...baseInput, itemsToCancel: ['p2'] }],
    ['nothing cancelled', { ...baseInput, itemsToCancel: [], notify: false }],
    ['the late path throws', { ...baseInput, late: true }],
    ['no recipients', { ...baseInput, recipients: [] }],
  ]
  for (const [label, data] of inputs) {
    test(`partialCancellation: ${label}`, async () => {
      const { body, graph } = await runBoth('partialCancellation', data)
      assert.deepEqual(graph, body)
    })
  }

  test('the refund is the accumulated amount, not an input field', async () => {
    const { graph } = await runBoth('partialCancellation', baseInput)
    const refund = graph.calls.find((c) => c[2] === 'paymentRefund')!
    assert.equal((refund[3] as any).amount, 20 - 1 + 5 + 21 - 5)
  })
})

describe('a statement after an if that ends in another construct still runs', () => {
  const names = async (workflow: string, data: unknown) => {
    const { body, graph } = await runBoth(workflow, data)
    assert.deepEqual(graph, body)
    return graph.calls.map((c) => c[1])
  }

  test('an if ending in an if continues after both', async () => {
    assert.deepEqual(
      await names('nestedIfContinues', {
        agents: true,
        scaffold: true,
        scorers: true,
      }),
      ['Collect agents', 'Scaffold agent', 'Collect scorers', 'Finish nested']
    )
    assert.deepEqual(
      await names('nestedIfContinues', {
        agents: true,
        scaffold: false,
        scorers: true,
      }),
      ['Collect agents', 'Collect scorers', 'Finish nested']
    )
    assert.deepEqual(
      await names('nestedIfContinues', { agents: false, scorers: false }),
      ['Finish nested']
    )
  })

  test('an if/else inside an else continues after both arms', async () => {
    assert.deepEqual(
      await names('ifInElseContinues', { agents: false, scaffold: true }),
      ['Other path', 'Else scaffold', 'Finish else']
    )
    assert.deepEqual(
      await names('ifInElseContinues', { agents: false, scaffold: false }),
      ['Other path', 'Else no scaffold', 'Finish else']
    )
    assert.deepEqual(await names('ifInElseContinues', { agents: true }), [
      'Agents path',
      'Finish else',
    ])
  })

  test('a switch ending an if continues after every case', async () => {
    for (const [kind, step] of [
      ['a', 'Kind A'],
      ['b', 'Kind B'],
      ['z', 'Kind other'],
    ]) {
      assert.deepEqual(
        await names('switchInIfContinues', { agents: true, kind }),
        ['Pick kind', step, 'Finish switch']
      )
    }
    assert.deepEqual(await names('switchInIfContinues', { agents: false }), [
      'Finish switch',
    ])
  })

  test('a try ending an if continues once after the try', async () => {
    assert.deepEqual(await names('tryInIfContinues', { agents: true }), [
      'Before try',
      'Risky call',
      'Finish try',
    ])
  })

  test('a step after a try runs once, not inside the try as well', async () => {
    assert.deepEqual(await names('tryThenStep', {}), [
      'Charge once',
      'After try',
      'Last step',
    ])
  })

  test('three levels of if continue after the innermost', async () => {
    assert.deepEqual(
      await names('deepNestedIf', { a: true, b: true, c: true }),
      ['Innermost', 'Finish deep']
    )
    assert.deepEqual(
      await names('deepNestedIf', { a: true, b: true, c: false }),
      ['Finish deep']
    )
  })
})

const siblingAndScopeCases = [
  'siblingConstThenLet',
  'siblingLetThenConst',
  'siblingLoops',
  'siblingLetLiteralThenConstStep',
  'loopNoInitReset',
  'loopLiteralReset',
  'loopLetStepCondReassign',
  'nestedShadowLet',
  'nestedShadowLambda',
  'tryCatchTwice',
  'tryCatchLetInside',
  'switchArmsNoBlock',
  'fanoutReadsOuterLet',
  'fanoutIntoLet',
  'groupIntoLet',
  'groupDestructLet',
  'letReturn',
  'letUsedBeforeAssignLoop',
  'filterThenLet',
  'filterSiblingLet',
  'catchShadowsLet',
  'siblingConstLetElseIf',
  'lateDefaultAfterLoop',
  'defaultedLoopCarry',
  'defaultedReturn',
  'defaultedFilterReassign',
]

describe('a let that holds a step result is a workflow variable', () => {
  const same = async (workflow: string, data: unknown) => {
    const { body, graph } = await runBoth(workflow, data)
    assert.deepEqual(graph, body)
    return graph
  }
  const last = (r: { calls: unknown[][] }) => r.calls.at(-1)![3]
  const both = [
    { go: false, on: true, ids: [] },
    { go: true, on: true, ids: ['a', 'b'] },
  ]

  test('a branch that skips the step leaves the default, one that takes it reads the result', async () => {
    assert.deepEqual(last(await same('stepAssignedInBranch', { go: false })), {
      to: false,
    })
    assert.equal(
      (last(await same('stepAssignedInBranch', { go: true })) as any).to.id,
      'o9'
    )
  })

  test('a later write replaces the step result, taken or not', async () => {
    assert.deepEqual(last(await same('stepResultReassigned', { go: false })), {
      to: 1,
    })
    assert.deepEqual(last(await same('stepResultReassigned', { go: true })), {
      to: 202,
    })
  })

  test('a step in a loop body is read after the loop as its last result, or the default', async () => {
    assert.deepEqual(
      last(await same('stepAssignedInLoop', { ids: ['a', 'b'] })),
      { to: { id: 'mail-b' } }
    )
    assert.deepEqual(last(await same('stepAssignedInLoop', { ids: [] })), {
      to: null,
    })
  })

  test('a value carries across loop iterations', async () => {
    const r = await same('noInitLoopCarry', { ids: ['a', 'b'] })
    assert.deepEqual(
      r.calls.map((c) => (c[3] as any).to),
      [undefined, 'a', { id: 'mail-a' }, 'b']
    )
    await same('noInitLoopCarry', { ids: [] })
  })

  for (const name of [
    'lateDefaultAfterBlockStep',
    'lateDefaultAfterBlockLiteral',
    'nestedDefaultBranch',
    'noInitLiteralThenBranchStep',
    'compoundOnStep',
    'incrementOnStep',
    'lambdaParamShadow',
    'nestedLiteralOverLaterDefault',
    ...siblingAndScopeCases,
  ]) {
    test(`${name} runs as its body does`, async () => {
      for (const data of both) await same(name, data)
    })
  }

  test('a block-local step result does not reach a later declaration of the name', async () => {
    const taken = await same('lateDefaultAfterBlockStep', { go: true })
    assert.deepEqual(last(taken), { to: 0 })
  })

  test('a graph compiled before outputState existed still writes its step results to step', async () => {
    const old = {
      name: 'old',
      entryNodeIds: ['a'],
      context: { x: { type: 'object', default: 0 } },
      nodes: {
        a: {
          nodeId: 'a',
          rpcName: 'emailSend',
          stepName: 'a',
          inputExpr: ['obj', ['to', 'a']],
          outputVar: 'x',
          next: 'b',
        },
        b: {
          nodeId: 'b',
          rpcName: 'emailSend',
          stepName: 'b',
          inputExpr: ['obj', ['to', ['step', 'x']]],
        },
      },
    }
    const { calls, wire } = recordingWire()
    await runCompiledWorkflow(old as any, {}, wire)
    assert.deepEqual(calls.at(-1)![3], { to: { id: 'mail-a' } })
  })

  test('a resumed run replays the memoised step and reads it the same way', async () => {
    const memo = new Map<string, unknown>()
    const wireWith = (pauseAt: string) => {
      const { calls, wire } = recordingWire()
      const inner = wire.do
      let paused = false
      wire.do = async (
        name: string,
        rpc: string,
        input: unknown,
        o?: unknown
      ) => {
        if (memo.has(name)) return structuredClone(memo.get(name))
        if (name === pauseAt && !paused) {
          paused = true
          throw new WorkflowAsyncException('run-1', name)
        }
        const out = await inner(name, rpc, input, o)
        memo.set(name, out)
        return out
      }
      return { calls, wire }
    }
    const first = wireWith('Use probe')
    await assert.rejects(
      runCompiledWorkflow(
        graphs.stepAssignedInBranch,
        { go: true },
        first.wire
      ),
      WorkflowAsyncException
    )
    const resumed = wireWith('')
    await runCompiledWorkflow(
      graphs.stepAssignedInBranch,
      { go: true },
      resumed.wire
    )
    const body = recordingWire()
    await (bodies.stepAssignedInBranch as any)(
      {},
      { go: true },
      { workflow: body.wire }
    )
    assert.deepEqual(resumed.calls.at(-1), body.calls.at(-1))
  })
})

describe('empty arms and break-only cases run what the body runs', () => {
  const names = async (workflow: string, data: unknown) => {
    const { body, graph } = await runBoth(workflow, data)
    assert.deepEqual(graph, body)
    return graph.calls.map((c) => c[1])
  }

  test('an empty if arm skips the else', async () => {
    assert.deepEqual(await names('emptyIfArm', { a: true }), ['After empty'])
    assert.deepEqual(await names('emptyIfArm', { a: false }), [
      'Else X',
      'After empty',
    ])
  })

  test('an empty else-if arm keeps its place before the else', async () => {
    assert.deepEqual(await names('emptyElseIfArm', { a: true }), [
      'Arm A',
      'After else-if',
    ])
    assert.deepEqual(await names('emptyElseIfArm', { a: false, b: true }), [
      'After else-if',
    ])
    assert.deepEqual(await names('emptyElseIfArm', { a: false, b: false }), [
      'Arm C',
      'After else-if',
    ])
  })

  test('a break-only case does nothing, stacked labels share a body', async () => {
    assert.deepEqual(await names('switchBreakOnly', { k: 'a' }), [
      'After switch',
    ])
    assert.deepEqual(await names('switchBreakOnly', { k: 'b' }), [
      'B or C',
      'After switch',
    ])
    assert.deepEqual(await names('switchBreakOnly', { k: 'c' }), [
      'B or C',
      'After switch',
    ])
    assert.deepEqual(await names('switchBreakOnly', { k: 'd' }), [
      'After switch',
    ])
    assert.deepEqual(await names('switchBreakOnly', { k: 'e' }), [
      'After switch',
    ])
    assert.deepEqual(await names('switchBreakOnly', { k: 'z' }), [
      'Other kind',
      'After switch',
    ])
  })
})

describe('control flow', () => {
  const run = (nodes: Record<string, any>, data: unknown) =>
    runCompiledWorkflow(
      { name: 'cf', nodes, entryNodeIds: [Object.keys(nodes)[0]!] },
      data,
      recordingWire().wire
    )
  const ret = (id: string, value: unknown) => ({
    nodeId: id,
    flow: 'return',
    outputExpr: value,
  })

  test('a branch takes the first true condition, else the else entry', async () => {
    const nodes = {
      b: {
        nodeId: 'b',
        flow: 'branch',
        branches: [
          { conditionExpr: ['>', ['data', 'n'], 10], entry: 'big' },
          { conditionExpr: ['>', ['data', 'n'], 5], entry: 'mid' },
        ],
        elseEntry: 'small',
        next: 'after',
      },
      big: ret('big', 'big'),
      mid: ret('mid', 'mid'),
      small: ret('small', 'small'),
      after: ret('after', 'after'),
    }
    assert.equal(await run(nodes, { n: 20 }), 'big')
    assert.equal(await run(nodes, { n: 7 }), 'mid')
    assert.equal(await run(nodes, { n: 1 }), 'small')
    const noElse = { ...nodes, b: { ...nodes.b, elseEntry: undefined } }
    assert.equal(await run(noElse, { n: 1 }), 'after')
  })

  test('a switch matches a case by strict equality, else the default', async () => {
    const nodes = {
      s: {
        nodeId: 's',
        flow: 'switch',
        expr: ['data', 'kind'],
        cases: [
          { value: 'a', entry: 'isA' },
          { value: 1, entry: 'isOne' },
        ],
        defaultEntry: 'other',
        next: 'after',
      },
      isA: ret('isA', 'a'),
      isOne: ret('isOne', 'one'),
      other: ret('other', 'other'),
      after: ret('after', 'after'),
    }
    assert.equal(await run(nodes, { kind: 'a' }), 'a')
    assert.equal(await run(nodes, { kind: 1 }), 'one')
    assert.equal(await run(nodes, { kind: '1' }), 'other')
    const noDefault = { ...nodes, s: { ...nodes.s, defaultEntry: undefined } }
    assert.equal(await run(noDefault, { kind: 'z' }), 'after')
  })

  test('a fail node throws the named error with its message', async () => {
    const nodes = {
      f: {
        nodeId: 'f',
        flow: 'fail',
        errorName: 'TimeoutError',
        messageExpr: ['tpl', 'after ', ['data', 'n'], 's'],
      },
    }
    await assert.rejects(run(nodes, { n: 3 }), {
      name: 'TimeoutError',
      message: 'after 3s',
    })
  })
})

describe('approval gates', () => {
  const decision = {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate: (v: unknown) => ({ value: v }),
    },
  } as const
  const gate = (extra: Record<string, unknown> = {}) => ({
    g: {
      nodeId: 'g',
      flow: 'approval',
      stepNameExpr: ['tpl', 'Sign off ', ['data', 'id'], ''],
      schemaKey: 'src/gate#Decision',
      approversExpr: 'not-initiator',
      expiryExpr: ['data', 'expiry'],
      outputVar: 'answer',
      next: 'r',
      ...extra,
    },
    r: { nodeId: 'r', flow: 'return', outputExpr: ['step', 'answer'] },
  })

  test('the gate gets the registered schema and its evaluated options', async () => {
    resetPikkuState()
    addWorkflowApprovalSchema('src/gate#Decision', decision as any)
    const seen: unknown[] = []
    const { wire } = recordingWire()
    wire.approval = async (reason: string, options: any) => {
      seen.push([reason, options])
      return { status: 'decided', data: { ok: true } }
    }
    const result = await runCompiledWorkflow(
      { name: 'gate', nodes: gate(), entryNodeIds: ['g'] },
      { id: 'q1', expiry: '3d' },
      wire
    )
    assert.deepEqual(result, { status: 'decided', data: { ok: true } })
    assert.deepEqual(seen, [
      [
        'Sign off q1',
        { schema: decision, approvers: 'not-initiator', expiry: '3d' },
      ],
    ])
  })

  test('a gate whose schema was never registered is refused', async () => {
    resetPikkuState()
    await assert.rejects(
      runCompiledWorkflow(
        { name: 'gate', nodes: gate(), entryNodeIds: ['g'] },
        { id: 'q1' },
        recordingWire().wire
      ),
      /approval schema 'src\/gate#Decision' is not registered/
    )
  })
})

describe('waitFor', () => {
  const nodes = {
    w: {
      nodeId: 'w',
      flow: 'waitFor',
      stepNameExpr: ['tpl', 'Wait for ', ['data', 'id'], ''],
      checkRpc: 'checkHost',
      inputExpr: ['obj', ['id', ['data', 'id']]],
      untilExpr: [
        'lambda',
        ['r'],
        ['===', ['item', 'r', 'state'], ['data', 'want']],
      ],
      everyExpr: ['data', 'every'],
      timeoutExpr: '1m',
      outputVar: 'w',
      next: 'r',
    },
    r: { nodeId: 'r', flow: 'return', outputExpr: ['step', 'w', 'attempts'] },
  }

  test('passes the evaluated options and a working until to the wire', async () => {
    const { wire } = recordingWire()
    const seen: any[] = []
    wire.waitFor = async (name: string, options: any) => {
      seen.push({ name, ...options, until: undefined })
      const attempts = [{ state: 'pending' }, { state: 'ready' }]
      const hit = attempts.findIndex((a) => options.until(a))
      return { timedOut: hit === -1, result: attempts[hit], attempts: hit + 1 }
    }
    const result = await runCompiledWorkflow(
      { name: 'wait', nodes, entryNodeIds: ['w'] },
      { id: 'h1', want: 'ready', every: '5s' },
      wire
    )
    assert.equal(result, 2)
    assert.deepEqual(seen, [
      {
        name: 'Wait for h1',
        check: 'checkHost',
        input: { id: 'h1' },
        until: undefined,
        every: '5s',
        timeout: '1m',
      },
    ])
  })

  test('a condition that is not a lambda is refused before anything runs', async () => {
    const bad = { ...nodes, w: { ...nodes.w, untilExpr: ['data', 'x'] } }
    await assert.rejects(
      runCompiledWorkflow(
        { name: 'wait', nodes: bad, entryNodeIds: ['w'] },
        {},
        recordingWire().wire
      ),
      /a condition must be a lambda/
    )
  })
})

describe('try/catch', () => {
  const graph = (failWith: (name: string) => unknown) => {
    const { wire, calls } = recordingWire()
    wire.do = async (name: string, rpcName: string, input: unknown) => {
      calls.push(['do', name, rpcName, input])
      const error = failWith(name)
      if (error) throw error
      return { ok: name }
    }
    const nodes = {
      t: {
        nodeId: 't',
        flow: 'try',
        tryEntry: 'risky',
        catchEntry: 'report',
        errorVar: 'e',
        next: 'after',
      },
      risky: {
        nodeId: 'risky',
        rpcName: 'charge',
        stepNameExpr: 'Charge',
        inputExpr: ['obj'],
        next: 'more',
      },
      more: { nodeId: 'more', rpcName: 'more', stepNameExpr: 'More' },
      report: {
        nodeId: 'report',
        rpcName: 'email',
        stepNameExpr: 'Report',
        inputExpr: [
          'obj',
          ['why', ['item', 'e', 'message']],
          ['kind', ['item', 'e', 'name']],
        ],
      },
      after: { nodeId: 'after', flow: 'return', outputExpr: 'done' },
    }
    for (const [id, n] of Object.entries(nodes)) {
      if (id !== 't' && id !== 'after' && id !== 'report')
        (n as any).next ??= 'after'
    }
    ;(nodes.report as any).next = 'after'
    return {
      calls,
      run: () =>
        runCompiledWorkflow(
          { name: 'tc', nodes, entryNodeIds: ['t'] },
          {},
          wire
        ),
    }
  }

  test('a failing step jumps to the catch with the error bound, then continues', async () => {
    const declined = Object.assign(new Error('declined'), {
      name: 'PaymentError',
    })
    const { run, calls } = graph((name) =>
      name === 'Charge' ? declined : undefined
    )
    assert.equal(await run(), 'done')
    assert.deepEqual(calls, [
      ['do', 'Charge', 'charge', {}],
      ['do', 'Report', 'email', { why: 'declined', kind: 'PaymentError' }],
    ])
  })

  test('no failure skips the catch', async () => {
    const { run, calls } = graph(() => undefined)
    assert.equal(await run(), 'done')
    assert.deepEqual(
      calls.map((c) => c[1]),
      ['Charge', 'More']
    )
  })

  test('a pause, a suspension or a cancellation is not caught', async () => {
    for (const control of [
      new WorkflowAsyncException('run-1', 'Charge'),
      new WorkflowSuspendedException('run-1', 'waiting'),
    ]) {
      const { run, calls } = graph((name) =>
        name === 'Charge' ? control : undefined
      )
      await assert.rejects(run(), (e: unknown) => e === control)
      assert.deepEqual(
        calls.map((c) => c[1]),
        ['Charge']
      )
    }
  })

  test('a return inside the try is not caught', async () => {
    const { wire } = recordingWire()
    const nodes = {
      t: {
        nodeId: 't',
        flow: 'try',
        tryEntry: 'r',
        catchEntry: 'c',
        next: 'n',
      },
      r: { nodeId: 'r', flow: 'return', outputExpr: 'early' },
      c: { nodeId: 'c', flow: 'return', outputExpr: 'caught' },
      n: { nodeId: 'n', flow: 'return', outputExpr: 'late' },
    }
    assert.equal(
      await runCompiledWorkflow(
        { name: 'r', nodes, entryNodeIds: ['t'] },
        {},
        wire
      ),
      'early'
    )
  })

  test('an error thrown in the catch fails the run', async () => {
    const { wire } = recordingWire()
    wire.do = async () => {
      throw new Error('boom')
    }
    const nodes = {
      t: {
        nodeId: 't',
        flow: 'try',
        tryEntry: 'a',
        catchEntry: 'f',
        errorVar: 'e',
      },
      a: { nodeId: 'a', rpcName: 'x', stepNameExpr: 'A' },
      f: {
        nodeId: 'f',
        flow: 'fail',
        errorName: 'Error',
        messageExpr: ['tpl', 'gave up: ', ['item', 'e', 'message'], ''],
      },
    }
    await assert.rejects(
      runCompiledWorkflow({ name: 'f', nodes, entryNodeIds: ['t'] }, {}, wire),
      { message: 'gave up: boom' }
    )
  })
})

describe('a parallel loop whose body picks its step', () => {
  const nodes = {
    p: {
      nodeId: 'p',
      flow: 'fanout',
      mode: 'parallel',
      itemVar: 'c',
      sourceExpr: ['data', 'channels'],
      childEntry: 's',
      after: [
        {
          nodeId: 'a',
          flow: 'set',
          variable: 'n',
          expr: ['+', ['state', 'n'], 1],
        },
      ],
      next: 'r',
    },
    s: {
      nodeId: 's',
      flow: 'switch',
      expr: ['item', 'c'],
      cases: [
        { value: 'email', entry: 'email' },
        { value: 'sms', entry: 'sms' },
      ],
      next: undefined,
    },
    email: {
      nodeId: 'email',
      rpcName: 'sendEmail',
      stepNameExpr: 'Email',
      inputExpr: ['obj'],
    },
    sms: {
      nodeId: 'sms',
      rpcName: 'sendSms',
      stepNameExpr: 'Sms',
      inputExpr: ['obj'],
    },
    r: { nodeId: 'r', flow: 'return', outputExpr: ['state', 'n'] },
  }

  test('each item runs the step its arm picks, in parallel, and an unmatched item runs none', async () => {
    const { wire, calls } = recordingWire()
    const result = await runCompiledWorkflow(
      {
        name: 'pick',
        nodes,
        entryNodeIds: ['p'],
        context: { n: { default: 0 } },
      },
      { channels: ['email', 'fax', 'sms'] },
      wire
    )
    assert.deepEqual(
      calls.map((c) => c[2]),
      ['sendEmail', 'sendSms']
    )
    assert.equal(
      result,
      3,
      'the after-assignments run once per item, matched or not'
    )
  })
})

describe('a returned step', () => {
  test('`return await workflow.do(...)` makes that step result the workflow output', async () => {
    const { wire } = recordingWire()
    wire.do = async (name: string) => ({ from: name })
    const nodes = {
      a: {
        nodeId: 'a',
        rpcName: 'probe',
        stepNameExpr: 'Probe',
        inputExpr: ['data'],
        next: 'b',
      },
      b: {
        nodeId: 'b',
        rpcName: 'probe',
        stepNameExpr: 'Confirm',
        inputExpr: ['data'],
        returns: true,
      },
    }
    const result = await runCompiledWorkflow(
      { name: 'passOn', nodes, entryNodeIds: ['a'] },
      {},
      wire
    )
    assert.deepEqual(result, { from: 'Confirm' })
  })
})

describe('the interpreter refuses what it cannot run', () => {
  test('a graph with no nodes', async () => {
    await assert.rejects(
      runCompiledWorkflow({ name: 'empty' }, {}, recordingWire().wire),
      /has no compiled graph/
    )
  })

  test('a tampered expression is refused before anything runs', async () => {
    const { wire, calls } = recordingWire()
    const nodes = {
      a: {
        nodeId: 'a',
        rpcName: 'x',
        stepNameExpr: 'a',
        inputExpr: ['eval', 'boom'],
      },
    }
    await assert.rejects(
      runCompiledWorkflow(
        { name: 'bad', nodes, entryNodeIds: ['a'] },
        {},
        wire
      ),
      /unknown expression operator 'eval'/
    )
    assert.deepEqual(calls, [])
  })

  test('a loop over something that is not an array', async () => {
    const nodes = {
      l: {
        nodeId: 'l',
        flow: 'fanout',
        mode: 'sequential',
        itemVar: 'i',
        sourceExpr: ['data', 'n'],
        childEntry: 'b',
      },
      b: { nodeId: 'b', flow: 'set', variable: 'x', expr: 1 },
    }
    await assert.rejects(
      runCompiledWorkflow(
        { name: 'loop', nodes, entryNodeIds: ['l'] },
        { n: 3 },
        recordingWire().wire
      ),
      /needs an array/
    )
  })
})

describe('a run reads its own id and name without a wire extension', () => {
  const read = (tree: unknown) =>
    runCompiledWorkflow(
      {
        name: 'wf',
        nodes: { r: { nodeId: 'r', flow: 'return', outputExpr: tree } },
        entryNodeIds: ['r'],
      },
      {},
      recordingWire().wire
    )

  test('["wire", "runId"] and ["wire", "name"] are the run\'s values', async () => {
    assert.equal(await read(['wire', 'runId']), 'run-1')
    assert.equal(await read(['wire', 'name']), 'expr-workflow')
    assert.equal(await read(['wire', 'runId', 'length']), 5)
  })

  test('nothing else on the wire is readable', async () => {
    await assert.rejects(read(['wire', 'do']), /'do' is not readable/)
    await assert.rejects(read(['wire', 'getRun']), /'getRun' is not readable/)
  })
})

describe('a destructured name reads exactly what the body reads', () => {
  const same = async (workflow: string, data: unknown) => {
    const { body, graph } = await runBoth(workflow, data)
    assert.deepEqual(graph, body)
    return graph
  }

  test('destructureInput', async () => {
    const data = {
      orderId: 'o1',
      customer: { id: 'c1', tier: 'gold' },
      reason: 'late',
      recipients: ['a', 'b'],
    }
    const r = await same('destructureInput', data)
    assert.deepEqual((r as any).result.tags, ['ao1', 'bo1'])
    await same('destructureInput', {
      ...data,
      customer: { id: 'c2', tier: 'silver' },
      recipients: [],
    })
    await same('destructureInput', { ...data, customer: {} })
  })

  // The engine words the TypeError (V8 and JavaScriptCore differ, the graph
  // uses V8's), so a throw is compared by its calls and its error's name.
  const throwsAtTheSamePoint = async (workflow: string, data: unknown) => {
    const { body, graph } = await runBoth(workflow, data)
    assert.deepEqual(graph.calls, body.calls)
    assert.match(String((body as any).error), /^TypeError: /)
    assert.match(String((graph as any).error), /^TypeError: /)
    return graph
  }

  test('a null or undefined object throws at the destructuring, before later steps', async () => {
    const data = {
      orderId: 'o1',
      reason: 'late',
      recipients: ['a'],
    }
    await throwsAtTheSamePoint('destructureInput', { ...data, customer: null })
    await throwsAtTheSamePoint('destructureInput', data)
    await throwsAtTheSamePoint('destructureThrowsFirst', { customer: null })
    await throwsAtTheSamePoint('destructureThrowsFirst', {})
    const r = await throwsAtTheSamePoint('destructureThrowsFirst', {
      customer: { id: 1 },
      kind: 'none',
    })
    assert.deepEqual(
      r.calls.map((c) => c[1]),
      ['After input', 'Maybe nothing']
    )
    assert.equal(
      (r as any).error,
      "TypeError: Cannot destructure property 'x' of '(intermediate value)' as it is undefined."
    )
    await throwsAtTheSamePoint('destructureThrowsFirst', {
      customer: { id: 1 },
      kind: 'null',
    })
    await same('destructureThrowsFirst', { customer: { id: 1 }, kind: 'k' })
  })

  test('destructureStep', async () => {
    const r = await same('destructureStep', { orderId: 'o7' })
    assert.equal((r as any).result.refund, 22)
  })

  test('destructureShadowing', async () => {
    for (const data of [
      { kind: 'a', go: true, ids: ['x', 'y'] },
      { kind: 'a', go: false, ids: [] },
      { kind: 'b', go: false, ids: ['z'] },
    ])
      await same('destructureShadowing', data)
  })

  test('destructureParam', async () => {
    await same('destructureParam', { orderId: 'o2', notify: { to: 't@x' } })
  })

  test("a destructured input parameter's guard names the value as V8 does", async () => {
    const run = (data: unknown) =>
      runCompiledWorkflow(
        graphs.destructureParam,
        data,
        recordingWire().wire
      ).catch((e: Error) => `${e.name}: ${e.message}`)
    assert.equal(
      await run(undefined),
      "TypeError: Cannot destructure property 'orderId' of 'undefined' as it is undefined."
    )
    assert.equal(
      await run(null),
      "TypeError: Cannot destructure property 'orderId' of 'object null' as it is null."
    )
  })

  test('runIdAndName', async () => {
    const r = await same('runIdAndName', { to: 'a@x' })
    assert.deepEqual((r as any).result, {
      runId: 'run-1',
      name: 'expr-workflow',
      tag: 'expr-workflow:run-1',
    })
  })
})

describe('what the graph takes as a fixed value is the value the body computes', () => {
  const same = async (workflow: string, data: unknown) => {
    const { body, graph } = await runBoth(workflow, data)
    assert.deepEqual(graph, body)
    return graph
  }

  test('an input replaced at the top, then copied into a let and replaced in a branch', async () => {
    const big = await same('inputReplaced', { orderId: 'o1' })
    assert.deepEqual((big as any).result, { total: 200, current: 10 })
    assert.deepEqual(
      big.calls.map((c) => c[1]),
      ['Before', 'Replace', 'Recount']
    )
  })

  test('sleep durations are their values, and fixed step options reach the wire', async () => {
    for (const late of [false, true]) {
      const r = await same('sleepAndOptionsFromValues', {
        orderId: 'o1',
        coolOff: 30,
        late,
      })
      assert.deepEqual(r.calls.slice(0, 4), [
        ['sleep', 'Cool off', '30'],
        ['sleep', 'Wait', '30s'],
        ['sleep', 'Pause', late ? '2s' : '1s'],
        ['sleep', 'Fixed', '5s'],
      ])
      assert.deepEqual(r.calls[4]![4], {
        retries: 2,
        retryDelay: '5s',
        compensate: false,
      })
    }
  })
})
