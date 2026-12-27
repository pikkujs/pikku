import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { resetPikkuState, pikkuState } from '../../../src/pikku-state.js'
import { wireWorkflowQueueWorkers } from '../../../src/wirings/workflow/workflow-queue-wiring.js'

const wire = (strategy: 'per-workflow' | 'shared-groups') =>
  wireWorkflowQueueWorkers({
    strategy,
    concurrency: 10,
    groupConcurrency: 1,
    getLogger: () => undefined,
  })

const registered = (queue: string) =>
  pikkuState(null, 'queue', 'registrations').get(queue)

beforeEach(() => {
  resetPikkuState()
  const meta = pikkuState(null, 'queue', 'meta')
  meta['wf-orchestrator-capture'] = {
    name: 'wf-orchestrator-capture',
    pikkuFuncId: 'pikkuWorkflowOrchestrator:capture',
    config: { batchSize: 2 },
  } as never
  meta['wf-orchestrator-other'] = {
    name: 'wf-orchestrator-other',
    pikkuFuncId: 'pikkuWorkflowOrchestrator:other',
  } as never
})

describe('a workflow queue declaring its worker config', () => {
  test('the orchestrator queue is wired with the declared config', () => {
    wire('per-workflow')
    assert.deepEqual(registered('wf-orchestrator-capture')?.config, {
      batchSize: 2,
    })
  })

  test('a workflow declaring none keeps the queue default', () => {
    wire('per-workflow')
    assert.equal(registered('wf-orchestrator-other')?.config, undefined)
  })

  test('the shared queues take the service concurrency, not a workflow config', () => {
    wire('shared-groups')
    assert.equal(registered('wf-orchestrator-capture'), undefined)
    assert.equal(
      registered('pikku-workflow-orchestrator')?.config?.batchSize,
      10
    )
  })
})
