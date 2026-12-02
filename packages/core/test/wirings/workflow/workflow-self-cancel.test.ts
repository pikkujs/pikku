import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { QueuedWorkflowHarness } from '../../support/queued-workflow-harness.js'
import { InMemoryWorkflowService } from '../../../src/wirings/workflow/in-memory-workflow-service.js'
import { pikkuState } from '../../../src/pikku-state.js'
import type { PikkuRPC } from '../../../src/wirings/rpc/rpc-types.js'
import { WorkflowCancelledException } from '../../../src/wirings/workflow/workflow-errors.js'
import {
  gate,
  LeasedWorkflowService,
  until,
} from './workflow-lease-helpers.test.js'

const LIMIT = { timeout: 5_000 }

let ws: InMemoryWorkflowService
let h: QueuedWorkflowHarness
let undone: string[]

const useService = (service: InMemoryWorkflowService) => {
  ws = service
  h = new QueuedWorkflowHarness(service)
  undone = []
}

const compensable = (
  name: string,
  queued: boolean,
  forward: () => unknown = () => ({ name })
) =>
  h.register(name, {
    queued,
    forward,
    compensate: () => {
      undone.push(name)
    },
  })

const start = (name: string, queued: boolean) =>
  h.start(name, {}, { type: 'test' }, { inline: !queued })

const giveUp = () => new WorkflowCancelledException('run', 'changed my mind')

const REASON = { message: 'changed my mind', code: 'WORKFLOW_CANCELLED' }

const endingOf = async (runId: string) => {
  const run = await h.run(runId)
  return {
    status: run.status,
    message: run.error?.message,
    code: run.error?.code,
  }
}

for (const queued of [false, true]) {
  describe(`a ${queued ? 'queued' : 'inline'} run that cancels itself`, () => {
    beforeEach(() => useService(new LeasedWorkflowService()))

    test('undoes what it did and keeps its reason', LIMIT, async () => {
      compensable('a', queued)
      h.defineDsl('flow', async (workflow) => {
        await workflow.do('A', 'a', {})
        throw giveUp()
      })

      const runId = await start('flow', queued)

      assert.deepEqual(await endingOf(runId), {
        status: 'compensated',
        ...REASON,
      })
      assert.deepEqual(undone, ['a'])
    })

    test('is cancelled when it has nothing to undo', LIMIT, async () => {
      h.defineDsl('flow', async () => {
        throw giveUp()
      })

      const runId = await start('flow', queued)

      assert.deepEqual(await endingOf(runId), {
        status: 'cancelled',
        ...REASON,
      })
    })

    test('has its parent undo what the parent did', LIMIT, async () => {
      compensable('before', queued)
      compensable('inside', queued)
      h.defineDsl('child', async (workflow) => {
        await workflow.do('Inside', 'inside', {})
        throw giveUp()
      })
      h.defineDsl('parent', async (workflow) => {
        await workflow.do('Before', 'before', {})
        await workflow.do('Child', 'child', {}, { retries: 0 })
      })

      // An inline parent that went back rejects its caller.
      await start('parent', queued).catch(() => {})

      const [run] = await ws.listRuns({ workflowName: 'parent' })
      assert.equal(run!.status, 'compensated')
      assert.deepEqual(undone, ['inside', 'before'])
    })
  })
}

describe('a run that cancels itself with a step in flight', () => {
  beforeEach(() => useService(new LeasedWorkflowService()))

  test('is cancelling, and undoes nothing, until it ends', LIMIT, async () => {
    const release = gate()
    let started = false
    compensable('quick', false)
    compensable('slow', false, async () => {
      started = true
      await release.passed
      return {}
    })
    let runId!: string
    h.defineDsl('flow', async (workflow) => {
      await workflow.do('Quick', 'quick', {})
      const slow = workflow.do('Slow', 'slow', {})
      slow.catch(() => {})
      await until(() => started)
      runId = (await ws.listRuns({ workflowName: 'flow' }))[0]!.id
      throw giveUp()
    })

    const running = start('flow', false)
    assert.ok(await until(() => !!runId))
    await new Promise((resolve) => setTimeout(resolve, 40))

    assert.equal((await h.run(runId)).status, 'cancelling')
    assert.deepEqual(undone, [])

    release.open()
    await running

    assert.deepEqual(await endingOf(runId), {
      status: 'compensated',
      ...REASON,
    })
    assert.deepEqual(undone, ['slow', 'quick'])
  })
})

describe('a cancel thrown by a step function', () => {
  beforeEach(() => useService(new InMemoryWorkflowService()))

  for (const [kind, call] of [
    ['rpc', (workflow: any) => workflow.do('Stop', 'stop', {})],
    [
      'closure',
      (workflow: any) =>
        workflow.do(
          'Stop',
          async () => {
            throw giveUp()
          },
          { retries: 0 }
        ),
    ],
  ] as const) {
    test(`cancels the run as it stands (${kind})`, LIMIT, async () => {
      compensable('a', false)
      h.register('stop', {
        queued: false,
        forward: () => {
          throw giveUp()
        },
      })
      h.defineDsl('flow', async (workflow) => {
        await workflow.do('A', 'a', {})
        await call(workflow)
      })

      const runId = await start('flow', false)

      assert.equal((await h.run(runId)).status, 'cancelled')
      assert.deepEqual(undone, [])
    })
  }
})

describe('the signal that a run was stopped', () => {
  beforeEach(() => useService(new InMemoryWorkflowService()))

  test("is not the workflow's own cancel exception", LIMIT, async () => {
    const runId = await ws.createRun('flow', {}, false, 'hash', {
      type: 'test',
    })
    await ws.cancelRun(runId, h.rpc as never)

    await assert.rejects(
      ws.throwIfRunStopped(runId),
      (error: Error) => !(error instanceof WorkflowCancelledException)
    )
  })
})

/** Records a completed step, then fails outside the workflow body. */
class FailsOutsideTheBody extends LeasedWorkflowService {
  private broke = false

  override async runWorkflowJob(
    runId: string,
    rpcService: PikkuRPC
  ): Promise<void> {
    if (this.broke) return super.runWorkflowJob(runId, rpcService)
    this.broke = true
    const step = await this.insertStepState(runId, 'A', 'a', {})
    await this.setStepRunning(step.stepId)
    await this.setStepResult(step.stepId, {})
    throw new Error('worker broke')
  }
}

describe('a run failed by an error outside its body', () => {
  beforeEach(() => useService(new FailsOutsideTheBody()))

  test('undoes what an inline run did', LIMIT, async () => {
    compensable('a', false)
    h.defineDsl('flow', async () => {})

    await assert.rejects(start('flow', false), /worker broke/)

    const [run] = await ws.listRuns({ workflowName: 'flow' })
    assert.equal(run!.status, 'compensated')
    assert.deepEqual(undone, ['a'])
  })

  test('undoes what a queued run did', LIMIT, async () => {
    compensable('a', true)
    h.defineDsl('flow', async () => {})

    const runId = await start('flow', true)

    assert.equal((await h.run(runId)).status, 'compensated')
    assert.deepEqual(undone, ['a'])
  })
})

describe('a run whose workflow changed under it', () => {
  beforeEach(() => useService(new LeasedWorkflowService()))

  for (const [source, code] of [
    ['complex', 'VERSION_CONFLICT'],
    ['missing', 'VERSION_NOT_FOUND'],
  ] as const) {
    test(`undoes what it did before failing with ${code}`, LIMIT, async () => {
      compensable('a', true)
      h.defineDsl('flow', async (workflow) => {
        await workflow.do('A', 'a', {})
      })
      // Holds back the wake that follows the step, to change the workflow first.
      let passes = 0
      let wake: (typeof h.queue)[number] | undefined
      h.dropWhen = (job) => {
        if (job.data.stepName !== undefined || ++passes !== 2) return false
        wake = job
        return true
      }
      const runId = await start('flow', true)
      pikkuState(null, 'workflows', 'meta')['flow']!.graphHash = 'changed'
      ws.getWorkflowVersion = async () =>
        source === 'complex' ? { source, graph: {} as never } : null
      h.queue.push(wake!)
      await h.pump()

      const ending = await endingOf(runId)
      assert.equal(ending.status, 'compensated')
      assert.equal(ending.code, code)
      assert.deepEqual(undone, ['a'])
    })
  }
})
