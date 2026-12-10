import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { InMemoryWorkflowService } from '../../../src/wirings/workflow/in-memory-workflow-service.js'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'

const silentLogger = { error() {}, info() {}, warn() {}, debug() {} }

const registerParent = () => {
  const body = async (_services: unknown, _data: unknown, wire: any) =>
    wire.workflow.do('Child', 'childFlow', {}, { retries: 0 })
  pikkuState(null, 'workflows', 'meta', {
    parent: {
      name: 'parent',
      pikkuFuncId: 'parent',
      source: 'dsl',
      graphHash: 'parent-hash',
    },
  } as any)
  pikkuState(null, 'workflows', 'registrations').set('parent', {
    name: 'parent',
    func: body,
  } as any)
  pikkuState(null, 'function', 'meta', {
    parent: {
      pikkuFuncId: 'parent',
      inputSchemaName: null,
      outputSchemaName: null,
      sessionless: true,
    },
  } as any)
  pikkuState(null, 'function', 'functions').set('parent', {
    func: body,
  } as any)
}

/**
 * A parent whose step is `running` on a sub-workflow, as it is left when the
 * process dies after the sub-workflow settled and before the step was told.
 */
const parentWaitingOnSubWorkflow = async (
  service: InMemoryWorkflowService,
  settle: (childRunId: string) => Promise<void>
) => {
  const parentRunId = await service.createRun(
    'parent',
    {},
    false,
    'parent-hash',
    { type: 'test' }
  )
  await service.updateRunStatus(parentRunId, 'running')
  const step = await service.insertStepState(
    parentRunId,
    'Child',
    'childFlow',
    {},
    { retries: 0 }
  )
  await service.setStepRunning(step.stepId)
  const childRunId = await service.createRun('childFlow', {}, false, 'h', {
    type: 'workflow',
    id: 'childFlow',
    parentRunId,
    parentStepId: step.stepId,
  })
  await service.setStepChildRunId(step.stepId, childRunId)
  await settle(childRunId)
  return { parentRunId, childRunId }
}

describe('replaying a parent whose sub-workflow already settled', () => {
  let service: InMemoryWorkflowService
  let invoked: string[]
  const rpc = {
    rpcWithWire: async (name: string) => {
      invoked.push(name)
      return 'must not run'
    },
  }

  beforeEach(() => {
    resetPikkuState()
    pikkuState(null, 'package', 'singletonServices', {
      logger: silentLogger,
      queueService: { add: async () => 'job' },
    } as any)
    registerParent()
    service = new InMemoryWorkflowService()
    invoked = []
  })

  test('the step takes the sub-workflow result, and no second one is started', async () => {
    const { parentRunId } = await parentWaitingOnSubWorkflow(
      service,
      (childRunId) =>
        service.updateRunStatus(childRunId, 'completed', { answer: 42 })
    )

    await service.runWorkflowJob(parentRunId, rpc as any)

    assert.equal((await service.getRun(parentRunId))?.status, 'completed')
    assert.deepEqual((await service.getRun(parentRunId))?.output, {
      answer: 42,
    })
    assert.equal(
      (await service.listRuns()).length,
      2,
      'replay started another sub-workflow instead of reading the finished one'
    )
    assert.deepEqual(invoked, [])
  })

  test('a sub-workflow that failed fails the step with its message', async () => {
    const { parentRunId } = await parentWaitingOnSubWorkflow(
      service,
      (childRunId) =>
        service.updateRunStatus(childRunId, 'failed', undefined, {
          message: 'sub-workflow blew up',
          stack: '',
        })
    )

    await service.runWorkflowJob(parentRunId, rpc as any).catch(() => {})

    const step = await service.getStepState(parentRunId, 'Child')
    assert.equal(step.status, 'failed')
    assert.equal(step.error?.message, 'sub-workflow blew up')
    assert.equal((await service.listRuns()).length, 2)
    assert.deepEqual(invoked, [])
  })

  test('a sub-workflow still running leaves the step as it was', async () => {
    const { parentRunId } = await parentWaitingOnSubWorkflow(
      service,
      async () => {}
    )

    await service.runWorkflowJob(parentRunId, rpc as any).catch(() => {})

    assert.equal(
      (await service.getStepState(parentRunId, 'Child')).result,
      undefined
    )
    assert.notEqual((await service.getRun(parentRunId))?.status, 'completed')
  })

  test('a sub-workflow still running is waited for, not started or dispatched again', async () => {
    const queued: unknown[] = []
    pikkuState(null, 'package', 'singletonServices', {
      logger: silentLogger,
      queueService: {
        add: async (...args: unknown[]) => {
          queued.push(args)
          return 'job'
        },
      },
    } as any)
    const { parentRunId, childRunId } = await parentWaitingOnSubWorkflow(
      service,
      async () => {}
    )

    await service.runWorkflowJob(parentRunId, rpc as any).catch(() => {})

    const step = await service.getStepState(parentRunId, 'Child')
    assert.equal(step.status, 'running', 'the step was re-armed')
    assert.equal(step.childRunId, childRunId)
    assert.deepEqual(queued, [], 'the step was dispatched again')
    assert.equal((await service.listRuns()).length, 2)
    assert.deepEqual(invoked, [])
  })
})
