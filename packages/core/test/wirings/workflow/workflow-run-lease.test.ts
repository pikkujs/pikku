import { describe, test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

import { InMemoryWorkflowService } from '../../../src/wirings/workflow/in-memory-workflow-service.js'
import { InMemoryLeaseService } from '../../../src/services/in-memory-lease-service.js'
import {
  LeaseLostError,
  type Lease,
  type LeaseService,
} from '../../../src/services/lease-service.js'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import { RUN_LEASE_RETRY_MS } from '../../../src/wirings/workflow/workflow-constants.js'
import { PikkuWorkflowService } from '../../../src/wirings/workflow/pikku-workflow-service.js'

type Queued = { queue: string; data: unknown; delay?: number }

const logs = () => {
  const warnings: string[] = []
  return {
    warnings,
    logger: {
      error() {},
      info() {},
      debug() {},
      warn(message: string) {
        warnings.push(message)
      },
    },
  }
}

/** A lease service whose every renewal is refused: the lease was lost mid-body. */
class LosingLeaseService extends InMemoryLeaseService {
  override async refresh(): Promise<Lease | null> {
    return null
  }
}

/**
 * In-memory storage behind the base run and step locks, which is what a
 * persistent store inherits. `InMemoryWorkflowService` itself passes both
 * through, since it is single-process by design.
 */
class LeasedWorkflowService extends InMemoryWorkflowService {
  protected override readonly leaseService: LeaseService | undefined

  constructor(leaseService: LeaseService | undefined) {
    super()
    this.leaseService = leaseService
  }

  override withRunLease<T>(id: string, fn: () => Promise<T>): Promise<T> {
    return PikkuWorkflowService.prototype.withRunLease.call(this, id, fn)
  }

  override withStepLock<T>(
    runId: string,
    stepName: string,
    fn: () => Promise<T>
  ): Promise<T> {
    return PikkuWorkflowService.prototype.withStepLock.call(
      this,
      runId,
      stepName,
      fn
    )
  }

  claim(runId: string, stepName: string) {
    return PikkuWorkflowService.prototype['claimStepForExecution'].call(
      this,
      runId,
      stepName,
      'flow',
      60_000
    )
  }
}

const registerFlow = (
  source: 'dsl' | 'graph',
  body: () => Promise<unknown>
) => {
  pikkuState(null, 'workflows', 'meta', {
    flow: {
      name: 'flow',
      pikkuFuncId: 'flow',
      source,
      graphHash: 'flow-hash',
      nodes: source === 'graph' ? {} : undefined,
    },
  } as any)
  pikkuState(null, 'workflows', 'registrations').set('flow', {
    name: 'flow',
    func: body,
  } as any)
  pikkuState(null, 'function', 'meta', {
    flow: {
      pikkuFuncId: 'flow',
      inputSchemaName: null,
      outputSchemaName: null,
      sessionless: true,
    },
  } as any)
  pikkuState(null, 'function', 'functions').set('flow', { func: body } as any)
}

describe('the workflow run lease', () => {
  let queued: Queued[]
  const queueService = {
    add: async (queue: string, data: unknown, options?: { delay?: number }) => {
      queued.push({ queue, data, delay: options?.delay })
      return 'job'
    },
  }

  beforeEach(() => {
    resetPikkuState()
    queued = []
  })

  test('an inline run that completed under a lost lease stays completed', async () => {
    const { logger } = logs()
    pikkuState(null, 'package', 'singletonServices', { logger } as any)
    registerFlow('dsl', async () => 'done')
    const service = new LeasedWorkflowService(new LosingLeaseService())
    let runId: string | undefined

    await assert.rejects(
      service.startWorkflow('flow', {}, { type: 'test' } as any, {} as any, {
        inline: true,
        onRunCreated: (id) => (runId = id),
      }),
      LeaseLostError
    )

    const run = await service.getRun(runId!)
    assert.equal(
      run?.status,
      'completed',
      'the lost lease overwrote the outcome the body had already written'
    )
  })

  test('a message for a held run wakes it again later instead of spending a retry', async () => {
    const { logger } = logs()
    const leases = new InMemoryLeaseService()
    pikkuState(null, 'package', 'singletonServices', {
      logger,
      queueService,
    } as any)
    let entered = false
    registerFlow('dsl', async () => {
      entered = true
    })
    const service = new LeasedWorkflowService(leases)
    const runId = await service.createRun('flow', {}, false, 'flow-hash', {
      type: 'test',
    })
    await leases.acquire(`workflow-run:${runId}`, 'another-worker', 60_000)

    await service.orchestrateWorkflow(runId, {} as any)

    assert.equal(entered, false, 'the body ran without the run lease')
    assert.deepEqual(queued, [
      {
        queue: service.getOrchestratorQueueName('flow'),
        data: { runId },
        delay: RUN_LEASE_RETRY_MS,
      },
    ])
    assert.equal((await service.getRun(runId))?.status, 'running')
  })

  test('concurrent wake-ups for a held run fold into one pending retry', async () => {
    const { logger } = logs()
    const leases = new InMemoryLeaseService()
    pikkuState(null, 'package', 'singletonServices', {
      logger,
      queueService,
    } as any)
    registerFlow('dsl', async () => {})
    const service = new LeasedWorkflowService(leases)
    const runId = await service.createRun('flow', {}, false, 'flow-hash', {
      type: 'test',
    })
    const holder = await leases.acquire(
      `workflow-run:${runId}`,
      'another-worker',
      60_000
    )

    await Promise.all(
      Array.from({ length: 40 }, () =>
        service.orchestrateWorkflow(runId, {} as any)
      )
    )
    assert.equal(queued.length, 1, 'duplicate wake-ups each requeued')

    // More duplicates before the retry is due still add nothing.
    await service.orchestrateWorkflow(runId, {} as any)
    assert.equal(queued.length, 1)

    // The retry fires while the holder still has the run: it re-arms once.
    const realNow = Date.now
    Date.now = () => realNow() + RUN_LEASE_RETRY_MS + 1
    try {
      await service.orchestrateWorkflow(runId, {} as any)
      assert.equal(queued.length, 2)
      await service.orchestrateWorkflow(runId, {} as any)
      assert.equal(queued.length, 2)
    } finally {
      Date.now = realNow
    }

    // Once the holder is gone the retry settles the run and nothing is left.
    await leases.release(holder!)
    await service.orchestrateWorkflow(runId, {} as any)
    assert.equal(queued.length, 2, 'a won pass left a retry loop behind')
    assert.equal((await service.getRun(runId))?.status, 'completed')
  })

  test('a run that reached a final status leaves no lease row behind', async () => {
    const { logger } = logs()
    const leases = new InMemoryLeaseService()
    pikkuState(null, 'package', 'singletonServices', {
      logger,
      queueService,
    } as any)
    registerFlow('dsl', async () => 'done')
    const service = new LeasedWorkflowService(leases)
    const runId = await service.createRun('flow', {}, false, 'flow-hash', {
      type: 'test',
    })

    await service.orchestrateWorkflow(runId, {} as any)
    assert.equal((await service.getRun(runId))?.status, 'completed')
    // A duplicate wake-up for the finished run must not recreate the row.
    await service.orchestrateWorkflow(runId, {} as any)

    const next = await leases.acquire(`workflow-run:${runId}`, 'probe', 1000)
    assert.equal(
      next?.token,
      1,
      'the released row of a finished run is still there'
    )
  })

  test('a graph run is orchestrated under the run lease', async () => {
    const { logger } = logs()
    const leases = new InMemoryLeaseService()
    pikkuState(null, 'package', 'singletonServices', {
      logger,
      queueService,
    } as any)
    registerFlow('graph', async () => {})
    const service = new LeasedWorkflowService(leases)
    const runId = await service.createRun('flow', {}, false, 'flow-hash', {
      type: 'test',
    })
    await leases.acquire(`workflow-run:${runId}`, 'another-worker', 60_000)

    await service.orchestrateWorkflow(runId, {} as any)

    assert.equal(
      (await service.getRun(runId))?.status,
      'running',
      'a second pass planned the graph while another held its run'
    )
    assert.equal(queued.length, 1)
    assert.equal(queued[0]!.delay, RUN_LEASE_RETRY_MS)
  })

  test('a service built without a lease service refuses to orchestrate', async () => {
    const { logger } = logs()
    pikkuState(null, 'package', 'singletonServices', {
      logger,
      queueService,
    } as any)
    let entered = false
    registerFlow('dsl', async () => {
      entered = true
    })
    const service = new LeasedWorkflowService(undefined)
    const runId = await service.createRun('flow', {}, false, 'flow-hash', {
      type: 'test',
    })

    await assert.rejects(
      service.orchestrateWorkflow(runId, {} as any),
      /without a leaseService/
    )
    assert.equal(
      entered,
      false,
      'the body ran with nothing excluding a second pass'
    )
  })
})

describe('the workflow step lock', () => {
  beforeEach(() => {
    resetPikkuState()
    pikkuState(null, 'package', 'singletonServices', logs() as any)
  })

  const pendingStep = async (service: LeasedWorkflowService) => {
    const runId = await service.createRun('flow', {}, false, 'flow-hash', {
      type: 'test',
    })
    await service.insertStepState(runId, 'charge', 'flow', {})
    return runId
  }

  test('a step claimed elsewhere is left to its claimant', async () => {
    const leases = new InMemoryLeaseService()
    const service = new LeasedWorkflowService(leases)
    const runId = await pendingStep(service)
    await leases.acquire(
      `workflow-step:${runId}:charge`,
      'another-worker',
      60_000
    )

    assert.equal(await service.claim(runId, 'charge'), null)
    assert.equal(
      (await service.getStepState(runId, 'charge')).status,
      'pending',
      'the step was claimed while another dispatch held it'
    )
  })

  test('a free step is claimed and its lease released', async () => {
    const leases = new InMemoryLeaseService()
    const service = new LeasedWorkflowService(leases)
    const runId = await pendingStep(service)

    const claimed = await service.claim(runId, 'charge')

    assert.equal(claimed?.status, 'running')
    assert.equal(await leases.get(`workflow-step:${runId}:charge`), null)
  })
})
