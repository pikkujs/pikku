import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { QueuedWorkflowHarness } from '../../support/queued-workflow-harness.js'
import { InMemoryWorkflowService } from '../../../src/wirings/workflow/in-memory-workflow-service.js'
import { gate, until } from './workflow-lease-helpers.test.js'
import { WORKFLOW_CANCELLED_CODE } from '../../../src/wirings/workflow/workflow-constants.js'
import type { StepStatus } from '../../../src/wirings/workflow/workflow.types.js'

const LIMIT = { timeout: 10_000 }
/** Longer than any test: only a cancel made in the same process is noticed. */
const NEVER_MS = 60_000
const A_WHILE_MS = 50

/** Every write that marks a step `cancelling`, and the signal as it was made. */
type Mark = { stepName: string; aborted: boolean | undefined }

class MarkedWorkflowService extends InMemoryWorkflowService {
  protected override cancelCheckIntervalMs = NEVER_MS
  marks: Mark[] = []
  signals = new Map<string, AbortSignal>()
  failMarks = false

  checkEvery(ms: number) {
    this.cancelCheckIntervalMs = ms
  }

  /** Set to hold each mark back until it resolves. */
  holdMarks?: Promise<void>

  protected override async setStepCancellingImpl(
    stepId: string,
    from: readonly StepStatus[],
    attempt: number
  ): Promise<boolean> {
    const stepName = await this.stepNameOf(stepId)
    this.marks.push({
      stepName,
      aborted: this.signals.get(stepName)?.aborted,
    })
    await this.holdMarks
    if (this.failMarks) throw new Error('store unreachable')
    return super.setStepCancellingImpl(stepId, from, attempt)
  }

  private async stepNameOf(stepId: string): Promise<string> {
    const runs = await this.listRuns()
    const steps = await Promise.all(runs.map((r) => this.getRunSteps(r.id)))
    return steps.flat().find((s) => s.stepId === stepId)!.stepName
  }
}

let ws: MarkedWorkflowService
let h: QueuedWorkflowHarness

beforeEach(() => {
  ws = new MarkedWorkflowService()
  h = new QueuedWorkflowHarness(ws)
})

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const status = async (runId: string) => (await ws.getRun(runId))!.status

const step = async (runId: string, stepName: string) =>
  (await ws.getRunSteps(runId)).filter((s) => s.stepName === stepName).at(-1)!

const reads = async (runId: string, stepName: string, want: StepStatus) => {
  let seen: string | undefined
  const reached = await until(() => {
    void step(runId, stepName).then((s) => (seen = s.status))
    return seen === want
  }, 2_000)
  assert.ok(reached, `step '${stepName}' reads ${seen}, not ${want}`)
}

/** Cancel as another process would: this one's steps are not told. */
const cancelElsewhere = async (runId: string) => {
  await (ws as any).transitionRunStatusImpl(
    runId,
    ['running'],
    'cancelling',
    undefined,
    { message: 'elsewhere', stack: '', code: WORKFLOW_CANCELLED_CODE }
  )
}

type Mode = 'queued' | 'inline' | 'inline graph' | 'queued graph'
const MODES: Mode[] = ['queued', 'inline', 'inline graph', 'queued graph']

const runningSlow = async (
  mode: Mode,
  { throws = false, timeout }: { throws?: boolean; timeout?: string } = {}
) => {
  const queued = mode === 'queued' || mode === 'queued graph'
  const entered = gate()
  const release = gate()
  h.register('slow', {
    queued,
    forward: async (_data, wire: any) => {
      ws.signals.set('slow', wire.workflowStep.signal)
      entered.open()
      await release.passed
      if (throws) throw new Error('slow stopped')
      return { ok: 1 }
    },
  })
  const name = mode.endsWith('graph') ? 'slow' : 'Slow'
  if (mode.endsWith('graph')) {
    h.defineGraph('flow', 'slow', { slow: { retries: 0 } })
  } else {
    h.defineDsl('flow', async (workflow) => {
      await workflow.do('Slow', 'slow', {}, { retries: 0, timeout })
    })
  }
  let runId: string | undefined
  const ended = ws
    .startWorkflow('flow', {}, { type: 'test' }, h.rpc as never, {
      inline: !queued,
      onRunCreated: (id) => (runId = id),
    })
    .catch(() => {})
    .then(() => h.pump())
  await entered.passed
  ws.signals.set(name, ws.signals.get('slow')!)
  return {
    runId: runId!,
    name,
    release: release.open,
    ended,
    settled: () => h.pump(),
    signal: () => ws.signals.get('slow')!,
  }
}

for (const mode of MODES) {
  describe(`the worker of a cancelled step: ${mode}`, () => {
    test('marks it cancelling once its signal has fired', LIMIT, async () => {
      const slow = await runningSlow(mode)

      await ws.cancelRun(slow.runId, h.rpc as never)

      await reads(slow.runId, slow.name, 'cancelling')
      assert.deepEqual(ws.marks, [{ stepName: slow.name, aborted: true }])
      assert.equal(await status(slow.runId), 'cancelling')
      slow.release()
      await slow.ended
      await slow.settled()
      assert.equal((await step(slow.runId, slow.name)).status, 'succeeded')
      assert.equal(await status(slow.runId), 'cancelled')
    })

    test(
      'leaves it running until it notices, and a canceller never marks it',
      LIMIT,
      async () => {
        const slow = await runningSlow(mode)

        await cancelElsewhere(slow.runId)
        await ws.orchestrateWorkflow(slow.runId, h.rpc as never)
        await wait(A_WHILE_MS)

        assert.equal(slow.signal().aborted, false)
        assert.equal((await step(slow.runId, slow.name)).status, 'running')
        slow.release()
        await slow.ended
        await slow.settled()
        assert.deepEqual(ws.marks, [])
        assert.equal((await step(slow.runId, slow.name)).status, 'succeeded')
        assert.equal(await status(slow.runId), 'cancelled')
      }
    )

    test(
      'marks it when its own check finds the cancel, and a throw then ends it cancelled',
      LIMIT,
      async () => {
        ws.checkEvery(10)
        const slow = await runningSlow(mode, { throws: true })

        await cancelElsewhere(slow.runId)

        await reads(slow.runId, slow.name, 'cancelling')
        assert.deepEqual(ws.marks, [{ stepName: slow.name, aborted: true }])
        slow.release()
        await slow.ended
        await slow.settled()
        assert.equal((await step(slow.runId, slow.name)).status, 'cancelled')
      }
    )

    test(
      'keeps the outcome of a step that finishes as it is being marked',
      LIMIT,
      async () => {
        const held = gate()
        ws.holdMarks = held.passed
        const slow = await runningSlow(mode)

        await ws.cancelRun(slow.runId, h.rpc as never)
        await until(() => ws.marks.length > 0, 2_000)
        slow.release()
        await wait(A_WHILE_MS)
        held.open()
        await slow.ended
        await slow.settled()

        assert.equal((await step(slow.runId, slow.name)).status, 'succeeded')
        const history = await ws.getRunHistory(slow.runId)
        assert.equal(history.at(-1)!.status, 'succeeded')
        assert.equal(await status(slow.runId), 'cancelled')
      }
    )

    test(
      'records the outcome when the mark cannot be written',
      LIMIT,
      async () => {
        ws.failMarks = true
        const slow = await runningSlow(mode)

        await ws.cancelRun(slow.runId, h.rpc as never)
        await until(() => ws.marks.length > 0, 2_000)
        slow.release()
        await slow.ended
        await slow.settled()

        assert.equal(ws.marks.length, 1)
        assert.equal((await step(slow.runId, slow.name)).status, 'succeeded')
        assert.equal(await status(slow.runId), 'cancelled')
      }
    )
  })
}

describe('a step deadline on a run cancelled elsewhere', () => {
  for (const mode of ['queued', 'inline'] as const) {
    test(`marks the step cancelling: ${mode}`, LIMIT, async () => {
      const slow = await runningSlow(mode, { timeout: '30ms' })

      await cancelElsewhere(slow.runId)

      await reads(slow.runId, slow.name, 'cancelling')
      slow.release()
      await slow.ended
    })
  }
})

describe('a step that was given no signal', () => {
  test('of a parent waiting on its child is never marked', LIMIT, async () => {
    const entered = gate()
    const release = gate()
    h.register('childWork', {
      queued: false,
      forward: async () => {
        entered.open()
        await release.passed
        return {}
      },
    })
    h.defineDsl('child', async (w) => {
      await w.do('Work', 'childWork', {})
    })
    h.defineDsl('parent', async (w) => {
      await w.do('Child', 'child', {})
    })
    let runId: string | undefined
    const ended = ws
      .startWorkflow('parent', {}, { type: 'test' }, h.rpc as never, {
        inline: true,
        onRunCreated: (id) => (runId = id),
      })
      .catch(() => {})
    await entered.passed

    await ws.cancelRun(runId!, h.rpc as never)
    await wait(A_WHILE_MS)

    assert.equal((await step(runId!, 'Child')).status, 'running')
    assert.ok(!ws.marks.some((m) => m.stepName === 'Child'))
    release.open()
    await ended
  })
})

describe('a job delivered for a step of a cancelled run', () => {
  const claimed = async () => {
    h.register('slow', h.ok())
    h.defineDsl('flow', async (w) => {
      await w.do('Slow', 'slow', {})
    })
    const { runId } = await ws.startWorkflow(
      'flow',
      {},
      { type: 'test' },
      h.rpc as never
    )
    await ws.orchestrateWorkflow(h.queue.shift()!.data.runId, h.rpc as never)
    const job = h.queue.shift()!.data
    const first = await (ws as any).claimStepForExecution(
      runId,
      'Slow',
      'slow',
      NEVER_MS
    )
    assert.ok(first)
    const deliver = () =>
      ws.executeWorkflowStep(
        runId,
        job.stepName,
        job.rpcName,
        job.data,
        h.rpc as never
      )
    const lapse = async () => {
      ;(await ws.getStepState(runId, 'Slow')).leaseExpiresAt = new Date(0)
    }
    return { runId, deliver, lapse, stepId: first.stepId as string }
  }

  for (const marked of [true, false]) {
    const name = marked ? 'cancelling' : 'running'

    test(`leaves a live ${name} one alone`, LIMIT, async () => {
      const job = await claimed()
      await cancelElsewhere(job.runId)
      if (marked) await ws.setStepCancelling(job.stepId, 1)
      h.queue.length = 0

      await job.deliver()

      assert.equal((await step(job.runId, 'Slow')).status, name)
      assert.deepEqual(h.log, [])
    })

    test(
      `fails a lapsed ${name} one lease_expired, runs nothing and wakes the run`,
      LIMIT,
      async () => {
        const job = await claimed()
        await cancelElsewhere(job.runId)
        if (marked) await ws.setStepCancelling(job.stepId, 1)
        await job.lapse()
        h.queue.length = 0

        await job.deliver()

        const row = await step(job.runId, 'Slow')
        assert.equal(row.status, 'failed')
        assert.equal(row.attemptCount, 1)
        assert.match(row.error?.message ?? '', /lease expired/i)
        assert.deepEqual(h.log, [])
        assert.equal(h.queue.length, 1)
        await h.pump()
        assert.equal(await status(job.runId), 'cancelled')
      }
    )
  }

  test(
    'records the lost attempt when the cancel lands during the claim',
    LIMIT,
    async () => {
      const job = await claimed()
      await job.lapse()
      const take = (ws as any).claimStepStatus.bind(ws)
      ;(ws as any).claimStepStatus = async (...args: unknown[]) => {
        await cancelElsewhere(job.runId)
        return take(...args)
      }

      await job.deliver()

      const row = await step(job.runId, 'Slow')
      assert.equal(row.status, 'failed')
      assert.match(row.error?.message ?? '', /lease expired/i)
      assert.match(row.error?.message ?? '', /attempt 1\b/)
      assert.deepEqual(h.log, [])
    }
  )
})
