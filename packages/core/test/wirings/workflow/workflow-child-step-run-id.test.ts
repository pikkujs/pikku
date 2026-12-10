import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { InMemoryWorkflowService } from '../../../src/wirings/workflow/in-memory-workflow-service.js'
import { childRunIdForStep } from '../../../src/wirings/workflow/workflow-child-run-id.js'
import { startQueuedChildStep } from '../../../src/wirings/workflow/workflow-child-step.js'
import { ChildWorkflowStartedException } from '../../../src/wirings/workflow/graph/graph-runner.js'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'

const silentLogger = { error() {}, info() {}, warn() {}, debug() {} }

describe('the run id of a step’s sub-workflow', () => {
  let service: InMemoryWorkflowService
  let parentRunId: string
  let stepId: string

  const makeChild = async (id: string, status?: 'completed' | 'failed') => {
    await service.createRun(
      'childFlow',
      {},
      false,
      'h',
      { type: 'test' },
      {
        runId: id,
      }
    )
    if (status) {
      await service.updateRunStatus(
        id,
        status,
        status === 'completed' ? 'ok' : undefined,
        status === 'failed' ? { message: 'boom', stack: '' } : undefined
      )
    }
  }

  beforeEach(async () => {
    resetPikkuState()
    pikkuState(null, 'package', 'singletonServices', {
      logger: silentLogger,
      queueService: { add: async () => 'job' },
    } as any)
    service = new InMemoryWorkflowService()
    parentRunId = await service.createRun('parent', {}, false, 'p', {
      type: 'test',
    })
    stepId = (
      await service.insertStepState(
        parentRunId,
        'Child',
        'childFlow',
        {},
        {
          retries: 1,
        }
      )
    ).stepId
  })

  const key = () => `${parentRunId}~Child~child`

  test('is the same every time it is asked, so a repeated start finds the first', async () => {
    const first = await childRunIdForStep(service, parentRunId, stepId)
    const again = await childRunIdForStep(service, parentRunId, stepId)
    assert.equal(first, again)
    assert.equal(first, `${key()}~1`)
  })

  test('a sub-workflow that is running is reused', async () => {
    await makeChild(`${key()}~1`)
    assert.equal(
      await childRunIdForStep(service, parentRunId, stepId),
      `${key()}~1`
    )
  })

  test('a sub-workflow that completed is reused', async () => {
    await makeChild(`${key()}~1`, 'completed')
    assert.equal(
      await childRunIdForStep(service, parentRunId, stepId),
      `${key()}~1`
    )
  })

  test('a sub-workflow that failed gets a new one for the next attempt', async () => {
    await makeChild(`${key()}~1`, 'failed')
    assert.equal(
      await childRunIdForStep(service, parentRunId, stepId),
      `${key()}~2`
    )
  })

  test('only the latest attempt decides', async () => {
    await makeChild(`${key()}~1`, 'failed')
    await makeChild(`${key()}~2`)
    assert.equal(
      await childRunIdForStep(service, parentRunId, stepId),
      `${key()}~2`
    )
  })

  test('a start cut off before the link was recorded adopts the sub-workflow it made', async () => {
    // The first start created the sub-workflow and died before recording it.
    await makeChild(`${key()}~1`)
    const api = {
      startWorkflow: (...args: Parameters<typeof service.startWorkflow>) =>
        service.startWorkflow(...args),
      setStepChildRunId: (...args: [string, string]) =>
        service.setStepChildRunId(...args),
      getRun: (id: string) => service.getRun(id),
      getRunSteps: (id: string) => service.getRunSteps(id),
    }

    await assert.rejects(
      startQueuedChildStep(
        api as any,
        parentRunId,
        stepId,
        'childFlow',
        {},
        {} as any,
        undefined
      ),
      (error: unknown) => error instanceof ChildWorkflowStartedException
    )

    assert.equal(
      (await service.getStepState(parentRunId, 'Child')).childRunId,
      `${key()}~1`
    )
    assert.equal(
      (await service.listRuns()).filter((r) => r.workflow === 'childFlow')
        .length,
      1,
      'a second sub-workflow was started'
    )
  })

  test('has no colon, which stores read as the end of the run id', async () => {
    const id = await childRunIdForStep(service, parentRunId, stepId)
    assert.equal(id.includes(':'), false)
  })

  test('a step of the sub-workflow that is retried keeps its history under the sub-workflow', async () => {
    const childId = await childRunIdForStep(service, parentRunId, stepId)
    await makeChild(childId)
    const step = await service.insertStepState(
      childId,
      'Work',
      'work',
      {},
      {
        retries: 1,
      }
    )
    await service.setStepError(step.stepId, new Error('first try'))
    await service.createRetryAttempt(step.stepId, 'pending')

    const history = await service.getRunHistory(childId)
    assert.equal(
      history.filter((h) => h.stepName === 'Work').length >= 2,
      true,
      'the retry was recorded against another run'
    )
    assert.equal(
      (await service.getRunHistory(parentRunId)).some(
        (h) => h.stepName === 'Work'
      ),
      false
    )
  })
})
