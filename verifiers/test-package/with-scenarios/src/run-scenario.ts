import { test } from 'node:test'
import * as assert from 'node:assert/strict'
import { createScenarioRunner } from '@pikku/test/scenario'
import { rpcService } from '@pikku/core/rpc'
import '../.pikku/pikku-bootstrap.gen.js'
import '../.pikku/pikku-bootstrap-scenarios.gen.js'
import { createConfig, createSingletonServices } from './services.js'

test('createScenarioRunner from @pikku/test/scenario runs a generated scenario to green', async () => {
  const { workflowService } = createScenarioRunner()
  const singletonServices = await createSingletonServices(
    await createConfig(),
    { workflowService }
  )
  const rpc = rpcService.getContextRPCService(
    singletonServices as any,
    {},
    false
  )

  const { runId } = await workflowService.startWorkflow(
    'greetingScenario',
    { name: 'Ada' },
    { type: 'test' },
    rpc
  )
  const run = await workflowService.getRun(runId)
  assert.equal(run?.status, 'completed', `run failed: ${run?.error}`)
  assert.deepEqual(run?.output, { text: 'Hello Ada' })
})
