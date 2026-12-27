import { describe, test } from 'node:test'
import { invokeStepRpc } from '../../../src/wirings/workflow/workflow-step-invoke.js'
import { InMemorySessionStore } from '../../../src/services/in-memory-session-store.js'
import assert from 'node:assert/strict'

import { InMemoryWorkflowService } from '../../../src/wirings/workflow/in-memory-workflow-service.js'
import { pikkuState } from '../../../src/pikku-state.js'

const silentLogger = { error() {}, info() {}, warn() {}, debug() {} }

function capturingRpcService(): {
  service: { rpcWithWire: (n: string, d: any, w: any) => Promise<any> }
  wire: () => any
} {
  let captured: any
  return {
    service: {
      rpcWithWire: async (_rpcName: string, _data: any, wire: any) => {
        captured = wire
        return { ok: true }
      },
    },
    wire: () => captured,
  }
}

describe('queued workflow steps carry the run wire pikkuUserId', () => {
  test('invokeStepRpc merges run.wire.pikkuUserId into the step wire override', async () => {
    pikkuState(null, 'package', 'singletonServices', {
      sessionStore: new InMemorySessionStore(),
      logger: silentLogger,
    } as any)

    const ws = new InMemoryWorkflowService()
    const runId = await ws.createRun('flow', {}, false, 'hash', {
      type: 'queue',
      pikkuUserId: 'user-abc',
    })
    await ws.insertStepState(runId, 'deploy', 'deployByStageKind', {})
    const stepState = await ws.getStepState(runId, 'deploy')

    const rpc = capturingRpcService()
    await invokeStepRpc(
      ws,
      runId,
      'deploy',
      stepState,
      'deployByStageKind',
      {},
      rpc.service
    )

    assert.equal(
      rpc.wire().pikkuUserId,
      'user-abc',
      'the step wire override carries the run wire pikkuUserId so authed steps rehydrate'
    )
    assert.ok(
      rpc.wire().workflowStep,
      'workflowStep provenance is still present'
    )
  })

  test('no pikkuUserId key is injected when the run wire has none', async () => {
    pikkuState(null, 'package', 'singletonServices', {
      sessionStore: new InMemorySessionStore(),
      logger: silentLogger,
    } as any)

    const ws = new InMemoryWorkflowService()
    const runId = await ws.createRun('flow', {}, false, 'hash', {
      type: 'test',
    })
    await ws.insertStepState(runId, 'noauth', 'someFn', {})
    const stepState = await ws.getStepState(runId, 'noauth')

    const rpc = capturingRpcService()
    await invokeStepRpc(
      ws,
      runId,
      'noauth',
      stepState,
      'someFn',
      {},
      rpc.service
    )

    assert.ok(
      !('pikkuUserId' in rpc.wire()),
      'no undefined pikkuUserId is added when the run wire lacks one'
    )
  })
})
