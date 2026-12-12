import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import { queuedHarness } from './graph/graph-test-harness.js'

const name = 'fallbackFlow'

const register = (source: string, graphHash: string, rest: object) => {
  pikkuState(null, 'workflows', 'meta')[name] = {
    name,
    pikkuFuncId: name,
    source,
    auth: false,
    graphHash,
    ...rest,
  } as any
}

const registerFunction = () => {
  pikkuState(null, 'function', 'meta')[name] = {
    pikkuFuncId: name,
    name,
    sessionless: true,
    permissions: [],
  } as any
  pikkuState(null, 'function', 'functions').set(name, {
    func: async () => {
      throw new Error('the workflow body must not run on a fallback')
    },
  } as any)
}

beforeEach(() => resetPikkuState())

describe('a run whose workflow changed since it started', () => {
  test('a DSL version resumes through the DSL interpreter, flow nodes included', async () => {
    const calls: string[] = []
    const h = queuedHarness(async (rpcName) => {
      calls.push(rpcName)
      return { value: 7 }
    })
    registerFunction()
    const started = {
      name,
      entryNodeIds: ['first'],
      nodes: {
        first: {
          nodeId: 'first',
          rpcName: 'doFirst',
          stepName: 'first',
          outputVar: 'got',
          next: 'done',
        },
        done: {
          nodeId: 'done',
          flow: 'return',
          outputExpr: ['step', 'got', 'value'],
        },
      },
    }
    register('dsl', 'v1', started)
    await h.ws.upsertWorkflowVersion(
      name,
      'v1',
      { ...started, source: 'dsl' },
      'dsl'
    )
    const { runId } = await h.ws.startWorkflow(
      name,
      {},
      { type: 'test' },
      h.rpc,
      {
        inline: false,
      }
    )
    register('dsl', 'v2', { entryNodeIds: ['other'], nodes: {} })

    await h.drain()

    const run = await h.ws.getRun(runId)
    assert.equal(run?.status, 'completed', run?.error?.message)
    assert.equal(run?.output, 7)
    assert.deepEqual(calls, ['doFirst'])
  })

  test('a graph version resumes through the graph walker', async () => {
    const calls: string[] = []
    const h = queuedHarness(async (rpcName) => {
      calls.push(rpcName)
      return {}
    })
    const started = {
      entryNodeIds: ['a'],
      nodes: {
        a: { nodeId: 'a', rpcName: 'doA', retries: 0, next: 'b' },
        b: { nodeId: 'b', rpcName: 'doB', retries: 0 },
      },
    }
    register('graph', 'v1', started)
    await h.ws.upsertWorkflowVersion(
      name,
      'v1',
      { name, source: 'graph', ...started },
      'graph'
    )
    const { runId } = await h.ws.startWorkflow(
      name,
      {},
      { type: 'test' },
      h.rpc,
      {
        inline: false,
      }
    )
    register('graph', 'v2', {
      entryNodeIds: ['z'],
      nodes: { z: { nodeId: 'z', rpcName: 'doZ' } },
    })

    await h.drain()

    assert.equal((await h.ws.getRun(runId))?.status, 'completed')
    assert.deepEqual(calls, ['doA', 'doB'])
  })
})
