import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { QueuedWorkflowHarness } from '../../support/queued-workflow-harness.js'
import { InMemoryWorkflowService } from '../../../src/wirings/workflow/in-memory-workflow-service.js'

let h: QueuedWorkflowHarness
let runs: number

beforeEach(() => {
  h = new QueuedWorkflowHarness(new InMemoryWorkflowService())
  runs = 0
})

/**
 * What a process killed mid-step leaves behind: the run orchestrated by a
 * queue, and its step `running` with no lease, because an inline step took none.
 */
const killedMidStep = async (
  shape: 'graph' | 'body',
  stepOptions: { retries: number }
) => {
  h.register('Commit', {
    queued: false,
    forward: async () => {
      runs++
      return { done: true }
    },
  })
  if (shape === 'graph') {
    h.defineGraph('flow', 'Commit', {
      Commit: { retries: stepOptions.retries },
    })
  } else {
    h.defineDsl('flow', async (workflow) =>
      workflow.do('Commit', 'Commit', {}, stepOptions)
    )
  }
  h.dropWhen = () => true
  const runId = await h.start('flow')
  h.dropWhen = undefined
  await h.ws.insertStepState(runId, 'Commit', 'Commit', {}, stepOptions)
  const step = await h.ws.getStepState(runId, 'Commit')
  await h.ws.setStepRunning(step.stepId)
  return runId
}

for (const shape of ['graph', 'body'] as const) {
  describe(`a ${shape} step left running by a dead process`, () => {
    test('runs again on the resumed orchestration and the run completes', async () => {
      const runId = await killedMidStep(shape, { retries: 1 })

      await h.ws.resumeWorkflow(runId)
      await h.pump()

      assert.equal(runs, 1)
      assert.equal((await h.run(runId)).status, 'completed')
      const step = await h.ws.getStepState(runId, 'Commit')
      assert.equal(step.status, 'succeeded')
      assert.equal(step.attemptCount, 2, 'taken back as a counted attempt')
    })

    test('with no attempts left it fails with the lease-expired error', async () => {
      const runId = await killedMidStep(shape, { retries: 0 })

      await h.ws.resumeWorkflow(runId)
      await h.pump()

      assert.equal(runs, 0)
      assert.equal((await h.run(runId)).status, 'failed')
      const step = await h.ws.getStepState(runId, 'Commit')
      assert.equal(step.status, 'failed')
      assert.match(step.error?.message ?? '', /lost its worker/)
    })
  })
}
