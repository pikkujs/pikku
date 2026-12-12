import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { pikkuState, resetPikkuState } from '../../../../src/pikku-state.js'
import { InMemoryWorkflowService } from '../../../../src/wirings/workflow/in-memory-workflow-service.js'
import type { WorkflowRuntimeMeta } from '../../../../src/wirings/workflow/workflow.types.js'
import { startInline, onEachEngine } from './graph-test-harness.js'

const meta: WorkflowRuntimeMeta = {
  name: 'parentGraph',
  pikkuFuncId: 'parentGraph',
  source: 'graph',
  auth: false,
  entryNodeIds: ['a'],
  graphHash: 'hash',
  nodes: { a: { nodeId: 'a', rpcName: 'childFlow' } },
}

const capturingService = () => {
  const ws = new InMemoryWorkflowService()
  const wires: any[] = []
  const start = ws.startWorkflow.bind(ws)
  ws.startWorkflow = (async (
    name: string,
    data: unknown,
    wire: unknown,
    ...rest: unknown[]
  ) => {
    // Only the child is stubbed; the parent starts for real.
    if (name !== 'childFlow') return (start as any)(name, data, wire, ...rest)
    wires.push(wire)
    const runId = await ws.createRun('childFlow', {}, true, 'hash', wire as any)
    await ws.updateRunStatus(runId, 'completed', {})
    return { runId }
  }) as any
  return { ws, wires }
}

onEachEngine('a graph child run stays with the user', () => {
  beforeEach(() => {
    resetPikkuState()
    pikkuState(null, 'package', 'singletonServices', {
      logger: { info() {}, warn() {}, error() {}, debug() {} },
    } as any)
    pikkuState(null, 'workflows', 'meta', {
      parentGraph: meta,
      childFlow: { ...meta, name: 'childFlow', pikkuFuncId: 'childFlow' },
    } as any)
  })

  test('on an inline run', async () => {
    const { ws, wires } = capturingService()

    await startInline(
      ws,
      'parentGraph',
      {},
      {},
      { wire: { type: 'test', pikkuUserId: 'user-1' } as any }
    )

    assert.equal(wires.length, 1)
    assert.equal(wires[0].pikkuUserId, 'user-1')
  })

  test('on a queued step', async () => {
    // The finished step wakes the orchestrator, which needs a queue to wake it on.
    pikkuState(null, 'package', 'singletonServices', {
      logger: { info() {}, warn() {}, error() {}, debug() {} },
      queueService: { add: async () => 'job-1' },
    } as any)
    const { ws, wires } = capturingService()
    const runId = await ws.createRun('parentGraph', {}, false, 'hash', {
      type: 'test',
      pikkuUserId: 'user-1',
    } as any)
    await ws.insertStepState(runId, 'a', 'childFlow', {})

    await ws.executeWorkflowStep(runId, 'a', 'childFlow', {}, {} as any)

    assert.equal(wires.length, 1)
    assert.equal(wires[0].pikkuUserId, 'user-1')
  })

  test('a run with no user starts a child with none', async () => {
    const { ws, wires } = capturingService()

    await startInline(ws, 'parentGraph', {}, {}, { wire: { type: 'test' } })

    assert.equal(wires[0].pikkuUserId, undefined)
  })
})
