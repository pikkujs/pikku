import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { QueueJobDiscardedError } from '../../../src/wirings/queue/queue-runner.js'
import { resetPikkuState, pikkuState } from '../../../src/pikku-state.js'
import {
  pikkuWorkflowWorkerFunc,
  pikkuWorkflowOrchestratorFunc,
  pikkuWorkflowSleeperFunc,
} from '../../../src/wirings/workflow/workflow-queue-workers.js'

beforeEach(() => {
  resetPikkuState()
})

describe('workflow-queue-workers', () => {
  test('worker calls executeWorkflowStep on the workflow service', async () => {
    const calls: unknown[][] = []
    const rpc = { rpcWithWire: async () => ({ ok: true }) }

    pikkuState(null, 'package', 'singletonServices', {
      workflowService: {
        executeWorkflowStep: async (...args: unknown[]) => {
          calls.push(args)
        },
      },
    } as never)

    await pikkuWorkflowWorkerFunc(
      {},
      {
        runId: 'run-1',
        stepName: 'step-a',
        rpcName: 'rpc.doThing',
        data: { ok: true },
      },
      { rpc: rpc as never }
    )

    assert.deepEqual(calls, [
      ['run-1', 'step-a', 'rpc.doThing', { ok: true }, rpc],
    ])
  })

  test('worker throws when workflow service is missing', async () => {
    pikkuState(null, 'package', 'singletonServices', {} as never)

    await assert.rejects(
      () =>
        pikkuWorkflowWorkerFunc(
          {},
          {
            runId: 'run-1',
            stepName: 'step-a',
            rpcName: 'rpc.doThing',
            data: {},
          },
          { rpc: {} as never }
        ),
      {
        message:
          'Workflow service not initialized: cannot execute workflow step for runId run-1, stepName step-a',
      }
    )
  })

  test('orchestrator calls orchestrateWorkflow on the workflow service', async () => {
    const calls: unknown[][] = []
    const rpc = { rpcWithWire: async () => ({ ok: true }) }

    pikkuState(null, 'package', 'singletonServices', {
      workflowService: {
        orchestrateWorkflow: async (...args: unknown[]) => {
          calls.push(args)
        },
      },
    } as never)

    await pikkuWorkflowOrchestratorFunc(
      {},
      { runId: 'run-2' },
      { rpc: rpc as never }
    )

    assert.deepEqual(calls, [['run-2', rpc]])
  })

  test('orchestrator discards the job when the pass settled the run as failed', async () => {
    const boom = new Error('boom')
    pikkuState(null, 'package', 'singletonServices', {
      workflowService: {
        orchestrateWorkflow: async () => {
          throw boom
        },
        getRun: async () => ({ id: 'run-3', status: 'failed' }),
      },
    } as never)

    await assert.rejects(
      () =>
        pikkuWorkflowOrchestratorFunc(
          {},
          { runId: 'run-3' },
          { rpc: {} as never }
        ),
      (error: unknown) =>
        error instanceof QueueJobDiscardedError &&
        /settled as failed: boom/.test((error as Error).message)
    )
  })

  test('orchestrator rethrows for retry when the run is not settled', async () => {
    const boom = new Error('queue unavailable')
    pikkuState(null, 'package', 'singletonServices', {
      workflowService: {
        orchestrateWorkflow: async () => {
          throw boom
        },
        getRun: async () => ({ id: 'run-4', status: 'running' }),
      },
    } as never)

    await assert.rejects(
      () =>
        pikkuWorkflowOrchestratorFunc(
          {},
          { runId: 'run-4' },
          { rpc: {} as never }
        ),
      (error: unknown) => error === boom
    )
  })

  for (const status of ['cancelled', 'compensated']) {
    test(`orchestrator discards the job when the run is ${status}`, async () => {
      pikkuState(null, 'package', 'singletonServices', {
        workflowService: {
          orchestrateWorkflow: async () => {
            throw new Error('boom')
          },
          getRun: async () => ({ id: 'r', status }),
        },
      } as never)
      await assert.rejects(
        () =>
          pikkuWorkflowOrchestratorFunc(
            {},
            { runId: 'r' },
            {
              rpc: {} as never,
            }
          ),
        QueueJobDiscardedError
      )
    })
  }

  test('orchestrator rethrows for retry while the run is compensating', async () => {
    const boom = new Error('boom')
    pikkuState(null, 'package', 'singletonServices', {
      workflowService: {
        orchestrateWorkflow: async () => {
          throw boom
        },
        getRun: async () => ({ id: 'r', status: 'compensating' }),
      },
    } as never)
    await assert.rejects(
      () =>
        pikkuWorkflowOrchestratorFunc(
          {},
          { runId: 'r' },
          {
            rpc: {} as never,
          }
        ),
      (error: unknown) => error === boom
    )
  })

  test('orchestrator rethrows the original error when reading the run fails', async () => {
    const boom = new Error('boom')
    pikkuState(null, 'package', 'singletonServices', {
      workflowService: {
        orchestrateWorkflow: async () => {
          throw boom
        },
        getRun: async () => {
          throw new Error('db down')
        },
      },
    } as never)
    await assert.rejects(
      () =>
        pikkuWorkflowOrchestratorFunc(
          {},
          { runId: 'r' },
          {
            rpc: {} as never,
          }
        ),
      (error: unknown) => error === boom
    )
  })

  test('the discard carries the original error and the job id', async () => {
    const boom = new Error('boom')
    pikkuState(null, 'package', 'singletonServices', {
      workflowService: {
        orchestrateWorkflow: async () => {
          throw boom
        },
        getRun: async () => ({ id: 'r', status: 'failed' }),
      },
    } as never)
    await assert.rejects(
      () =>
        pikkuWorkflowOrchestratorFunc(
          {},
          { runId: 'r' },
          {
            rpc: {} as never,
            queue: { jobId: 'job-9' } as never,
          }
        ),
      (error: any) =>
        error instanceof QueueJobDiscardedError &&
        error.cause === boom &&
        error.message.includes('job-9')
    )
  })

  test('orchestrator throws when workflow service is missing', async () => {
    pikkuState(null, 'package', 'singletonServices', {} as never)

    await assert.rejects(
      () =>
        pikkuWorkflowOrchestratorFunc(
          {},
          { runId: 'run-2' },
          { rpc: {} as never }
        ),
      {
        message:
          'Workflow service not initialized: cannot orchestrate workflow for runId run-2',
      }
    )
  })

  test('sleeper calls executeWorkflowSleepCompleted on the workflow service', async () => {
    const calls: unknown[][] = []

    pikkuState(null, 'package', 'singletonServices', {
      workflowService: {
        executeWorkflowSleepCompleted: async (...args: unknown[]) => {
          calls.push(args)
        },
      },
    } as never)

    await pikkuWorkflowSleeperFunc({}, { runId: 'run-3', stepId: 'step-3' })

    assert.deepEqual(calls, [['run-3', 'step-3']])
  })

  test('sleeper throws when workflow service is missing', async () => {
    pikkuState(null, 'package', 'singletonServices', {} as never)

    await assert.rejects(
      () => pikkuWorkflowSleeperFunc({}, { runId: 'run-3', stepId: 'step-3' }),
      {
        message:
          'Workflow service not initialized: cannot execute workflow sleep completed for runId run-3, stepId step-3',
      }
    )
  })
})
