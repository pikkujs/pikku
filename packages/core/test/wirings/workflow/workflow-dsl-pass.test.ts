import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { QueuedWorkflowHarness } from '../../support/queued-workflow-harness.js'
import { InMemoryWorkflowService } from '../../../src/wirings/workflow/in-memory-workflow-service.js'
import { WorkflowCancelledException } from '../../../src/wirings/workflow/workflow-errors.js'
import type { WorkflowRun, WorkflowStatus } from '../../../src/wirings/workflow/workflow.types.js'
import type { SerializedError } from '../../../src/errors/serialized-error.js'

/** Lets another writer decide a run just ahead of its pass's own cancel. */
class OutrunWorkflowService extends InMemoryWorkflowService {
  winner?: (runId: string) => Promise<unknown>
  /** The runs whose parent was told, by the pass itself or by an unwind. */
  readonly toldByPass: string[] = []
  readonly told: string[] = []

  override async transitionRunStatus(
    id: string,
    from: readonly WorkflowStatus[],
    status: WorkflowStatus,
    output?: unknown,
    error?: SerializedError
  ) {
    const winner = this.winner
    if (winner && status === 'cancelling') {
      this.winner = undefined
      await winner(id)
    }
    return super.transitionRunStatus(id, from, status, output, error)
  }

  protected override onChildWorkflowFailed(
    childRun: WorkflowRun,
    error: Error
  ) {
    this.told.push(childRun.id)
    if (error instanceof WorkflowCancelledException) {
      this.toldByPass.push(childRun.id)
    }
    return super.onChildWorkflowFailed(childRun, error)
  }
}

let h: QueuedWorkflowHarness
let ws: OutrunWorkflowService

beforeEach(() => {
  ws = new OutrunWorkflowService()
  h = new QueuedWorkflowHarness(ws)
  h.defineDsl('child', async () => {
    throw new WorkflowCancelledException('child', 'the body gave up')
  })
  h.defineDsl('parent', async (workflow) => workflow.do('child', 'child', {}))
})

const runWithWinner = async (
  winner: (runId: string) => Promise<unknown>
): Promise<string> => {
  let childId!: string
  ws.winner = async (runId) => {
    childId = runId
    await winner(runId)
  }
  await h.start('parent')
  assert.equal(ws.winner, undefined, 'the child never cancelled itself')
  return childId
}

describe('a pass whose own cancel is refused', () => {
  for (const status of ['compensating', 'completed'] as const) {
    test(`leaves the parent to whoever moved the run to ${status}`, async () => {
      const childId = await runWithWinner((runId) =>
        ws.transitionRunStatus(runId, ['running'], status)
      )

      assert.equal(ws.toldByPass.includes(childId), false)
    })
  }

  test('has the parent told once when another writer cancelled the run', async () => {
    const childId = await runWithWinner((runId) =>
      ws.cancelRun(runId, h.rpc as never)
    )

    assert.equal((await h.run(childId)).status, 'cancelled')
    assert.equal(ws.told.filter((id) => id === childId).length, 1)
  })
})
