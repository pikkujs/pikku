import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { PikkuWorkflowDoClient } from '../../src/workflow-do/pikku-workflow-do-client.js'

describe('PikkuWorkflowDoClient', () => {
  test('a method it does not support rejects instead of throwing at once', async () => {
    const client = new PikkuWorkflowDoClient({} as never)
    const reason = await client.getStepState('run', 'step').catch((e) => e)
    assert.match(reason.message, /getStepState: not supported/)
    await assert.rejects(
      async () => client.updateRunStatus('run', 'completed'),
      /updateRunStatus: not supported/
    )
    await assert.rejects(
      client.runToCompletion('flow', {}, undefined),
      /runToCompletion: not supported/
    )
  })
})
