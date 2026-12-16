import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { InMemoryWorkflowService } from '../../../src/wirings/workflow/in-memory-workflow-service.js'
import { QueuedWorkflowHarness } from '../../support/queued-workflow-harness.js'

/**
 * A parent that starts one child run per reference at once, on a durable queue,
 * and plans only when every child has ended. A worker that dies while gathering
 * one reference leaves its job unacked, and the queue delivers it again: the
 * reference is gathered on that delivery, the ones already gathered are not
 * gathered again, and the plan is made from all of them.
 */
let h: QueuedWorkflowHarness
let gathered: string[]

beforeEach(() => {
  h = new QueuedWorkflowHarness(new InMemoryWorkflowService())
  gathered = []
  h.register('gatherOne', {
    forward: async ({ id }: { id: string }) => {
      gathered.push(id)
      return { id }
    },
  })
  h.register('planFrom', {
    forward: async ({ from }: { from: { id: string }[] }) => ({
      plannedFrom: from.map((g) => g.id),
      gatheredBefore: [...gathered],
    }),
  })
  h.defineDsl('gatherReference', (workflow, data) =>
    workflow.do('Gather', 'gatherOne', data, { retries: 2 })
  )
  h.defineDsl('intake', async (workflow, { ids }) => {
    const from = await Promise.all(
      ids.map((id: string) =>
        workflow.do(`gather:${id}`, 'gatherReference', { id })
      )
    )
    return workflow.do('Plan', 'planFrom', { from })
  })
})

/** Holds back the first delivery of `id`'s gather job, as a worker that died before acking it. */
const workerDiesOn = (id: string) => {
  let held: (typeof h.queue)[number] | undefined
  h.dropWhen = (job) => {
    if (held || job.data.stepName !== 'Gather' || job.data.data?.id !== id)
      return false
    held = { ...job }
    return true
  }
  return {
    get held() {
      return held
    },
    /** The queue's redelivery after `ack_wait`. */
    redeliver: async () => {
      assert.ok(held, `no gather job for ${id} was delivered`)
      h.dropWhen = undefined
      h.queue.push(held)
      await h.pump()
    },
  }
}

describe('parallel child runs on a durable queue', () => {
  test('every reference is gathered once, then the plan is made from all of them', async () => {
    const id = await h.start('intake', { ids: ['a', 'b', 'c'] })
    const run = await h.run(id)

    assert.equal(run.status, 'completed', run.error?.message)
    assert.deepEqual(gathered.sort(), ['a', 'b', 'c'])
    assert.deepEqual((run.output as any).plannedFrom, ['a', 'b', 'c'])
    assert.deepEqual(
      [...(run.output as any).gatheredBefore].sort(),
      ['a', 'b', 'c'],
      'the plan was made before every reference was gathered'
    )
  })

  test('a worker that dies before gathering b: the redelivery gathers it, a and c are not gathered again', async () => {
    const crash = workerDiesOn('b')
    const id = await h.start('intake', { ids: ['a', 'b', 'c'] })

    assert.ok(crash.held)
    assert.equal((await h.run(id)).status, 'running', 'the plan ran without b')
    assert.equal(
      (await h.ws.getStepState(id, 'Plan').catch(() => undefined))?.status,
      undefined,
      'the plan step exists before b was gathered'
    )

    await crash.redeliver()
    const run = await h.run(id)
    assert.equal(run.status, 'completed', run.error?.message)
    assert.deepEqual(
      gathered.sort(),
      ['a', 'b', 'c'],
      'a reference was gathered twice'
    )
    assert.deepEqual((run.output as any).plannedFrom, ['a', 'b', 'c'])
  })

  test('a worker that dies while gathering b (its step left running): the redelivery still gathers it', async () => {
    const crash = workerDiesOn('b')
    const id = await h.start('intake', { ids: ['a', 'b', 'c'] })
    const child = crash.held!.data.runId as string
    const step = await h.ws.getStepState(child, 'Gather')
    await h.ws.setStepRunning(step.stepId)
    // The dead worker stops renewing its lease, so by the time the queue delivers the job again the lease has run out.
    await h.ws.refreshStepLease(step.stepId, -1_000, 1)

    await crash.redeliver()
    const run = await h.run(id)
    assert.equal(run.status, 'completed', run.error?.message)
    assert.deepEqual(gathered.sort(), ['a', 'b', 'c'])
    assert.deepEqual((run.output as any).plannedFrom, ['a', 'b', 'c'])
  })
})
