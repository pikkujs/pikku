import { after, before, beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { QueuedWorkflowHarness } from '../../support/queued-workflow-harness.js'
import { InMemoryWorkflowService } from '../../../src/wirings/workflow/in-memory-workflow-service.js'
import { DEADLINE_RUN_READ_MS } from '../../../src/wirings/workflow/workflow-constants.js'
import {
  WorkflowApprovalResolvedError,
  WorkflowStepTimeoutError,
} from '../../../src/wirings/workflow/workflow-errors.js'
import { approvalStepNameFor } from '../../../src/wirings/workflow/workflow-approval.js'
import { fastLeaseRenewals } from './workflow-lease-helpers.test.js'
import { runWithStepDeadline } from '../../../src/wirings/workflow/workflow-step-signal.js'
import type { WorkflowRun, WorkflowStatus } from '../../../src/wirings/workflow/workflow.types.js'

const LIMIT = { timeout: 5_000 }

let restoreTimers: () => void
before(() => {
  restoreTimers = fastLeaseRenewals([DEADLINE_RUN_READ_MS])
})
after(() => restoreTimers())

describe('a step deadline reading its run', () => {
  const deadline = (
    readRun: () => Promise<WorkflowRun | null>,
    work: () => Promise<unknown>
  ) =>
    runWithStepDeadline(
      {
        runId: 'r',
        stepName: 's',
        timeout: 5,
        attempt: undefined,
        readRun,
      },
      work
    )

  const hung = () => new Promise<never>(() => {})
  const reads =
    (status: WorkflowStatus, code = 'WORKFLOW_CANCELLED') =>
    async () =>
      ({ status, error: { code } }) as WorkflowRun

  test('times out when the read never answers', LIMIT, async () => {
    const keepAlive = setInterval(() => {}, 1_000)
    try {
      await assert.rejects(deadline(hung, hung), WorkflowStepTimeoutError)
    } finally {
      clearInterval(keepAlive)
    }
  })

  for (const status of [
    'cancelled',
    'compensating',
    'compensated',
    'compensation_failed',
  ] as const) {
    test(`times out on a ${status} run`, LIMIT, async () => {
      const keepAlive = setInterval(() => {}, 1_000)
      try {
        await assert.rejects(
          deadline(reads(status), hung),
          WorkflowStepTimeoutError
        )
      } finally {
        clearInterval(keepAlive)
      }
    })
  }

  test('waits for the function of a cancelling run', LIMIT, async () => {
    const result = await deadline(
      reads('cancelling'),
      () => new Promise((resolve) => setTimeout(() => resolve('late'), 40))
    )

    assert.equal(result, 'late')
  })
})

let ws: InMemoryWorkflowService
let h: QueuedWorkflowHarness

const useService = (service: InMemoryWorkflowService) => {
  ws = service
  h = new QueuedWorkflowHarness(service)
}

beforeEach(() => useService(new InMemoryWorkflowService()))

const runIn = async (status: WorkflowStatus) => {
  const runId = await ws.createRun('flow', {}, false, 'hash', { type: 'test' })
  if (status === 'compensated' || status === 'compensation_failed') {
    await ws.transitionRunStatus(runId, ['running'], 'compensating')
    await ws.transitionRunStatus(runId, ['compensating'], status)
  } else {
    await ws.transitionRunStatus(runId, ['running'], status)
  }
  return runId
}

describe('an approval decision for a run closed to steps', () => {
  for (const status of [
    'cancelling',
    'cancelled',
    'compensating',
    'compensated',
    'compensation_failed',
  ] as const) {
    for (const reached of [true, false]) {
      test(
        `is refused when the run is ${status} and the gate was ${reached ? '' : 'not '}reached`,
        LIMIT,
        async () => {
          const runId = await runIn(status)
          if (reached) {
            const gate = await ws.insertStepState(
              runId,
              approvalStepNameFor('ok?'),
              'pikkuWorkflowApproval',
              {}
            )
            await ws.setStepRunning(gate.stepId)
          }

          await assert.rejects(
            ws.approveStep(runId, 'ok?', { yes: true }),
            WorkflowApprovalResolvedError
          )
          assert.deepEqual(await ws.getRunState(runId), {})
          assert.deepEqual(h.queue, [])
        }
      )
    }
  }

  test('is recorded while the run is suspended', LIMIT, async () => {
    const runId = await runIn('suspended')

    await ws.approveStep(runId, 'ok?', { yes: true })

    assert.equal(Object.keys(await ws.getRunState(runId)).length, 1)
  })
})

describe('a cancel whose drive threw', () => {
  class FailingNotice extends InMemoryWorkflowService {
    protected override async onChildWorkflowFailed(): Promise<void> {
      throw new Error('parent unreachable')
    }
  }

  test('answers with the status the run reached', LIMIT, async () => {
    useService(new FailingNotice())
    const runId = await ws.createRun('flow', {}, false, 'hash', {
      type: 'test',
    })

    assert.equal(await ws.cancelRun(runId, h.rpc as never), 'cancelled')
  })

  test('answers cancelling when the run cannot be read', LIMIT, async () => {
    class Unreadable extends FailingNotice {
      private broken = false
      protected override async onChildWorkflowFailed(): Promise<void> {
        this.broken = true
        throw new Error('parent unreachable')
      }
      override async getRun(id: string) {
        if (this.broken) throw new Error('store unreachable')
        return super.getRun(id)
      }
    }
    useService(new Unreadable())
    const runId = await ws.createRun('flow', {}, false, 'hash', {
      type: 'test',
    })

    assert.equal(await ws.cancelRun(runId, h.rpc as never), 'cancelling')
  })
})
