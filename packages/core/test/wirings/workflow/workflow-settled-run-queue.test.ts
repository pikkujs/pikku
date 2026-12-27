import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  resetPikkuState,
  setSingletonServices,
} from '../../../src/pikku-state.js'
import { InMemoryWorkflowService } from '../../../src/wirings/workflow/in-memory-workflow-service.js'
import { InMemoryQueueService } from '../../../src/wirings/queue/in-memory-queue-service.js'
import { defineBodyWorkflow } from '../../support/body-workflow.js'

const logger = { info() {}, warn() {}, error() {}, debug() {} } as any
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// https://github.com/pikkujs/pikku/issues/2841
describe('a run the pass settled as failed is not retried', () => {
  test('an owned run with no sessionStore ends failed, its job completed after one attempt', async () => {
    resetPikkuState()
    const ws = new InMemoryWorkflowService()
    const queueService = new InMemoryQueueService()
    setSingletonServices({
      logger,
      workflowService: ws,
      queueService,
    } as any)
    ws.wireQueueWorkers()
    defineBodyWorkflow('flow', async () => 'done', {
      meta: { graphHash: 'hash', expose: true },
    })

    const { runId } = await ws.startWorkflow(
      'flow',
      {},
      { type: 'test', pikkuUserId: 'alice' } as any,
      {} as any
    )

    let run = await ws.getRun(runId)
    for (let i = 0; i < 50 && run?.status !== 'failed'; i++) {
      await sleep(20)
      run = await ws.getRun(runId)
    }
    assert.equal(run?.status, 'failed')
    assert.match(run?.error?.message ?? '', /require a sessionStore/)

    await sleep(100)
    const inspected = await queueService.inspect('pikku-workflow-orchestrator')
    assert.equal(inspected.recent.length, 1)
    assert.equal(inspected.recent[0]!.status, 'completed')
    assert.equal(inspected.recent[0]!.attemptsMade, 1)
  })
})
