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
import { runCompiledWorkflow } from '../../../../packages/core/dist/wirings/workflow/graph/workflow-interpreter.js'

import '../../.pikku/pikku-bootstrap.gen.js'
import { createSingletonServices } from '../services.js'
import { createConfig } from '../config.js'
import { workflowTestData } from '../runners/workflow-test-data.js'

type Call = unknown[]
type Outcome = { calls: Call[]; result?: unknown; error?: string }

const settle = async (
  calls: Call[],
  run: () => Promise<unknown>
): Promise<Outcome> => {
  try {
    return { calls, result: await run() }
  } catch (e: any) {
    return { calls, error: `${e?.name}: ${e?.message}` }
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
      options.input ?? null,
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
  input ?? null,
  options?.retries ?? null,
  options?.retryDelay ?? null,
  options?.compensate ?? null,
]

const recordingWire = (calls: Call[], results: unknown[]) => {
  const wire: any = {
    runId: 'compiled-vs-body',
    do: async (
      name: string,
      rpcName: string,
      input: unknown,
      options?: any
    ) => {
      calls.push(stepCall(name, rpcName, input, options))
      const slot = results.length
      results.push(undefined)
      let result: unknown
      try {
        result = await rpc.invoke(rpcName, input)
      } catch (error: any) {
        results[slot] = {
          failed: {
            name: error?.name,
            message: error?.message,
            status: error?.status,
          },
        }
        throw error
      }
      results[slot] = { value: structuredClone(result) }
      return result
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
        typeof options.schema?.['~standard']?.validate,
      ])
      return { status: 'decided', data: { approve: true } }
    },
  }
  wire.waitFor = waitForThrough(wire, calls)
  return wire
}

const replayingWire = (calls: Call[], recorded: Call[], results: unknown[]) => {
  let next = 0
  const wire: any = {
    runId: 'compiled-vs-body',
    do: async (
      name: string,
      rpcName: string,
      input: unknown,
      options?: any
    ) => {
      const call = stepCall(name, rpcName, input, options)
      calls.push(call)
      const index = recorded
        .filter((c) => c[0] === 'do')
        .findIndex(
          (c, i) =>
            i >= next &&
            JSON.stringify(
              pinVersions({ calls: [c] }, { calls: [call] }).calls[0]
            ) === JSON.stringify(call)
        )
      if (index === -1)
        throw new Error(`call not made by the body: ${JSON.stringify(call)}`)
      next = index + 1
      const entry = results[index] as {
        value?: unknown
        failed?: { name: string; message: string; status?: number }
      }
      if (entry.failed) {
        throw Object.assign(new Error(entry.failed.message), {
          name: entry.failed.name,
          status: entry.failed.status,
        })
      }
      return structuredClone(entry.value)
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
        typeof options.schema?.['~standard']?.validate,
      ])
      return { status: 'decided', data: { approve: true } }
    },
  }
  wire.waitFor = waitForThrough(wire, calls)
  return wire
}

/**
 * The compiler resolves an unversioned rpc name to the version that is
 * current at build time (`processItem` -> `processItem@v2`), which is what
 * the body's unversioned call resolves to on the same deploy.
 */
const pinVersions = (body: Outcome, graph: Outcome): Outcome => ({
  ...body,
  calls: body.calls.map((call, i) => {
    const pinned = graph.calls[i]?.[2]
    return call[0] === 'do' &&
      typeof pinned === 'string' &&
      typeof call[2] === 'string' &&
      !call[2].includes('@') &&
      pinned.startsWith(`${call[2]}@`)
      ? [call[0], call[1], pinned, ...call.slice(3)]
      : call
  }),
})

/**
 * Workflows the queue runners leave out (an approval gate waits for a person,
 * which those runners would read as a timeout) but which this comparison can
 * answer itself.
 */
const inputs: Record<string, unknown> = {
  ...workflowTestData,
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
    test(name, async () => {
      const funcs = pikkuState(null, 'function', 'functions')
      const body = funcs.get(meta.pikkuFuncId)?.func
      assert.ok(body, `no registered body for ${name}`)
      const input = inputs[name]

      const bodyCalls: Call[] = []
      const results: unknown[] = []
      const fromBody = await settle(bodyCalls, () =>
        body({}, structuredClone(input), {
          workflow: recordingWire(bodyCalls, results),
        })
      )

      const graphCalls: Call[] = []
      const fromGraph = await settle(graphCalls, () =>
        runCompiledWorkflow(
          meta,
          structuredClone(input),
          replayingWire(graphCalls, bodyCalls, results) as any
        )
      )

      assert.deepEqual(pinVersions(fromBody, fromGraph), fromGraph)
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
