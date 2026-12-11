import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { InMemoryWorkflowService } from '../../../src/wirings/workflow/in-memory-workflow-service.js'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import { addWorkflow } from '../../../src/wirings/workflow/dsl/workflow-runner.js'

let calls: string[]

const rpc = {
  rpcWithWire: async (rpcName: string) => {
    calls.push(rpcName)
    return { ok: rpcName }
  },
}

const register = (name: string) => {
  pikkuState(null, 'rpc', 'meta')[name] = name
  pikkuState(null, 'function', 'meta')[name] = {
    name,
    pikkuFuncId: name,
    sessionless: true,
    permissions: [],
  } as any
}

const defineWorkflow = (
  name: string,
  body: (workflow: any) => Promise<unknown>
) => {
  pikkuState(null, 'workflows', 'meta')[name] = {
    name,
    pikkuFuncId: name,
    source: 'dsl',
    graphHash: `${name}-hash`,
  } as any
  pikkuState(null, 'function', 'meta')[name] = {
    name,
    sessionless: true,
    permissions: [],
  } as any
  addWorkflow(name, {
    func: async (_s: any, _d: any, wire: any) => body(wire.workflow),
  } as any)
}

const waitFor = async (ws: InMemoryWorkflowService, runId: string) => {
  for (let i = 0; i < 100; i++) {
    const run = await ws.getRun(runId)
    if (run && run.status !== 'running') return run
    await new Promise((r) => setTimeout(r, 10))
  }
  return ws.getRun(runId)
}

beforeEach(() => {
  resetPikkuState()
  pikkuState(null, 'package', 'singletonServices', {
    logger: { error() {}, info() {}, warn() {}, debug() {} },
  } as any)
  calls = []
})

describe('an inline run on the in-memory service with no queue', () => {
  test('resumes after a sleep and finishes', async () => {
    register('before')
    register('after')
    defineWorkflow('napper', async (workflow) => {
      await workflow.do('Before', 'before', {})
      await workflow.sleep('Nap', '10ms')
      await workflow.do('After', 'after', {})
      return 'done'
    })
    const ws = new InMemoryWorkflowService()
    const { runId } = await ws.startWorkflow(
      'napper',
      {},
      { type: 'test' },
      rpc as any,
      { inline: true }
    )
    const run = await waitFor(ws, runId)
    assert.equal(run?.status, 'completed', run?.error?.message)
    assert.equal(run?.output, 'done')
    assert.deepEqual(calls, ['before', 'after'])
  })

  test('sleeps twice in a loop and runs every iteration once', async () => {
    register('tick')
    defineWorkflow('ticker', async (workflow) => {
      for (const n of [1, 2, 3]) {
        await workflow.do(`Tick ${n}`, 'tick', { n })
        await workflow.sleep(`Wait ${n}`, '5ms')
      }
      return 'ticked'
    })
    const ws = new InMemoryWorkflowService()
    const { runId } = await ws.startWorkflow(
      'ticker',
      {},
      { type: 'test' },
      rpc as any,
      { inline: true }
    )
    const run = await waitFor(ws, runId)
    assert.equal(run?.status, 'completed', run?.error?.message)
    assert.deepEqual(calls, ['tick', 'tick', 'tick'])
  })
})
