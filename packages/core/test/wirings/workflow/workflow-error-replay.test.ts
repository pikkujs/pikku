import { test } from 'node:test'
import assert from 'node:assert/strict'

import { InMemoryWorkflowService } from '../../../src/wirings/workflow/in-memory-workflow-service.js'
import { QueuedWorkflowHarness } from '../../support/queued-workflow-harness.js'

test('a catch sees the same error fields before and after a queued step wakes the run', async () => {
  const harness = new QueuedWorkflowHarness(new InMemoryWorkflowService())
  const refusal = {
    name: 'Conflict',
    message: 'busy',
    code: 'BUSY',
    status: 409,
  }
  harness.register('reserve', {
    queued: false,
    forward: () => {
      throw Object.assign(new Error(), refusal, { extra: 'private' })
    },
  })
  harness.register('notify', harness.ok())
  const caught: unknown[] = []
  harness.defineDsl('flow', async (workflow) => {
    try {
      await workflow.do('Reserve', 'reserve', {}, { retries: 0 })
    } catch (error) {
      const { name, message, code, status } = error as Error & {
        code?: string
        status?: number
      }
      caught.push({ name, message, code, status })
    }
    await workflow.do('Notify', 'notify', {})
  })
  const id = await harness.start('flow')
  assert.equal((await harness.run(id)).status, 'completed')
  assert.deepEqual(caught, [refusal, refusal])
  const step = await harness.ws.getStepState(id, 'Reserve')
  assert.ok(step.error && !('extra' in step.error))
})
