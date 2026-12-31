/**
 * Runs every DSL workflow twice: once through its TypeScript body against the
 * real functions, recording each workflow call and its result, then once from
 * its compiled graph, replaying those results. Both runs must make the same
 * calls, in the same order, with the same inputs, and end the same way.
 */

import assert from 'node:assert/strict'
import { test, describe, before } from 'node:test'
import { pikkuState } from '@pikku/core/state'
import { rpcService } from '@pikku/core/rpc'
import { InMemoryWorkflowService } from '@pikku/core/services/in-memory-workflow'
import {
  runCompiledWorkflow,
  type CompiledWorkflow,
} from '../../../../packages/core/dist/wirings/workflow/graph/workflow-interpreter.js'

import '../../.pikku/pikku-bootstrap.gen.js'
import { createSingletonServices } from '../services.js'
import { createConfig } from '../config.js'
import { workflowTestData } from '../runners/workflow-test-data.js'

type Call = unknown[]
type Outcome = { calls: Call[]; result?: unknown; error?: unknown }
type Invoke = (name: string, input: unknown) => Promise<unknown>
type Reply = { value: unknown } | { failed: unknown }

const errorFields = (error: unknown) => {
  if (typeof error !== 'object' || error === null) return error
  const { name, message, code, status } = error as Record<string, unknown>
  return { name, message, code, status }
}

const settle = async (
  calls: Call[],
  run: () => Promise<unknown>
): Promise<Outcome> => {
  try {
    return { calls, result: await run() }
  } catch (error) {
    return { calls, error: errorFields(error) }
  }
}

let rpc: any

/**
 * The same attempt-and-pause pattern as workflow.waitFor, through the test
 * wire's own do and sleep, so both runs record every attempt.
 */
const waitForThrough =
  (wire: { do: Function; sleep: Function }, calls: Call[]) =>
  async (name: string, options: any) => {
    calls.push([
      'waitFor',
      name,
      options.check,
      structuredClone(options.input),
      options.every,
      options.timeout,
    ])
    const every = options.every
    const attempts = 3
    let result: any
    for (let n = 1; n <= attempts; n++) {
      result = await wire.do(`${name} #${n}`, options.check, options.input)
      if (options.until(result)) return { timedOut: false, result, attempts: n }
      if (n < attempts) await wire.sleep(`${name} #${n} wait`, every)
    }
    return { timedOut: true, result, attempts }
  }

const stepCall = (
  name: string,
  rpcName: string,
  input: unknown,
  options?: {
    retries?: number
    retryDelay?: string | number
    compensate?: false
  }
): Call => [
  'do',
  name,
  rpcName,
  structuredClone(input),
  options?.retries,
  options?.retryDelay,
  options?.compensate,
]

// Pin only the body, using the deployment's public RPC mapping independently
// of the graph under test. An explicit version must match exactly.
const currentVersion = (name: string): string => {
  const target = pikkuState(null, 'rpc', 'meta')[name]
  return target?.startsWith(`${name}@v`) ? target : name
}

const comparisonWire = (
  name: string,
  calls: Call[],
  invoke: Invoke,
  resolve: (name: string) => string
) => {
  const wire: any = {
    name,
    runId: 'compiled-vs-body',
    do: async (
      name: string,
      rpcName: string,
      input: unknown,
      options?: Parameters<typeof stepCall>[3]
    ) => {
      calls.push(stepCall(name, resolve(rpcName), input, options))
      return invoke(rpcName, input)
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
        structuredClone(options.approvers),
        options.approverScope,
        options.expiry,
        typeof options.schema?.['~standard']?.validate,
      ])
      return { status: 'decided', data: { approve: true } }
    },
  }
  wire.waitFor = waitForThrough(wire, calls)
  return wire
}

type Fixture = CompiledWorkflow & { pikkuFuncId: string }

const compare = async (
  graph: Fixture,
  input: unknown,
  invoke: Invoke = (name, data) => rpc.invoke(name, data)
): Promise<void> => {
  const body = pikkuState(null, 'function', 'functions').get(
    graph.pikkuFuncId
  )?.func
  assert.ok(body, `no registered body for ${graph.name}`)
  const replies: (Reply | undefined)[] = []
  const record: Invoke = async (target, data) => {
    // Reserve the slot at invocation so parallel calls can finish out of order.
    const index = replies.length
    replies.push(undefined)
    try {
      const value = await invoke(target, data)
      replies[index] = { value: structuredClone(value) }
      return value
    } catch (error) {
      replies[index] = { failed: errorFields(error) }
      throw error
    }
  }
  let next = 0
  const replay: Invoke = async () => {
    const reply = replies[next++]
    if (!reply) throw new Error('graph made an extra RPC call')
    if ('failed' in reply) {
      const error = reply.failed
      if (typeof error !== 'object' || error === null) throw error
      throw Object.assign(new Error(), error)
    }
    return structuredClone(reply.value)
  }
  const bodyCalls: Call[] = []
  const graphCalls: Call[] = []
  const fromBody = await settle(bodyCalls, () =>
    body({}, structuredClone(input), {
      workflow: comparisonWire(graph.name, bodyCalls, record, currentVersion),
    })
  )
  const fromGraph = await settle(graphCalls, () =>
    runCompiledWorkflow(
      graph,
      structuredClone(input),
      comparisonWire(graph.name, graphCalls, replay, (name) => name)
    )
  )
  assert.deepEqual(fromGraph, fromBody)
}

/**
 * Workflows the queue runners leave out (an approval gate waits for a person,
 * which those runners would read as a timeout) but which this comparison can
 * answer itself.
 */
const inputs: Record<string, unknown> = {
  ...workflowTestData,
  wrappedWireWorkflow: {},
  stepIdentityWorkflow: {
    items: [
      { label: 'A', id: 'one' },
      { label: 'A', id: 'two' },
      { label: 'A#1', id: 'three' },
    ],
  },
  approvalGateWorkflow: { title: 'Ship it' },
}

const dslWorkflows = (): Array<[string, any]> => {
  const meta = pikkuState(null, 'workflows', 'meta') as Record<string, any>
  return Object.entries(meta).filter(
    ([name, m]) => m.source === 'dsl' && m.nodes && inputs[name] !== undefined
  )
}

describe('compiled graph vs TypeScript body', () => {
  before(async () => {
    const config = await createConfig()
    const singletonServices = await createSingletonServices(config, {
      workflowService: new InMemoryWorkflowService(),
    })
    rpc = rpcService.getContextRPCService(singletonServices as any, {}, false)
  })

  test('there are DSL workflows to compare', () => {
    assert.ok(dslWorkflows().length > 30, `found ${dslWorkflows().length}`)
  })

  for (const [name, meta] of dslWorkflows()) {
    test(name, () => compare(meta, inputs[name]))
  }

  const fixture = (name: string) => {
    const meta = pikkuState(null, 'workflows', 'meta')[name]
    assert.ok(meta?.nodes)
    return structuredClone(meta) as Fixture
  }
  const stub: Invoke = async (_name, input) => input
  for (const customerTier of [1, 2, 3, 4]) {
    for (let flags = 0; flags < 8; flags++) {
      const input = {
        customerTier,
        isUrgent: Boolean(flags & 1),
        isHighValue: Boolean(flags & 2),
        approvalRequired: Boolean(flags & 4),
      }
      test(`generated branches for ${JSON.stringify(input)}`, () =>
        compare(fixture('booleanExpressionWorkflow'), input, stub))
    }
  }

  test('a dynamic cancellation reports the error the body threw', () =>
    compare(fixture('unhappyRetryWorkflow'), { value: -7 }, stub))

  for (const count of [0, 1, 2, 5]) {
    const items = Array.from({ length: count }, (_, i) => ({
      label: ['', 'A', 'A', 'A#1', '🍎'][i],
      id: String(i),
    }))
    for (let failAt = -1; failAt < count; failAt++) {
      test(`generated fanout of ${count}, failure index ${failAt}`, async () => {
        let index = 0
        await compare(
          fixture('stepIdentityWorkflow'),
          { items },
          async (name, input) => {
            if (index++ === failAt) {
              throw Object.assign(new Error('busy'), {
                name: 'Conflict',
                code: 'BUSY',
                status: 409,
              })
            }
            return stub(name, input)
          }
        )
        assert.equal(index, failAt < 0 ? count : failAt + 1)
      })
    }
  }

  for (const mutation of [
    { rpcName: 'processItem@v1' },
    { inputExpr: null },
    { compensate: true },
    { stepNameExpr: 'wrong step' },
  ]) {
    test(`detects a changed ${Object.keys(mutation)[0]}`, async () => {
      const graph = fixture('stepIdentityWorkflow')
      const call = Object.values(graph.nodes!).find((node) => node.rpcName)
      assert.equal(call?.rpcName, 'processItem@v2')
      Object.assign(call!, mutation)
      await assert.rejects(
        compare(graph, inputs.stepIdentityWorkflow, stub),
        assert.AssertionError
      )
    })
  }
})

describe('a DSL workflow run by the workflow service runs from its compiled graph', () => {
  let workflowService: InMemoryWorkflowService
  before(async () => {
    workflowService = new InMemoryWorkflowService()
    const config = await createConfig()
    const singletonServices = await createSingletonServices(config, {
      workflowService,
    })
    rpc = rpcService.getContextRPCService(singletonServices as any, {}, false)
  })

  test('a literal ordinal suffix cannot reuse a previous result', async () => {
    const { runId } = await workflowService.startWorkflow(
      'stepIdentityWorkflow',
      inputs.stepIdentityWorkflow,
      { type: 'test' },
      rpc,
      { inline: true }
    )
    assert.deepEqual((await workflowService.getRun(runId))?.output, {
      processed: ['one', 'two', 'three'],
    })
  })

  const runnable = dslWorkflows().filter(
    ([, meta]) =>
      !Object.values(meta.nodes).some((n: any) => n.flow === 'approval')
  )
  for (const [name] of runnable) {
    test(name, async () => {
      const { runId } = await workflowService.startWorkflow(
        name,
        structuredClone(inputs[name]),
        { type: 'test' } as any,
        rpc,
        { inline: true }
      )
      let run = await workflowService.getRun(runId)
      const deadline = Date.now() + 20_000
      while (run && run.status === 'running' && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 50))
        run = await workflowService.getRun(runId)
      }
      assert.ok(
        ['completed', 'cancelled', 'suspended'].includes(run!.status),
        `${name} ended ${run!.status}: ${run!.error?.message ?? ''}`
      )
    })
  }
})
