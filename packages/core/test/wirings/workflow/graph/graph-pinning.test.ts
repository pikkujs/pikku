/**
 * Pins how a `pikkuWorkflowGraph` run behaves today, through the public entry
 * points only, so a different engine behind them is held to the same thing.
 *
 * Tests marked `todo` state the behaviour the engine is meant to have and fail
 * against the graph runner; each says what happens there. The walker holds to them.
 */

import { afterEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { InMemoryWorkflowService } from '../../../../src/wirings/workflow/in-memory-workflow-service.js'
import { pikkuState } from '../../../../src/pikku-state.js'
import {
  queuedHarness,
  seedGraphMeta,
  silentLogger,
  startInline,
  onEachEngine,
} from './graph-test-harness.js'

const cleanups: Array<() => void> = []
const seed = (name: string, nodes: Record<string, any>, entry: string[]) => {
  cleanups.push(seedGraphMeta(name, nodes, entry))
}

afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
  pikkuState(null, 'package', 'singletonServices', {
    logger: silentLogger,
  } as any)
})

const inlineServices = () =>
  pikkuState(null, 'package', 'singletonServices', {
    logger: silentLogger,
  } as any)

const node = (nodeId: string, rest: Record<string, any> = {}) => ({
  nodeId,
  rpcName: nodeId,
  retries: 0,
  ...rest,
})

/** begin -> attempt (loops until the third try) -> finish, which reads `attempt`. */
const loopingGraph = (name: string) =>
  seed(
    name,
    {
      begin: node('begin', { next: 'attempt' }),
      attempt: node('attempt', { next: { again: 'attempt', done: 'finish' } }),
      finish: node('finish', {
        input: { count: { $ref: 'attempt', path: 'count' } },
      }),
    },
    ['begin']
  )

const loopingRpc = (finishInputs: any[]) => {
  let count = 0
  return async (rpcName: string, data: any, wire: any) => {
    if (rpcName === 'attempt') {
      count += 1
      wire.graph.branch(count >= 3 ? 'done' : 'again')
      return { count }
    }
    if (rpcName === 'finish') finishInputs.push(data)
    return {}
  }
}

onEachEngine('a $ref into a looping node', () => {
  test('reads the first instance, inline', async () => {
    inlineServices()
    loopingGraph('pinLoopRefInline')
    const finishInputs: any[] = []
    const ws = new InMemoryWorkflowService()

    const { runId } = await startInline(
      ws,
      'pinLoopRefInline',
      {},
      {
        rpcWithWire: loopingRpc(finishInputs),
      }
    )

    assert.equal((await ws.getRun(runId))?.status, 'completed')
    assert.deepEqual(
      (await ws.getRunSteps(runId)).map((s) => s.stepName).sort(),
      ['attempt', 'attempt#1', 'attempt#2', 'begin', 'finish']
    )
    assert.deepEqual(finishInputs, [{ count: 1 }])
  })

  test('reads the first instance, queued', async () => {
    const finishInputs: any[] = []
    const h = queuedHarness(loopingRpc(finishInputs))
    loopingGraph('pinLoopRefQueued')

    const { runId } = await h.start('pinLoopRefQueued')
    await h.drain()

    assert.equal((await h.ws.getRun(runId))?.status, 'completed')
    assert.deepEqual(finishInputs, [{ count: 1 }])
  })
})

onEachEngine('the output of a completed graph run', () => {
  const twoNodes = (name: string) =>
    seed(
      name,
      {
        a: node('a', { next: 'b' }),
        b: node('b'),
      },
      ['a']
    )

  test('is undefined, inline', async () => {
    inlineServices()
    twoNodes('pinOutputInline')
    const ws = new InMemoryWorkflowService()

    const { runId } = await startInline(
      ws,
      'pinOutputInline',
      {},
      {
        rpcWithWire: async (rpcName: string) => ({ from: rpcName }),
      }
    )

    const run = (await ws.getRun(runId))!
    assert.equal(run.status, 'completed')
    assert.equal(run.output, undefined)
  })

  test('is undefined, queued', async () => {
    const h = queuedHarness(async (rpcName) => ({ from: rpcName }))
    twoNodes('pinOutputQueued')

    const { runId } = await h.start('pinOutputQueued')
    await h.drain()

    const run = (await h.ws.getRun(runId))!
    assert.equal(run.status, 'completed')
    assert.equal(run.output, undefined)
  })
})

onEachEngine('startNode on a queued run', (engine) => {
  test(
    'runs only the chain of the entry it names',
    {
      todo:
        engine === 'runner' &&
        'today the queued path forgets startNode after the first pass and also fires the other entry node',
    },
    async () => {
      const called: string[] = []
      const h = queuedHarness(async (rpcName) => {
        called.push(rpcName)
        return {}
      })
      seed(
        'pinStartNode',
        {
          a: node('a', { next: 'a2' }),
          a2: node('a2'),
          b: node('b', { next: 'b2' }),
          b2: node('b2'),
        },
        ['a', 'b']
      )

      const { runId } = await h.start('pinStartNode', {}, { startNode: 'a' })
      await h.drain()

      assert.deepEqual(called.sort(), ['a', 'a2'])
      assert.equal((await h.ws.getRun(runId))?.status, 'completed')
    }
  )
})

onEachEngine('a graph node rpc', () => {
  test('gets a workflow wire next to the graph wire, inline', async () => {
    inlineServices()
    seed('pinWires', { a: node('a') }, ['a'])
    const ws = new InMemoryWorkflowService()
    let seenWire: any

    await startInline(
      ws,
      'pinWires',
      {},
      {
        rpcWithWire: async (_name: string, _data: any, wire: any) => {
          seenWire = wire
          return {}
        },
      }
    )

    assert.ok(seenWire.graph, 'wire.graph is set')
    assert.ok(seenWire.workflow, 'wire.workflow is set')
  })
})

onEachEngine('recover inside a loop', () => {
  test('recovers on every iteration and reaches the finish node', async () => {
    const h = queuedHarness(async (rpcName, _data, wire) => {
      if (rpcName === 'work') throw new Error('work failed')
      if (rpcName === 'fallback') {
        const state = await wire.graph.getState()
        const count = ((state.fallbacks as number) ?? 0) + 1
        await wire.graph.setState('fallbacks', count)
        wire.graph.branch(count >= 3 ? 'done' : 'again')
      }
      return {}
    })
    seed(
      'pinRecoverLoop',
      {
        start: node('start', { next: 'work' }),
        work: node('work', { recover: 'fallback', next: 'finish' }),
        fallback: node('fallback', {
          next: { again: 'work', done: 'finish' },
        }),
        finish: node('finish'),
      },
      ['start']
    )

    const { runId } = await h.start('pinRecoverLoop')
    // A failed step throws out of its worker, as it does for a queue's retry
    // policy to see; the next job is still waiting.
    for (let i = 0; i < 20 && h.jobs.length; i++) {
      await h.drain().catch(() => {})
    }

    const steps = (await h.ws.getRunSteps(runId)).map((s) => s.stepName)
    assert.equal((await h.ws.getRun(runId))?.status, 'completed')
    assert.equal(steps.filter((s) => s.startsWith('fallback')).length, 3)
    assert.ok(steps.includes('finish'), 'the run reaches its finish node')
  })
})

onEachEngine('a node that can never run', (engine) => {
  // `join` follows `a`, but also reads `b`, which sits on the branch not taken.
  const blockedGraph = (name: string) =>
    seed(
      name,
      {
        decide: node('decide', { next: { yes: 'a', no: 'b' } }),
        a: node('a', { next: 'join' }),
        b: node('b'),
        join: node('join', { input: { other: { $ref: 'b', path: 'x' } } }),
      },
      ['decide']
    )

  const rpc = async (rpcName: string, _data: any, wire: any) => {
    if (rpcName === 'decide') wire.graph.branch('yes')
    return { x: 1 }
  }

  test(
    'fails the run with GRAPH_NODE_BLOCKED, inline',
    {
      todo:
        engine === 'runner' &&
        'today the run stays running (the planner reports the node as blocked and nothing ever fails it)',
    },
    async () => {
      inlineServices()
      blockedGraph('pinBlockedInline')
      const ws = new InMemoryWorkflowService()

      const { runId } = await startInline(
        ws,
        'pinBlockedInline',
        {},
        {
          rpcWithWire: rpc,
        }
      )

      const run = (await ws.getRun(runId))!
      assert.equal(run.status, 'failed')
      assert.equal(run.error?.code, 'GRAPH_NODE_BLOCKED')
    }
  )

  test(
    'fails the run with GRAPH_NODE_BLOCKED, queued',
    {
      todo:
        engine === 'runner' &&
        'today the run stays running (the planner reports the node as blocked and nothing ever fails it)',
    },
    async () => {
      const h = queuedHarness(rpc)
      blockedGraph('pinBlockedQueued')

      const { runId } = await h.start('pinBlockedQueued')
      await h.drain()

      const run = (await h.ws.getRun(runId))!
      assert.equal(run.status, 'failed')
      assert.equal(run.error?.code, 'GRAPH_NODE_BLOCKED')
    }
  )
})

onEachEngine('a fanned node that can never complete', (engine) => {
  // `process[1]` fails and is recovered without 'ignore', so `process` has no
  // result to hand on and `finish` after it can never run.
  const fannedGraph = (name: string) =>
    seed(
      name,
      {
        list: node('list', { next: 'process' }),
        process: node('process', {
          forEach: { $ref: 'list', path: 'rows' },
          input: { value: { $ref: '$item' } },
          recover: 'handle',
          next: 'finish',
        }),
        handle: node('handle'),
        finish: node('finish'),
      },
      ['list']
    )

  const called: string[] = []
  const rpc = async (rpcName: string, data: any) => {
    called.push(rpcName)
    if (rpcName === 'list') return { rows: [1, 2, 3] }
    if (rpcName === 'process' && data.value === 2) throw new Error('item')
    return {}
  }

  const todo =
    engine === 'runner' &&
    'today the run completes and `finish` is silently skipped'

  test(
    'fails the run with GRAPH_NODE_BLOCKED naming the node, inline',
    { todo },
    async () => {
      called.length = 0
      inlineServices()
      fannedGraph('pinFannedBlockedInline')
      const ws = new InMemoryWorkflowService()

      const { runId } = await startInline(
        ws,
        'pinFannedBlockedInline',
        {},
        { rpcWithWire: rpc }
      )

      const run = (await ws.getRun(runId))!
      assert.equal(run.status, 'failed')
      assert.equal(run.error?.code, 'GRAPH_NODE_BLOCKED')
      assert.match(run.error?.message ?? '', /'process'/)
      assert.ok(called.includes('handle'), 'the recover node still ran')
      assert.ok(!called.includes('finish'))
    }
  )

  test(
    'fails the run with GRAPH_NODE_BLOCKED naming the node, queued',
    { todo },
    async () => {
      called.length = 0
      const h = queuedHarness(rpc)
      fannedGraph('pinFannedBlockedQueued')

      const { runId } = await h.start('pinFannedBlockedQueued')
      for (let i = 0; i < 20 && h.jobs.length; i++) {
        await h.drain().catch(() => {})
      }

      const run = (await h.ws.getRun(runId))!
      assert.equal(run.status, 'failed')
      assert.equal(run.error?.code, 'GRAPH_NODE_BLOCKED')
      assert.match(run.error?.message ?? '', /'process'/)
      assert.ok(!called.includes('finish'))
    }
  )
})
