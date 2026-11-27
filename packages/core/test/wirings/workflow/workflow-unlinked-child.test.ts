import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { QueuedWorkflowHarness } from '../../support/queued-workflow-harness.js'
import { getSingletonServices } from '../../../src/pikku-state.js'
import { InMemoryWorkflowService } from '../../../src/wirings/workflow/in-memory-workflow-service.js'
import { LeasedWorkflowService } from './workflow-lease-helpers.test.js'

const LIMIT = { timeout: 20_000 }

let ws: InMemoryWorkflowService
let h: QueuedWorkflowHarness
let log: string[]
let errors: string[]

const useService = (service: InMemoryWorkflowService) => {
  ws = service
  h = new QueuedWorkflowHarness(service)
  errors = []
  getSingletonServices().logger.error = ((...args: unknown[]) => {
    errors.push(args.map(String).join(' '))
  }) as never
  log = []
  for (const name of ['work', 'inner']) {
    h.register(name, {
      forward: async () => {
        log.push(`do:${name}`)
        return {}
      },
      compensate: async () => {
        log.push(`undo:${name}`)
      },
      queued: false,
    })
  }
  h.defineDsl('child', async (wf) => wf.do('I', 'inner', {}))
  h.defineDsl('parent', async (wf) => {
    await wf.do('work', 'work', {})
    return wf.do('kid', 'child', {})
  })
}

beforeEach(() => useService(new InMemoryWorkflowService()))

/** A parent whose pass died with `kid` running and no child linked to it. */
const deadParent = async () => {
  const runId = await ws.createRun('parent', {}, true, 'parent-hash', {
    type: 'test',
  })
  const work = await ws.insertStepState(runId, 'work', 'work', {}, {})
  await ws.setStepRunning(work.stepId, 1)
  await ws.setStepResult(work.stepId, {}, 1)
  const kid = await ws.insertStepState(runId, 'kid', 'child', {}, {})
  await ws.setStepRunning(kid.stepId, 1)
  return { runId, kid }
}

const createChild = (parentRunId: string, parentStepId: string) =>
  ws.createRun('child', {}, true, 'child-hash', {
    type: 'workflow',
    id: 'child',
    parentRunId,
    parentStepId,
  })

const status = async (runId: string) => (await ws.getRun(runId))!.status

const settle = async (runId: string) => {
  for (let i = 0; i < 3; i++) {
    await h.pump()
    await ws.recoverWorkflows({ stalledAfterMs: -1_000 })
  }
  return status(runId)
}

for (const store of ['in-memory', 'leased'] as const) {
  describe(`an unlinked child step of a dead pass (${store})`, () => {
    beforeEach(() => {
      if (store === 'leased') useService(new LeasedWorkflowService())
    })

    test(
      'with no child is failed lease_expired by a cancel',
      LIMIT,
      async () => {
        const { runId } = await deadParent()

        await ws.cancelRun(runId, h.rpc as never)

        assert.equal(await settle(runId), 'compensated')
        const kid = await ws.getStepState(runId, 'kid')
        assert.equal(kid.status, 'failed')
        assert.match(kid.error!.message!, /lost its worker/)
        assert.deepEqual(log, ['undo:work'])
      }
    )

    test(
      'links the unstarted child it finds and cancels it',
      LIMIT,
      async () => {
        const { runId, kid } = await deadParent()
        const childRunId = await createChild(runId, kid.stepId)

        await ws.cancelRun(runId, h.rpc as never)

        assert.equal(await settle(runId), 'compensated')
        assert.equal(
          (await ws.getStepState(runId, 'kid')).childRunId,
          childRunId
        )
        assert.equal(await status(childRunId), 'cancelled')
        assert.deepEqual(log, ['undo:work'])
      }
    )

    test(
      'a failure unwind cancels the unstarted child too',
      LIMIT,
      async () => {
        const { runId, kid } = await deadParent()
        const childRunId = await createChild(runId, kid.stepId)

        await ws.failOrUnwind(
          (await ws.getRun(runId))!,
          new Error('sibling failed'),
          h.rpc as never
        )

        assert.equal(await settle(runId), 'compensated')
        assert.equal(await status(childRunId), 'cancelled')
        assert.deepEqual(log, ['undo:work'])
      }
    )

    test('a child that already did work is undone first', LIMIT, async () => {
      const { runId, kid } = await deadParent()
      const childRunId = await createChild(runId, kid.stepId)
      const inner = await ws.insertStepState(childRunId, 'I', 'inner', {}, {})
      await ws.setStepRunning(inner.stepId, 1)
      await ws.setStepResult(inner.stepId, {}, 1)

      await ws.cancelRun(runId, h.rpc as never)

      assert.equal(await settle(runId), 'compensated')
      assert.equal(await status(childRunId), 'compensated')
      assert.deepEqual(log, ['undo:inner', 'undo:work'])
    })

    test(
      'every other unstarted child of the step is cancelled as well',
      LIMIT,
      async () => {
        const { runId, kid } = await deadParent()
        const older = await createChild(runId, kid.stepId)
        const newer = await createChild(runId, kid.stepId)

        await ws.cancelRun(runId, h.rpc as never)

        assert.equal(await settle(runId), 'compensated')
        assert.deepEqual(
          [await status(older), await status(newer)],
          ['cancelled', 'cancelled']
        )
      }
    )
  })
}

describe('an unlinked child step nothing can speak for', () => {
  test('is waited for while its pass is open here', LIMIT, async () => {
    const { runId } = await deadParent()
    let release!: () => void
    const open = ws.holdOpenStep(
      runId,
      'kid',
      () => new Promise<void>((resolve) => (release = resolve))
    )

    await ws.cancelRun(runId, h.rpc as never)

    assert.equal(await status(runId), 'cancelling')
    release()
    await open
  })

  test(
    'is waited for on a pass-through lease over a shared store',
    LIMIT,
    async () => {
      const { runId, kid } = await deadParent()
      const childRunId = await createChild(runId, kid.stepId)
      ;(ws as any).openStepsAreAllSteps = false

      await ws.cancelRun(runId, h.rpc as never)

      assert.equal(await status(runId), 'cancelling')
      assert.equal((await ws.getStepState(runId, 'kid')).childRunId, undefined)
      assert.equal(await status(childRunId), 'running')
    }
  )

  test('is waited for when the store cannot look for children', async () => {
    const { runId } = await deadParent()
    ;(ws as any).findChildRunIds = async () => undefined

    await ws.cancelRun(runId, h.rpc as never)

    assert.equal(await status(runId), 'cancelling')
  })
})

describe('a leased unlinked child step whose lease lapsed', () => {
  test('links and cancels the child it finds', LIMIT, async () => {
    const { runId, kid } = await deadParent()
    await ws.refreshStepLease(kid.stepId, -1_000, 1)
    const childRunId = await createChild(runId, kid.stepId)

    await ws.cancelRun(runId, h.rpc as never)

    assert.equal(await settle(runId), 'compensated')
    assert.equal(await status(childRunId), 'cancelled')
  })
})

describe('an inline DSL child run', () => {
  test('names the parent step on its wire', async () => {
    const { runId } = await ws.startWorkflow(
      'parent',
      {},
      { type: 'test' },
      h.rpc as never,
      { inline: true }
    )
    const kid = await ws.getStepState(runId, 'kid')

    assert.equal(
      (await ws.getRun(kid.childRunId!))!.wire.parentStepId,
      kid.stepId
    )
  })

  test('completes its parent on a host with no queue', LIMIT, async () => {
    delete (getSingletonServices() as { queueService?: unknown }).queueService

    const { runId } = await ws.startWorkflow(
      'parent',
      {},
      { type: 'test' },
      h.rpc as never,
      { inline: true }
    )

    assert.equal(await status(runId), 'completed')
    assert.deepEqual(errors, [])
  })

  test(
    'asks for no orchestration of the parent awaiting it',
    LIMIT,
    async () => {
      const { runId } = await ws.startWorkflow(
        'parent',
        {},
        { type: 'test' },
        h.rpc as never,
        { inline: true }
      )

      assert.equal(await status(runId), 'completed')
      assert.deepEqual(h.queue, [])
    }
  )
})

describe('a child the parent step is not linked to', () => {
  test('records nothing on the step when it ends', LIMIT, async () => {
    const { runId, kid } = await deadParent()
    const linked = await createChild(runId, kid.stepId)
    const stray = await createChild(runId, kid.stepId)
    await ws.setStepChildRunId(kid.stepId, linked)

    await ws.cancelRun(stray, h.rpc as never)

    assert.equal((await ws.getStepState(runId, 'kid')).status, 'running')
  })
})
