/**
 * What the graph walker adds to the wire engine: waves that settle before the
 * pass moves on, and the error that outranks the rest. The same suites in
 * `graph-pinning` and friends hold both engines to the behaviour they share.
 */

import { afterEach, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { pikkuState } from '../../../../src/pikku-state.js'
import { InMemoryWorkflowService } from '../../../../src/wirings/workflow/in-memory-workflow-service.js'
import { setGraphEngine } from '../../../../src/wirings/workflow/graph/graph-engine.js'
import { runCompiledWorkflow } from '../../../../src/wirings/workflow/graph/workflow-interpreter.js'
import {
  WorkflowAsyncException,
  WorkflowCancelledException,
  WorkflowSuspendedException,
} from '../../../../src/wirings/workflow/workflow-errors.js'
import {
  allSettledOrThrow,
  isControlFlow,
  mostSignificantError,
  settleAll,
} from '../../../../src/wirings/workflow/workflow-control-flow.js'
import {
  queuedHarness,
  seedGraphMeta,
  silentLogger,
  startInline,
} from './graph-test-harness.js'

const cleanups: Array<() => void> = []
const seed = (name: string, nodes: Record<string, any>, entry: string[]) => {
  cleanups.push(seedGraphMeta(name, nodes, entry))
}
const node = (nodeId: string, rest: Record<string, any> = {}) => ({
  nodeId,
  rpcName: nodeId,
  retries: 0,
  ...rest,
})

beforeEach(() => setGraphEngine('walker'))
afterEach(() => {
  setGraphEngine('walker')
  while (cleanups.length) cleanups.pop()!()
  pikkuState(null, 'package', 'singletonServices', {
    logger: silentLogger,
  } as any)
})

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('settling a wave', () => {
  test('the most significant error is the one rethrown', () => {
    const async_ = new WorkflowAsyncException('r', 's')
    const suspended = new WorkflowSuspendedException('r', 'why')
    const cancelled = new WorkflowCancelledException('r')
    const failure = new Error('boom')

    assert.equal(mostSignificantError([failure, async_]), async_)
    assert.equal(mostSignificantError([async_, suspended, failure]), suspended)
    assert.equal(
      mostSignificantError([suspended, cancelled, async_]),
      cancelled
    )
    assert.equal(mostSignificantError([failure]), failure)
    assert.ok(isControlFlow(async_))
    assert.ok(!isControlFlow(failure))
  })

  test('allSettledOrThrow waits for every promise before it rejects', async () => {
    let slowFinished = false
    const slow = sleep(15).then(() => {
      slowFinished = true
    })

    await assert.rejects(
      allSettledOrThrow([Promise.reject(new Error('fast failure')), slow]),
      /fast failure/
    )
    assert.ok(slowFinished, 'the slow branch was still running when it threw')
    assert.deepEqual(
      (await settleAll([Promise.resolve(1), Promise.reject(2)])).map(
        (r) => r.status
      ),
      ['fulfilled', 'rejected']
    )
  })

  test('a DSL parallel group settles before its error surfaces, and an async step outranks a failure', async () => {
    let slowFinished = false
    const wire: any = {
      runId: 'run-1',
      do: async (_name: string, rpcName: string) => {
        if (rpcName === 'bad') throw new Error('bad step')
        if (rpcName === 'later') throw new WorkflowAsyncException('run-1', 'l')
        await sleep(15)
        slowFinished = true
        return {}
      },
    }
    const group = (children: string[]) => ({
      name: 'group',
      entryNodeIds: ['p'],
      nodes: {
        p: { nodeId: 'p', flow: 'parallel', children },
        ...Object.fromEntries(
          ['bad', 'slow', 'later'].map((id) => [
            id,
            { nodeId: id, rpcName: id, stepName: id },
          ])
        ),
      },
    })

    await assert.rejects(
      runCompiledWorkflow(group(['bad', 'slow']), {}, wire),
      /bad step/
    )
    assert.ok(slowFinished)

    await assert.rejects(
      runCompiledWorkflow(group(['bad', 'later']), {}, wire),
      WorkflowAsyncException
    )
  })
})

describe('a wave of graph nodes', () => {
  test('finishes every node before the pass ends, even when one fails', async () => {
    seed('walkWave', { boom: node('boom'), slow: node('slow') }, [
      'boom',
      'slow',
    ])
    const ws = new InMemoryWorkflowService()
    pikkuState(null, 'package', 'singletonServices', {
      logger: silentLogger,
    } as any)

    const { runId } = await startInline(
      ws,
      'walkWave',
      {},
      {
        rpcWithWire: async (name: string) => {
          if (name === 'boom') throw new Error('boom')
          await sleep(20)
          return { done: true }
        },
      }
    )

    const run = await ws.getRun(runId)
    assert.equal(run?.status, 'failed')
    assert.equal(run?.error?.code, 'GRAPH_NODE_FAILED')
    const steps = await ws.getRunSteps(runId)
    assert.equal(steps.find((s) => s.stepName === 'slow')?.status, 'succeeded')
    assert.equal(steps.find((s) => s.stepName === 'boom')?.status, 'failed')
  })
})

describe('a node that calls the workflow wire itself', () => {
  const sideGraph = (name: string) =>
    seed(name, { a: node('a', { next: 'b' }), b: node('b') }, ['a'])

  test('inline: the nested step runs once and the graph completes', async () => {
    sideGraph('walkNestedInline')
    pikkuState(null, 'package', 'singletonServices', {
      logger: silentLogger,
    } as any)
    const ws = new InMemoryWorkflowService()
    const called: string[] = []
    const rpc: any = {
      rpcWithWire: async (name: string, _data: any, wire: any) => {
        called.push(name)
        if (name === 'a') await wire.workflow.do('side', 'sideRpc', {})
        return {}
      },
    }

    const { runId } = await startInline(ws, 'walkNestedInline', {}, rpc)

    assert.equal((await ws.getRun(runId))?.status, 'completed')
    assert.deepEqual(called, ['a', 'sideRpc', 'b'])
    assert.ok((await ws.getRunSteps(runId)).some((s) => s.stepName === 'side'))
  })

  test('queued: the nested step runs once inside its worker and the graph completes', async () => {
    sideGraph('walkNestedQueued')
    const called: string[] = []
    const h = queuedHarness(async (name, _data, wire) => {
      called.push(name)
      if (name === 'a') await wire.workflow.do('side', 'sideRpc', {})
      return {}
    })

    const { runId } = await h.start('walkNestedQueued')
    await h.drain()

    assert.equal((await h.ws.getRun(runId))?.status, 'completed')
    assert.deepEqual(called.sort(), ['a', 'b', 'sideRpc'])
  })
})
