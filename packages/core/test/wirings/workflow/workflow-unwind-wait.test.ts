import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import {
  settleAwaitedSteps,
  StepWaitWarnings,
  type AwaitedStepApi,
} from '../../../src/wirings/workflow/workflow-unwind-wait.js'
import type { StepState } from '../../../src/wirings/workflow/workflow.types.js'

/** A driver whose run lease is lost while its claim of a step is in flight. */
const loseLeaseOnClaim = (seen: Partial<StepState>) => {
  const lease = new AbortController()
  const lost = new Error('run lease lost')
  const writes: string[] = []
  const step = {
    stepId: 'step-1',
    attemptCount: 1,
    rpcName: 'work',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...seen,
  } as StepState
  const api: AwaitedStepApi = {
    leaseLost: lease.signal,
    openStepsAreAllSteps: false,
    isStepOpen: () => false,
    getRun: async () => null,
    claimStore: {
      getStepState: async () => step,
      claimStepStatus: async () => {
        lease.abort(lost)
        return true
      },
      setStepError: async () => {
        writes.push('setStepError')
      },
    } as never,
    setStepResult: async () => {
      writes.push('setStepResult')
    },
    setStepError: async () => {
      writes.push('setStepError')
    },
    updateRunState: async () => {
      writes.push('updateRunState')
    },
  }
  const settle = () =>
    settleAwaitedSteps(api, new StepWaitWarnings(), undefined, 'run-1', ['A'])
  return { settle, lost, writes }
}

describe('a driver that loses its run lease while claiming a step', () => {
  for (const [kind, seen] of [
    ['a lost step', { status: 'running', leaseExpiresAt: new Date(0) }],
    ['a step that never started', { status: 'pending' }],
  ] as const) {
    test(`writes nothing about ${kind}`, async () => {
      const driver = loseLeaseOnClaim(seen)

      await assert.rejects(driver.settle(), (error) => error === driver.lost)

      assert.deepEqual(driver.writes, [])
    })
  }
})
