import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import type { PikkuWorkflowService } from '@pikku/core/workflow'
import { QueuedWorkflowHarness } from './queued-workflow-harness.js'

/**
 * A process killed mid-step leaves the step `running` with nothing working it.
 * The next orchestration must run it again as a counted attempt, and fail it
 * once its attempts are spent — in the store, not just in memory, because the
 * claim that decides who may take a `running` step is the store's.
 */
export const defineWorkflowLostInlineStepTests = (
  name: string,
  create: () => Promise<PikkuWorkflowService>,
  options: { stepLeases?: boolean } = {}
): void => {
  const variants = [
    ['graph', false],
    ['body', false],
    ['graph', true],
    ['body', true],
  ] as const
  for (const [shape, inline] of variants) {
    const label = `${inline ? 'inline' : 'queued'} ${shape}`
    describe(`${name}: a ${label} step left running by a dead process`, () => {
      const resume = async (h: QueuedWorkflowHarness, runId: string) => {
        if (inline) {
          await h.ws
            .orchestrateWorkflow(runId, h.rpc as never)
            .catch(() => undefined)
        } else {
          await h.ws.resumeWorkflow(runId)
        }
        await h.pump()
      }

      const killedMidStep = async (retries: number) => {
        const h = new QueuedWorkflowHarness(await create())
        let runs = 0
        h.register('Commit', {
          queued: false,
          forward: async () => {
            runs++
            return { done: true }
          },
        })
        if (shape === 'graph') {
          h.defineGraph('flow', 'Commit', { Commit: { retries } })
        } else {
          h.defineDsl('flow', async (workflow) =>
            workflow.do('Commit', 'Commit', {}, { retries })
          )
        }
        // The run exists and nothing has orchestrated it yet.
        const runId = await h.ws.createRun('flow', {}, inline, 'flow-hash', {
          type: 'test',
        } as never)
        await h.ws.insertStepState(runId, 'Commit', 'Commit', {}, { retries })
        const step = await h.ws.getStepState(runId, 'Commit')
        // An inline step is marked running by the pass that works it.
        await h.ws.setStepRunning(step.stepId)
        return { h, runId, runs: () => runs }
      }

      test('runs again on the resumed orchestration and the run completes', async () => {
        const { h, runId, runs } = await killedMidStep(1)

        await resume(h, runId)

        assert.equal(runs(), 1)
        assert.equal((await h.run(runId)).status, 'completed')
        const step = await h.ws.getStepState(runId, 'Commit')
        assert.equal(step.status, 'succeeded')
        assert.equal(step.attemptCount, 2, 'taken back as a counted attempt')
      })

      test('with no attempts left it fails with the lease-expired error', async () => {
        const { h, runId, runs } = await killedMidStep(0)

        await resume(h, runId)

        assert.equal(runs(), 0)
        assert.equal((await h.run(runId)).status, 'failed')
        const step = await h.ws.getStepState(runId, 'Commit')
        assert.equal(step.status, 'failed')
        assert.match(step.error?.message ?? '', /lost its worker/)
      })

      test(
        'a step another live process is working is not run twice',
        {
          skip: options.stepLeases === false,
        },
        async () => {
          const { h, runId, runs } = await killedMidStep(1)
          const step = await h.ws.getStepState(runId, 'Commit')
          await h.ws.refreshStepLease(step.stepId, 60_000)

          await resume(h, runId)

          assert.equal(runs(), 0)
          assert.equal((await h.run(runId)).status, 'running')
        }
      )
    })
  }
}
