/**
 * A graph node fired through the step engine (`rpcStep`, the path
 * `workflow.do` uses) behaves as a graph node does when the walker fires it.
 */

import { afterEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { pikkuState } from '../../../../src/pikku-state.js'
import { InMemoryWorkflowService } from '../../../../src/wirings/workflow/in-memory-workflow-service.js'
import {
  isOrchestratorJob,
  queuedHarness,
  seedGraphMeta,
  silentLogger,
} from './graph-test-harness.js'

const cleanups: Array<() => void> = []

afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
  const agentsMeta = pikkuState(null, 'agent', 'agentsMeta') as Record<
    string,
    unknown
  >
  delete agentsMeta['pinAgent']
  pikkuState(null, 'package', 'singletonServices', {
    logger: silentLogger,
  } as any)
})

const seed = () => {
  cleanups.push(
    seedGraphMeta(
      'stepGraph',
      { a: { nodeId: 'a', rpcName: 'a', retries: 0 } },
      ['a']
    )
  )
}

const node = { stepName: 'a', rpcName: 'a', options: { retries: 0 } }
const graphNode = { graphName: 'stepGraph', nodeId: 'a', instanceKey: 'a' }

describe('a graph node fired through the step engine', () => {
  test('inline: gets the flow wire, a workflow wire, and persists its branch', async () => {
    seed()
    pikkuState(null, 'package', 'singletonServices', {
      logger: silentLogger,
    } as any)
    const ws = new InMemoryWorkflowService()
    const seen: any[] = []
    const rpc = {
      rpcWithWire: async (_name: string, _data: any, wire: any) => {
        seen.push(wire)
        wire.flow.branch('left')
        await wire.flow.setState('mark', 1)
        return { ok: true }
      },
    } as any
    const runId = await ws.createRun(
      'stepGraph',
      {},
      true,
      'stepGraph-hash',
      { type: 'test' },
      {}
    )
    ws.registerInlineRun(runId)

    const result = await ws.graphStep(runId, rpc, {
      ...node,
      data: { x: 1 },
      explicitName: true,
      graphNode,
    })

    assert.deepEqual(result, { ok: true })
    assert.ok(seen[0].flow, 'wire.flow is set')
    assert.equal('graph' in seen[0], false)
    assert.ok(seen[0].workflow, 'wire.workflow is set')
    assert.equal(seen[0].flow.flowName, 'stepGraph')
    assert.equal(seen[0].flow.nodeId, 'a')
    assert.equal(seen[0].flow.runId, runId)
    assert.equal(seen[0].flow.recoveringFrom, undefined)
    assert.equal((await ws.getRunState(runId)).mark, 1)
    const { branchKeys } = await ws.getCompletedGraphState(runId)
    assert.equal(branchKeys['a'], 'left')
    assert.deepEqual(
      (await ws.getRunSteps(runId)).map((s) => s.stepName),
      ['a']
    )
  })

  test('inline: reads recoveringFrom from run state by instance key', async () => {
    seed()
    pikkuState(null, 'package', 'singletonServices', {
      logger: silentLogger,
    } as any)
    const ws = new InMemoryWorkflowService()
    let recovering: unknown
    const rpc = {
      rpcWithWire: async (_n: string, _d: any, wire: any) => {
        recovering = wire.flow.recoveringFrom
        return {}
      },
    } as any
    const runId = await ws.createRun('stepGraph', {}, true, 'stepGraph-hash', {
      type: 'test',
    })
    ws.registerInlineRun(runId)
    const from = { nodeId: 'z', stepName: 'z', error: { message: 'boom' } }
    await ws.updateRunState(runId, 'recoveringFrom:a', from)

    await ws.graphStep(runId, rpc, {
      ...node,
      data: {},
      explicitName: true,
      graphNode,
    })

    assert.deepEqual(recovering, from)
  })

  test('queued: the worker gives the node the flow wire and a workflow wire', async () => {
    seed()
    const seen: any[] = []
    const h = queuedHarness(async (_n, _d, wire) => {
      seen.push(wire)
      wire.flow.branch('right')
      return {}
    })
    const runId = await h.ws.createRun(
      'stepGraph',
      {},
      false,
      'stepGraph-hash',
      { type: 'test' }
    )

    await assert.rejects(
      h.ws.graphStep(runId, h.rpc, {
        ...node,
        data: {},
        explicitName: true,
        graphNode,
      }),
      (error: Error) => error.name === 'WorkflowAsyncException'
    )
    const workers = h.jobs.filter((j) => !isOrchestratorJob(j.queueName))
    assert.equal(workers.length, 1)
    await h.ws.executeWorkflowStep(
      runId,
      workers[0]!.data.stepName,
      workers[0]!.data.rpcName,
      workers[0]!.data.data,
      h.rpc
    )

    assert.ok(seen[0].flow && seen[0].workflow)
    assert.equal(
      (await h.ws.getCompletedGraphState(runId)).branchKeys['a'],
      'right'
    )
  })

  test('the explicit step name carries no ordinal and the explicit from-step is stored', async () => {
    seed()
    pikkuState(null, 'package', 'singletonServices', {
      logger: silentLogger,
    } as any)
    const ws = new InMemoryWorkflowService()
    const rpc = { rpcWithWire: async () => ({}) } as any
    const runId = await ws.createRun('stepGraph', {}, true, 'stepGraph-hash', {
      type: 'test',
    })
    ws.registerInlineRun(runId)

    for (const [stepName, from] of [
      ['a', undefined],
      ['a[0]', 'a'],
      ['a[1]', 'a'],
    ] as const) {
      await ws.graphStep(runId, rpc, {
        stepName,
        rpcName: 'a',
        data: {},
        options: { retries: 0 },
        explicitName: true,
        fromStepName: from,
        graphNode: { ...graphNode, instanceKey: stepName },
      })
    }

    const steps = await ws.getRunSteps(runId)
    assert.deepEqual(steps.map((s) => s.stepName).sort(), ['a', 'a[0]', 'a[1]'])
    assert.deepEqual(
      steps.map((s) => s.fromStepName).sort(),
      [undefined, 'a', 'a'].sort()
    )
  })

  test('an agent node is dispatched through the agent runner', async () => {
    seed()
    pikkuState(null, 'package', 'singletonServices', {
      logger: silentLogger,
    } as any)
    ;(pikkuState(null, 'agent', 'agentsMeta') as Record<string, unknown>)[
      'pinAgent'
    ] = { name: 'pinAgent' }
    const ws = new InMemoryWorkflowService()
    const calls: any[] = []
    const rpc = {
      agent: {
        run: async (name: string, data: any) => {
          calls.push([name, data])
          return { result: { answer: 42 } }
        },
      },
      rpcWithWire: async () => {
        throw new Error('an agent is not an rpc')
      },
    } as any
    const runId = await ws.createRun('stepGraph', {}, true, 'stepGraph-hash', {
      type: 'test',
    })
    ws.registerInlineRun(runId)

    const viaGraph = await ws.graphStep(runId, rpc, {
      stepName: 'a',
      rpcName: 'pinAgent',
      data: { q: 1 },
      options: { retries: 0 },
      explicitName: true,
      graphNode,
    })
    const viaDo = await ws
      .createWorkflowWire('stepGraph', runId, rpc)
      .do('ask', 'pinAgent', { q: 2 }, { retries: 0 })

    assert.deepEqual(viaGraph, { answer: 42 })
    assert.deepEqual(viaDo, { answer: 42 })
    assert.deepEqual(calls, [
      ['pinAgent', { q: 1 }],
      ['pinAgent', { q: 2 }],
    ])
  })
})
