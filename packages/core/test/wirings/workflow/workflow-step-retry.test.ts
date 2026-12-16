import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import {
  runInlineRetryLoop,
  type StepRetryStore,
} from '../../../src/wirings/workflow/workflow-step-retry.js'
import type { StepState } from '../../../src/wirings/workflow/workflow.types.js'

const step = (attemptCount: number): StepState =>
  ({ stepId: `step-${attemptCount}`, status: 'running', attemptCount }) as any

const store = (overrides: Partial<StepRetryStore> = {}): StepRetryStore => ({
  setStepRunning: async () => {},
  refreshStepLease: async () => true,
  setStepResult: async () => {},
  setStepError: async () => {},
  createRetryAttempt: async (stepId) => step(Number(stepId.split('-')[1]) + 1),
  ...overrides,
})

describe('runInlineRetryLoop', () => {
  test('holds a lease on the attempt while it works, so a dead pass leaves one that lapses', async () => {
    const leases: Array<[string, number | null, number | undefined]> = []
    let leaseDuringWork: number | undefined
    await runInlineRetryLoop(
      store({
        refreshStepLease: async (id, ms, attempt) => {
          leases.push([id, ms, attempt])
          return true
        },
      }),
      step(1),
      0,
      undefined,
      async () => {
        leaseDuringWork = leases.length
      }
    )

    assert.equal(leaseDuringWork, 1)
    assert.deepEqual(leases[0], ['step-1', 60_000, 1])
  })

  test('retries work that fails until it succeeds', async () => {
    let calls = 0
    const result = await runInlineRetryLoop(
      store(),
      step(1),
      3,
      undefined,
      async () => {
        calls++
        if (calls < 3) throw new Error('flaky')
        return 'done'
      }
    )

    assert.equal(result, 'done')
    assert.equal(calls, 3)
  })

  test('does not run completed work again when its result cannot be written', async () => {
    let calls = 0
    await assert.rejects(
      runInlineRetryLoop(
        store({
          setStepResult: async () => {
            throw new Error('store down')
          },
        }),
        step(1),
        3,
        undefined,
        async () => {
          calls++
          return 'done'
        }
      ),
      /store down/
    )

    assert.equal(calls, 1, 'the work ran again after it had succeeded')
  })
})
