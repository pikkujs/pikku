import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { QueuedWorkflowHarness } from '../../support/queued-workflow-harness.js'
import { InMemoryWorkflowService } from '../../../src/wirings/workflow/in-memory-workflow-service.js'
import {
  WorkflowApprovalResolvedError,
  WorkflowRunCancelledError,
} from '../../../src/wirings/workflow/workflow-errors.js'
import { gate, until } from './workflow-lease-helpers.test.js'
import { runOutput } from '../../../src/wirings/workflow/workflow-run-status.js'
import { DRIVEN_RUN_STATUSES } from '../../../src/wirings/workflow/workflow-constants.js'

const LIMIT = { timeout: 10_000 }

class TestWorkflowService extends InMemoryWorkflowService {
  protected override cancelCheckIntervalMs = 10
}

let ws: TestWorkflowService
let h: QueuedWorkflowHarness
let compensated: Array<{ step: string; ok: boolean; error?: string }>
/** What happened, in order. */
let events: string[]

beforeEach(() => {
  ws = new TestWorkflowService()
  h = new QueuedWorkflowHarness(ws)
  compensated = []
  events = []
})

const undo = async (_data: unknown, context: any) => {
  events.push(`undo:${context.stepName}`)
  compensated.push({
    step: context.stepName,
    ok: context.ok,
    error: context.error?.message,
  })
}

const register = (
  name: string,
  forward: (data: any, wire: any) => Promise<unknown> = async () => ({}),
  { compensate = false, queued = true } = {}
) =>
  h.register(name, {
    forward,
    queued,
    ...(compensate ? { compensate: undo } : {}),
  })

/** A step that runs until released, then cleans up, then returns or throws. */
const held = (
  name: string,
  options: { compensate?: boolean; queued?: boolean; throws?: boolean } = {}
) => {
  const entered = gate()
  const release = gate()
  let signal: AbortSignal | undefined
  let runId: string | undefined
  register(
    name,
    async (_data, wire) => {
      signal = wire.workflowStep?.signal
      runId = wire.workflowStep?.runId ?? wire.graph?.runId
      entered.open()
      try {
        await release.passed
        if (options.throws) throw new Error(`${name} stopped`)
        return { name }
      } finally {
        await new Promise((resolve) => setTimeout(resolve, 20))
        events.push(`cleanup:${name}`)
      }
    },
    options
  )
  return {
    entered: entered.passed,
    release: release.open,
    signal: () => signal!,
    runId: () => runId!,
  }
}

const status = async (runId: string) => (await ws.getRun(runId))!.status

const step = async (runId: string, stepName: string) =>
  (await ws.getRunSteps(runId)).filter((s) => s.stepName === stepName).at(-1)!

const cancel = (runId: string, reason?: string) =>
  ws.cancelRun(runId, h.rpc as never, reason)

type Mode = 'queued' | 'inline' | 'inline graph' | 'queued graph'

/** A run of `slow` that is still working it, and how to see the run end. */
const runningSlow = async (
  mode: Mode,
  options: { compensate?: boolean; throws?: boolean; retries?: number } = {}
) => {
  const queued = mode === 'queued' || mode === 'queued graph'
  const slow = held('slow', { ...options, queued })
  if (mode === 'inline graph' || mode === 'queued graph') {
    h.defineGraph('flow', 'slow', { slow: { retries: options.retries ?? 0 } })
  } else {
    h.defineDsl('flow', async (workflow) => {
      await workflow.do('slow', 'slow', {}, { retries: options.retries ?? 0 })
      return { done: true }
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
  await slow.entered
  // A queued step's job is on a pump that ends only once the step does.
  const settled = () => h.pump()
  return { ...slow, runId: runId!, ended, settled }
}

const MODES: Mode[] = ['queued', 'inline', 'inline graph', 'queued graph']

for (const mode of MODES) {
  describe(`cancel while a step runs: ${mode}`, () => {
    test(
      'the run is cancelling until the step ends, and a success keeps its result',
      LIMIT,
      async () => {
        const slow = await runningSlow(mode)

        assert.equal(await cancel(slow.runId, 'first reason'), 'cancelling')
        assert.equal(await status(slow.runId), 'cancelling')
        assert.equal(await cancel(slow.runId, 'second reason'), 'cancelling')
        assert.equal(
          (await ws.getRun(slow.runId))!.error?.message,
          'first reason'
        )
        slow.release()
        await slow.ended

        assert.equal(await status(slow.runId), 'cancelled')
        const row = await step(slow.runId, 'slow')
        assert.equal(row.status, 'succeeded')
        assert.deepEqual(row.result, { name: 'slow' })
      }
    )

    test(
      'a step that throws is cancelled, and is not retried',
      LIMIT,
      async () => {
        const slow = await runningSlow(mode, { throws: true, retries: 2 })

        await cancel(slow.runId)
        slow.release()
        await slow.ended

        assert.equal(await status(slow.runId), 'cancelled')
        const row = await step(slow.runId, 'slow')
        assert.equal(row.status, 'cancelled')
        assert.equal(row.attemptCount, 1)
        assert.equal(row.error?.message, 'slow stopped')
        assert.deepEqual(events, ['cleanup:slow'])
        assert.equal(h.queue.length, 0)
      }
    )

    test(
      'cleanup in finally ends before a stopped step is compensated',
      LIMIT,
      async () => {
        const slow = await runningSlow(mode, {
          throws: true,
          compensate: true,
        })

        await cancel(slow.runId)
        assert.deepEqual(events, [])
        slow.release()
        await slow.ended

        assert.deepEqual(events, ['cleanup:slow', 'undo:slow'])
        assert.equal(await status(slow.runId), 'compensated')
        assert.deepEqual(compensated, [
          { step: 'slow', ok: false, error: 'slow stopped' },
        ])
      }
    )
  })
}

describe('a cancel waits for every step in flight', () => {
  test(
    'nothing is undone beside a running step that has no compensation',
    LIMIT,
    async () => {
      register('done', async () => ({}), { compensate: true, queued: false })
      const slow = held('slow', { queued: false })
      h.defineDsl('flow', async (workflow) => {
        await workflow.do('done', 'done', {})
        await workflow.do('slow', 'slow', {})
      })
      let runId: string | undefined
      const ended = ws
        .startWorkflow('flow', {}, { type: 'test' }, h.rpc as never, {
          inline: true,
          onRunCreated: (id) => (runId = id),
        })
        .catch(() => {})
      await slow.entered

      assert.equal(await cancel(runId!), 'cancelling')
      assert.deepEqual(compensated, [])
      slow.release()
      await ended

      assert.deepEqual(events, ['cleanup:slow', 'undo:done'])
      assert.equal(await status(runId!), 'compensated')
    }
  )

  test('a compensated run that was cancelled did not fail', LIMIT, async () => {
    register('done', async () => ({}), { compensate: true })
    register('later')
    h.defineDsl('flow', async (workflow) => {
      await workflow.do('done', 'done', {})
      await workflow.suspend('wait')
    })
    const runId = await h.start('flow')

    await cancel(runId)
    await h.pump()

    assert.equal(await status(runId), 'compensated')
    assert.throws(
      () => runOutput({ ...(ws as any).runs.get(runId) }),
      WorkflowRunCancelledError
    )
  })
})

describe('what has not started is cancelled at once', () => {
  test('a dispatched step, whose late job does nothing', LIMIT, async () => {
    register('work', async () => ({}), { compensate: true })
    h.defineDsl('flow', async (workflow) => {
      await workflow.do('work', 'work', {})
    })
    h.dropWhen = (job) => job.data.stepName === 'work'
    const runId = await h.start('flow')
    assert.equal((await step(runId, 'work')).status, 'scheduled')

    assert.equal(await cancel(runId), 'cancelled')
    await ws.executeWorkflowStep(runId, 'work', 'work', {}, h.rpc as never)
    await h.pump()

    assert.equal((await step(runId, 'work')).status, 'cancelled')
    assert.deepEqual(h.log, [])
    assert.deepEqual(compensated, [])
    assert.equal(await status(runId), 'cancelled')
  })

  test(
    'a retry waiting to run, which is still compensated',
    LIMIT,
    async () => {
      register(
        'work',
        async () => {
          throw new Error('first try')
        },
        { compensate: true }
      )
      h.defineDsl('flow', async (workflow) => {
        await workflow.do('work', 'work', {}, { retries: 1 })
      })
      let delivered = 0
      h.dropWhen = (job) => job.data.stepName === 'work' && ++delivered > 1
      const runId = await h.start('flow')
      await ws.createRetryAttempt((await step(runId, 'work')).stepId, 'pending')

      await cancel(runId)
      await h.pump()

      assert.equal((await step(runId, 'work')).status, 'cancelled')
      assert.equal(await status(runId), 'compensated')
      assert.deepEqual(compensated, [
        { step: 'work', ok: false, error: 'step cancelled' },
      ])
    }
  )

  test('a sleep, whose late wake does nothing', LIMIT, async () => {
    h.defineDsl('flow', async (workflow) => {
      await workflow.sleep('nap', '1h')
    })
    const runId = await h.start('flow')
    const nap = await step(runId, 'nap')

    assert.equal(await cancel(runId), 'cancelled')
    await ws.executeWorkflowSleepCompleted(runId, nap.stepId)
    await h.pump()

    assert.equal((await step(runId, 'nap')).status, 'cancelled')
    assert.equal(await status(runId), 'cancelled')
    await ws.close()
  })

  test('an inline sleep, which ends the pass', LIMIT, async () => {
    ;(ws as any).scheduleSleep = async () => false
    h.defineDsl('flow', async (workflow) => {
      await workflow.sleep('nap', '1h')
    })
    let runId: string | undefined
    const ended = ws
      .startWorkflow('flow', {}, { type: 'test' }, h.rpc as never, {
        inline: true,
        onRunCreated: (id) => (runId = id),
      })
      .catch(() => {})
    assert.ok(await until(() => !!runId))
    await new Promise((resolve) => setTimeout(resolve, 20))

    await cancel(runId!)
    await ended

    assert.equal((await step(runId!, 'nap')).status, 'cancelled')
    assert.equal(await status(runId!), 'cancelled')
  })

  test('an approval gate, which refuses a late decision', LIMIT, async () => {
    h.defineDsl('flow', async (workflow) => {
      await workflow.approval('sign off', {
        schema: {
          '~standard': {
            version: 1,
            vendor: 'test',
            validate: (value: unknown) => ({ value }),
          },
        },
      })
    })
    const runId = await h.start('flow')
    assert.equal(await status(runId), 'suspended')

    assert.equal(await cancel(runId), 'cancelled')

    await assert.rejects(
      ws.approveStep(runId, 'sign off', { approve: true }),
      WorkflowApprovalResolvedError
    )
    const gateStep = (await ws.getRunSteps(runId)).at(-1)!
    assert.equal(gateStep.status, 'cancelled')
  })

  test('a suspension gate', LIMIT, async () => {
    h.defineDsl('flow', async (workflow) => {
      await workflow.suspend('wait')
    })
    const runId = await h.start('flow')

    assert.equal(await cancel(runId), 'cancelled')

    assert.equal((await ws.getRunSteps(runId)).at(-1)!.status, 'cancelled')
  })
})

describe('a parent cancelled with a child workflow', () => {
  for (const queued of [true, false]) {
    test(
      `waits for the child to clean up and compensate: ${queued ? 'queued' : 'inline'}`,
      LIMIT,
      async () => {
        register('before', async () => ({}), { compensate: true, queued })
        register('made', async () => ({}), { compensate: true, queued })
        const slow = held('slow', { queued, throws: true })
        h.defineDsl('child', async (workflow) => {
          await workflow.do('made', 'made', {})
          await workflow.do('slow', 'slow', {}, { retries: 0 })
        })
        h.defineDsl('flow', async (workflow) => {
          await workflow.do('before', 'before', {})
          await workflow.do('nested', 'child', {})
        })
        let runId: string | undefined
        const ended = ws
          .startWorkflow('flow', {}, { type: 'test' }, h.rpc as never, {
            inline: !queued,
            onRunCreated: (id) => (runId = id),
          })
          .catch(() => {})
          .then(() => h.pump())
        await slow.entered
        const childId = (await step(runId!, 'nested')).childRunId!

        assert.equal(await cancel(runId!), 'cancelling')
        assert.equal(await status(childId), 'cancelling')
        assert.equal((await step(runId!, 'nested')).status, 'running')
        assert.deepEqual(compensated, [])
        slow.release()
        await ended

        assert.deepEqual(events, ['cleanup:slow', 'undo:made', 'undo:before'])
        assert.equal(await status(childId), 'compensated')
        assert.equal(await status(runId!), 'compensated')
        assert.equal((await step(runId!, 'nested')).status, 'cancelled')
      }
    )
  }
})

describe('a step deadline on a cancelling run', () => {
  for (const queued of [true, false]) {
    test(
      `aborts the signal and waits for the function: ${queued ? 'queued' : 'inline'}`,
      LIMIT,
      async () => {
        const slow = held('slow', { queued })
        h.defineDsl('flow', async (workflow) => {
          await workflow.do('slow', 'slow', {}, { timeout: 40, retries: 0 })
        })
        let runId: string | undefined
        const ended = ws
          .startWorkflow('flow', {}, { type: 'test' }, h.rpc as never, {
            inline: !queued,
            onRunCreated: (id) => (runId = id),
          })
          .catch(() => {})
          .then(() => h.pump())
        await slow.entered

        await cancel(runId!)
        await new Promise((resolve) => setTimeout(resolve, 100))

        assert.ok(slow.signal().aborted)
        assert.equal((await step(runId!, 'slow')).status, 'cancelling')
        assert.equal(await status(runId!), 'cancelling')
        slow.release()
        await ended

        assert.equal((await step(runId!, 'slow')).status, 'succeeded')
        assert.equal(await status(runId!), 'cancelled')
      }
    )
  }
})

describe('the driver of a cancelling run', () => {
  test('a cancelling run waits for a driver', () => {
    assert.ok(DRIVEN_RUN_STATUSES.includes('cancelling'))
  })

  test('a cancel that has taken effect does not reject', LIMIT, async () => {
    const slow = await runningSlow('queued graph')
    const read = ws.getRunSteps.bind(ws)
    ws.getRunSteps = async () => {
      throw new Error('store is down')
    }

    assert.equal(await cancel(slow.runId), 'cancelling')

    ws.getRunSteps = read
    slow.release()
    await slow.ended
    assert.equal(await status(slow.runId), 'cancelled')
  })

  test(
    'an orchestrator job drives it without running the workflow body',
    LIMIT,
    async () => {
      let bodies = 0
      register('work')
      h.defineDsl('flow', async (workflow) => {
        bodies++
        await workflow.do('work', 'work', {})
      })
      h.dropWhen = (job) => job.data.stepName === 'work'
      const runId = await h.start('flow')
      await ws.updateRunStatus(runId, 'cancelling', undefined, {
        message: 'stop',
        code: 'WORKFLOW_CANCELLED',
      } as never)

      await ws.orchestrateWorkflow(runId, h.rpc as never)

      assert.equal(bodies, 1)
      assert.equal(await status(runId), 'cancelled')
    }
  )

  test(
    'recovery drives a run whose canceller stopped after its first write',
    LIMIT,
    async () => {
      register('done', async () => ({}), { compensate: true })
      h.defineDsl('flow', async (workflow) => {
        await workflow.do('done', 'done', {})
        await workflow.suspend('wait')
      })
      const runId = await h.start('flow')
      await ws.updateRunStatus(runId, 'cancelling', undefined, {
        message: 'stop',
        code: 'WORKFLOW_CANCELLED',
      } as never)
      await new Promise((resolve) => setTimeout(resolve, 5))

      await ws.recoverStalledRuns({ stalledAfterMs: 0 })
      await h.pump()

      assert.equal(await status(runId), 'compensated')
      assert.deepEqual(
        compensated.map((c) => c.step),
        ['done']
      )
    }
  )

  test('two drivers undo a step once', LIMIT, async () => {
    register('done', async () => ({}), { compensate: true, queued: false })
    h.defineDsl('flow', async (workflow) => {
      await workflow.do('done', 'done', {})
      await workflow.suspend('wait')
    })
    const runId = await h.start('flow')
    await ws.updateRunStatus(runId, 'cancelling', undefined, {
      message: 'stop',
      code: 'WORKFLOW_CANCELLED',
    } as never)

    await Promise.all([
      ws.orchestrateWorkflow(runId, h.rpc as never),
      ws.orchestrateWorkflow(runId, h.rpc as never),
      cancel(runId),
    ])
    await h.pump()

    assert.equal(compensated.length, 1)
    assert.equal(await status(runId), 'compensated')
  })
})

describe('a step that ignores its cancel', () => {
  for (const mode of ['queued', 'inline', 'inline graph'] as const) {
    test(
      `keeps its run cancelling across sweeps, and nothing is undone: ${mode}`,
      LIMIT,
      async () => {
        const slow = await runningSlow(mode, { compensate: true })

        await cancel(slow.runId)
        for (let sweep = 0; sweep < 3; sweep++) {
          await new Promise((resolve) => setTimeout(resolve, 5))
          await ws.recoverStalledRuns({ stalledAfterMs: 0 })
          await ws.relayUndispatchedSteps({ undispatchedAfterMs: 0 })
        }

        assert.equal(await status(slow.runId), 'cancelling')
        assert.equal((await step(slow.runId, 'slow')).status, 'cancelling')
        assert.deepEqual(compensated, [])
        slow.release()
        await slow.ended
        await slow.settled()
        assert.equal(await status(slow.runId), 'compensated')
        assert.equal(compensated.length, 1)
      }
    )
  }
})

describe('a closure step of a queued run under a cancel', () => {
  for (const throws of [false, true]) {
    test(
      `${throws ? 'that throws is cancelled' : 'that returns keeps its result'}`,
      LIMIT,
      async () => {
        const entered = gate()
        const release = gate()
        let attempts = 0
        h.defineDsl('flow', async (workflow) => {
          await workflow.do(
            'closure',
            async () => {
              attempts++
              entered.open()
              await release.passed
              if (throws) throw new Error('closure stopped')
              return { closed: true }
            },
            { retries: 2 }
          )
        })
        let runId: string | undefined
        const ended = ws
          .startWorkflow('flow', {}, { type: 'test' }, h.rpc as never, {
            onRunCreated: (id) => (runId = id),
          })
          .then(() => h.pump())
        await entered.passed

        assert.equal(await cancel(runId!), 'cancelling')
        assert.equal((await step(runId!, 'closure')).status, 'running')
        release.open()
        await ended

        const row = await step(runId!, 'closure')
        assert.equal(row.status, throws ? 'cancelled' : 'succeeded')
        assert.equal(attempts, 1)
        assert.equal(await status(runId!), 'cancelled')
      }
    )
  }
})

describe('a pass and a cancelling run', () => {
  for (const outcome of ['completed', 'failed', 'suspended'] as const) {
    test(`a pass cannot write ${outcome} over it`, async () => {
      const runId = await ws.createRun('flow', {}, true, 'hash', {
        type: 'test',
      })
      await ws.updateRunStatus(runId, 'cancelling')

      assert.equal(await ws.updateRunStatus(runId, outcome), false)
      assert.equal(await status(runId), 'cancelling')
    })
  }
})
