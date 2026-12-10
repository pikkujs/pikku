import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { InMemoryWorkflowService } from '../../../src/wirings/workflow/in-memory-workflow-service.js'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'

const silentLogger = { error() {}, info() {}, warn() {}, debug() {} }

const registerFlow = (body: (...args: any[]) => Promise<unknown>) => {
  pikkuState(null, 'workflows', 'meta', {
    flow: {
      name: 'flow',
      pikkuFuncId: 'flow',
      source: 'dsl',
      graphHash: 'flow-hash',
    },
  } as any)
  pikkuState(null, 'workflows', 'registrations').set('flow', {
    name: 'flow',
    func: body,
  } as any)
  pikkuState(null, 'function', 'meta', {
    flow: {
      pikkuFuncId: 'flow',
      inputSchemaName: null,
      outputSchemaName: null,
      sessionless: true,
    },
  } as any)
  pikkuState(null, 'function', 'functions').set('flow', { func: body } as any)
}

/**
 * A pass that died after a step's error was written and before its retry
 * attempt was: the attempt is `failed` with attempts left.
 */
const runWithAttemptLeftFailed = async (
  body: (...args: any[]) => Promise<unknown>,
  rpcName: string | null
) => {
  registerFlow(body)
  const service = new InMemoryWorkflowService()
  const runId = await service.createRun('flow', {}, false, 'flow-hash', {
    type: 'test',
  })
  const step = await service.insertStepState(
    runId,
    'Flaky',
    rpcName,
    {},
    { retries: 2 }
  )
  await service.setStepRunning(step.stepId)
  await service.setStepError(step.stepId, new Error('first attempt failed'))
  return { service, runId }
}

describe('a pass that died between a step error and its retry write', () => {
  beforeEach(() => {
    resetPikkuState()
    pikkuState(null, 'package', 'singletonServices', {
      logger: silentLogger,
      queueService: { add: async () => 'job' },
    } as any)
  })

  test('replay takes back an rpc step that has attempts left, rather than failing the run', async () => {
    const { service, runId } = await runWithAttemptLeftFailed(
      async (_services, _data, wire) =>
        wire.workflow.do('Flaky', 'flakyRpc', {}, { retries: 2 }),
      'flakyRpc'
    )
    const calls: string[] = []
    const rpc = {
      rpcWithWire: async (name: string) => {
        calls.push(name)
        return 'recovered'
      },
    }

    await service.runWorkflowJob(runId, rpc as any)

    assert.equal((await service.getRun(runId))?.status, 'completed')
    assert.deepEqual(calls, ['flakyRpc'])
    const step = await service.getStepState(runId, 'Flaky')
    assert.equal(step.attemptCount, 2, 'the retry is a second attempt')
    assert.equal(step.status, 'succeeded')
  })

  test('replay takes back an inline function step that has attempts left as a new attempt', async () => {
    let ran = 0
    const { service, runId } = await runWithAttemptLeftFailed(
      async (_services, _data, wire) =>
        wire.workflow.do(
          'Flaky',
          async () => {
            ran++
            return 'recovered'
          },
          { retries: 2 }
        ),
      null
    )

    await service.runWorkflowJob(runId, {} as any)

    assert.equal((await service.getRun(runId))?.status, 'completed')
    assert.equal(ran, 1)
    const step = await service.getStepState(runId, 'Flaky')
    assert.equal(step.attemptCount, 2, 'the retry is a second attempt')
    assert.equal(step.status, 'succeeded')
  })

  test('a step with no attempts left stays failed, and fails the run', async () => {
    registerFlow(async (_services, _data, wire) =>
      wire.workflow.do('Flaky', 'flakyRpc', {}, { retries: 0 })
    )
    const service = new InMemoryWorkflowService()
    const runId = await service.createRun('flow', {}, false, 'flow-hash', {
      type: 'test',
    })
    const step = await service.insertStepState(
      runId,
      'Flaky',
      'flakyRpc',
      {},
      { retries: 0 }
    )
    await service.setStepRunning(step.stepId)
    await service.setStepError(step.stepId, new Error('only attempt failed'))
    const rpc = {
      rpcWithWire: async () => {
        throw new Error('must not run again')
      },
    }

    await service.runWorkflowJob(runId, rpc as any).catch(() => {})

    assert.equal((await service.getRun(runId))?.status, 'failed')
  })
})
