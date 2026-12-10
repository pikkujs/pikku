import { beforeEach, describe, mock, test } from 'node:test'
import assert from 'node:assert/strict'

import { InMemoryWorkflowService } from '../../../src/wirings/workflow/in-memory-workflow-service.js'
import { tellParentOfSettledChild } from '../../../src/wirings/workflow/workflow-child-recovery.js'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'

const silentLogger = { error() {}, info() {}, warn() {}, debug() {} }

/**
 * A parent step waiting on a child run, as it is left when the process dies
 * after the child settled and before the parent step was told.
 */
const parentWaitingOnChild = async (
  service: InMemoryWorkflowService,
  settle: (childRunId: string) => Promise<void>
) => {
  const parentRunId = await service.createRun('parent', {}, false, 'h', {
    type: 'test',
  })
  await service.updateRunStatus(parentRunId, 'running')
  const step = await service.insertStepState(
    parentRunId,
    'Child',
    'childFlow',
    {}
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
  return { parentRunId, childRunId, stepId: step.stepId }
}

describe('a parent step whose child settled without telling it', () => {
  let service: InMemoryWorkflowService
  let resumed: string[]

  beforeEach(() => {
    resetPikkuState()
    pikkuState(null, 'package', 'singletonServices', {
      logger: silentLogger,
    } as any)
    service = new InMemoryWorkflowService()
    resumed = []
    mock.method(service, 'resumeWorkflow', async (runId: string) => {
      resumed.push(runId)
    })
  })

  test('recovery gives the step the child result and resumes the parent', async () => {
    const { parentRunId } = await parentWaitingOnChild(service, (childRunId) =>
      service.updateRunStatus(childRunId, 'completed', { answer: 42 })
    )

    await service.recoverWorkflows({ startup: true })

    const step = await service.getStepState(parentRunId, 'Child')
    assert.equal(step.status, 'succeeded')
    assert.deepEqual(step.result, { answer: 42 })
    assert.deepEqual(resumed, [parentRunId])
  })

  test('a child that failed fails the step', async () => {
    const { parentRunId } = await parentWaitingOnChild(service, (childRunId) =>
      service.updateRunStatus(childRunId, 'failed', undefined, {
        message: 'child blew up',
        stack: '',
      })
    )

    await service.recoverWorkflows({ startup: true })

    const step = await service.getStepState(parentRunId, 'Child')
    assert.equal(step.status, 'failed')
    assert.equal(step.error?.message, 'child blew up')
    assert.deepEqual(resumed, [parentRunId])
  })

  test('a child that is still running leaves the step alone', async () => {
    const { parentRunId } = await parentWaitingOnChild(service, async () => {})

    await service.recoverWorkflows({ startup: true })

    assert.equal(
      (await service.getStepState(parentRunId, 'Child')).status,
      'running'
    )
    assert.deepEqual(resumed, [])
  })

  test('a step that has moved on to another child is not given this one’s result', async () => {
    const { parentRunId, stepId } = await parentWaitingOnChild(
      service,
      (childRunId) =>
        service.updateRunStatus(childRunId, 'completed', { stale: true })
    )
    await service.setStepChildRunId(stepId, 'a-newer-attempts-child')

    await service.recoverWorkflows({ startup: true })

    assert.equal(
      (await service.getStepState(parentRunId, 'Child')).status,
      'running'
    )
    assert.deepEqual(resumed, [])
  })
  test('a sweep that read an earlier attempt’s child does not settle the step the new attempt waits on', async () => {
    const { parentRunId, childRunId, stepId } = await parentWaitingOnChild(
      service,
      (childRunId) =>
        service.updateRunStatus(childRunId, 'completed', { stale: true })
    )
    await service.setStepChildRunId(stepId, 'a-newer-attempts-child')

    const settled = await tellParentOfSettledChild(service, {
      runId: parentRunId,
      stepName: 'Child',
      childRunId,
    })

    assert.equal(settled, false)
    const step = await service.getStepState(parentRunId, 'Child')
    assert.equal(step.status, 'running')
    assert.equal(step.result, undefined)
  })
})
