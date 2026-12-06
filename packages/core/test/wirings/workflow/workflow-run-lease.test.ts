import { describe, test, beforeEach, mock } from 'node:test'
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
import {
  LeaseRetryCoalescer,
  RUN_LEASE_SWEEP_BATCH,
  sweepRunLeases,
  RUN_LEASE_SWEEP_LOOKUPS,
} from '../../../src/wirings/workflow/workflow-run-lease.js'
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

  constructor(leaseService: LeaseService | undefined, clock?: () => number) {
    super()
    this.leaseService = leaseService
    if (clock) {
      ;(this as any).leaseRetries = new LeaseRetryCoalescer(clock)
    }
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
        data: { runId, leaseRetry: true },
        delay: RUN_LEASE_RETRY_MS,
      },
    ])
    assert.equal((await service.getRun(runId))?.status, 'running')
  })

  test('a retry message delivered before its delay is up still requeues itself', async () => {
    const { logger } = logs()
    const leases = new InMemoryLeaseService()
    pikkuState(null, 'package', 'singletonServices', {
      logger,
      queueService,
    } as any)
    registerFlow('dsl', async () => {})
    let now = 1_000_000
    const service = new LeasedWorkflowService(leases, () => now)
    const runId = await service.createRun('flow', {}, false, 'flow-hash', {
      type: 'test',
    })
    await leases.acquire(`workflow-run:${runId}`, 'another-worker', 60_000)

    await service.orchestrateWorkflow(runId, {} as any)
    assert.equal(queued.length, 1)
    now += RUN_LEASE_RETRY_MS / 2
    await service.orchestrateWorkflow(runId, {} as any, { leaseRetry: true })
    assert.equal(queued.length, 2, 'the early retry was dropped as a duplicate')
    assert.equal((queued[1].data as any).leaseRetry, true)
  })

  test('concurrent wake-ups for a held run fold into one pending retry', async () => {
    const { logger } = logs()
    const leases = new InMemoryLeaseService()
    pikkuState(null, 'package', 'singletonServices', {
      logger,
      queueService,
    } as any)
    registerFlow('dsl', async () => {})
    let now = 1_000_000
    const service = new LeasedWorkflowService(leases, () => now)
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
    now += RUN_LEASE_RETRY_MS + 1
    await service.orchestrateWorkflow(runId, {} as any)
    assert.equal(queued.length, 2)
    await service.orchestrateWorkflow(runId, {} as any)
    assert.equal(queued.length, 2)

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

  test('a run that ends outside a leased pass loses its released lease row', async () => {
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
    const key = `workflow-run:${runId}`
    const first = await leases.acquire(key, 'earlier-pass', 1000)
    await leases.release(first!)

    await service.updateRunStatus(runId, 'failed', undefined, {
      message: 'cancelled elsewhere',
    } as any)

    assert.equal((await leases.acquire(key, 'probe', 1000))?.token, 1)
  })

  test('a run that ends while a pass holds its lease keeps the live row', async () => {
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
    const held = await leases.acquire(`workflow-run:${runId}`, 'pass', 60_000)

    await service.updateRunStatus(runId, 'failed', undefined, {
      message: 'x',
    } as any)

    assert.equal((await leases.get(held!.key))?.holder, 'pass')
  })

  test('the recovery pass deletes the released rows of finished and missing runs only', async () => {
    const { logger } = logs()
    const leases = new InMemoryLeaseService()
    pikkuState(null, 'package', 'singletonServices', {
      logger,
      queueService,
    } as any)
    registerFlow('dsl', async () => {})
    const service = new LeasedWorkflowService(leases)
    const released = async (runId: string) => {
      const lease = await leases.acquire(`workflow-run:${runId}`, 'p', 1000)
      await leases.release(lease!)
    }
    const done = await service.createRun('flow', {}, false, 'flow-hash', {
      type: 'test',
    })
    await service.updateRunStatus(done, 'completed', 'ok')
    const running = await service.createRun('flow', {}, false, 'flow-hash', {
      type: 'test',
    })
    await released(done)
    await released(running)
    await released('no-such-run')

    await service.recoverWorkflows({ startup: false })

    const left = await leases.listReleased!('workflow-run:', undefined, 100)
    assert.deepEqual(left, [`workflow-run:${running}`])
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

describe('LeaseRetryCoalescer', () => {
  test('a duplicate inside the retry delay is dropped, one after it re-arms', () => {
    let now = 0
    const retries = new LeaseRetryCoalescer(() => now, 1000)
    assert.equal(retries.arm('run'), true)
    assert.equal(retries.arm('run'), false)
    now = 999
    assert.equal(retries.arm('run'), false)
    now = 1000
    assert.equal(retries.arm('run'), true)
  })

  test('the queued retry itself is never dropped, even delivered early', () => {
    let now = 0
    const retries = new LeaseRetryCoalescer(() => now, 1000)
    assert.equal(retries.arm('run'), true)
    now = 400 // the queue judged its delay on another clock
    assert.equal(retries.arm('run'), false, 'a plain duplicate is dropped')
    assert.equal(retries.arm('run', undefined, true), true, 'the retry passes')
    now = 500
    assert.equal(retries.arm('run'), false, 'and it re-armed the window')
  })

  test('a duplicate awaiting one step never folds into a retry for another', () => {
    const retries = new LeaseRetryCoalescer(() => 0, 1000)
    assert.equal(retries.arm('run', { stepName: 'a', attempt: 1 }), true)
    assert.equal(retries.arm('run', { stepName: 'a', attempt: 1 }), false)
    assert.equal(retries.arm('run', { stepName: 'b', attempt: 1 }), true)
    assert.equal(retries.arm('run', { stepName: 'a', attempt: 2 }), true)
    assert.equal(retries.arm('run'), true, 'the run-level key is its own')
  })

  test('clear forgets the entry, scoped to the same key', () => {
    const retries = new LeaseRetryCoalescer(() => 0, 1000)
    retries.arm('run')
    retries.arm('run', { stepName: 'a', attempt: 1 })
    retries.clear('run')
    assert.equal(retries.arm('run'), true)
    assert.equal(retries.arm('run', { stepName: 'a', attempt: 1 }), false)
  })

  test('a requeue that fails un-arms, so the retry of that message is not dropped', async () => {
    pikkuState(null, 'package', 'singletonServices', {
      logger: logs().logger,
    } as any)
    const retries = new LeaseRetryCoalescer(() => 0, 1000)
    await assert.rejects(
      retries.requeueOnce(async () => {
        throw new Error('queue down')
      }, 'run'),
      /queue down/
    )
    assert.equal(retries.size, 0)
  })

  test('an entry whose retry never came back is pruned after twice the delay', () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    try {
      const retries = new LeaseRetryCoalescer(() => 5, 1000)
      retries.arm('a')
      retries.arm('b')
      assert.equal(retries.size, 2)
      mock.timers.tick(1999)
      assert.equal(retries.size, 2)
      mock.timers.tick(1)
      assert.equal(retries.size, 0)
    } finally {
      mock.timers.reset()
    }
  })

  test('a pruning timer does not delete an entry armed again since', () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    try {
      let now = 0
      const retries = new LeaseRetryCoalescer(() => now, 1000)
      retries.arm('a')
      now = 1500
      mock.timers.tick(1500)
      assert.equal(retries.arm('a'), true)
      mock.timers.tick(500)
      assert.equal(retries.size, 1, 'the first timer removed the newer entry')
    } finally {
      mock.timers.reset()
    }
  })
})

describe('sweepRunLeases', () => {
  const release = async (leases: InMemoryLeaseService, key: string) => {
    const lease = await leases.acquire(key, 'p', 1000)
    await leases.release(lease!)
  }

  test('deletes released rows of runs that are over or missing, in batches', async () => {
    const leases = new InMemoryLeaseService()
    const total = RUN_LEASE_SWEEP_BATCH * 2 + 50
    for (let i = 0; i < total; i++) {
      await release(leases, `workflow-run:r${String(i).padStart(4, '0')}`)
    }
    await release(leases, 'workflow-step:r0000:x')
    const live = await leases.acquire('workflow-run:live', 'p', 60_000)
    let forgetCalls = 0
    const forgetReleased = leases.forgetReleased.bind(leases)
    leases.forgetReleased = async (keys) => {
      forgetCalls++
      assert.ok(keys.length <= RUN_LEASE_SWEEP_BATCH)
      return forgetReleased(keys)
    }

    const { forgotten, next } = await sweepRunLeases(leases, async (id) =>
      id === 'r0001' ? 'running' : id.startsWith('r') ? 'completed' : undefined
    )

    assert.equal(forgotten, total - 1)
    assert.equal(next, undefined)
    assert.equal(forgetCalls, 3)
    assert.deepEqual(
      await leases.listReleased!('workflow-run:', undefined, 10),
      ['workflow-run:r0001']
    )
    assert.equal(
      (await leases.listReleased!('workflow-step:', undefined, 10)).length,
      1,
      'a key outside the prefix was touched'
    )
    assert.equal((await leases.get('workflow-run:live'))?.holder, live!.holder)
  })

  test('looks statuses up a few at a time, not one by one', async () => {
    const leases = new InMemoryLeaseService()
    for (let i = 0; i < 100; i++) {
      await release(leases, `workflow-run:r${String(i).padStart(3, '0')}`)
    }
    let running = 0
    let peak = 0
    await sweepRunLeases(leases, async () => {
      peak = Math.max(peak, ++running)
      await new Promise((resolve) => setImmediate(resolve))
      running--
      return 'completed'
    })
    assert.ok(peak > 1, 'lookups ran one after another')
    assert.ok(peak <= RUN_LEASE_SWEEP_LOOKUPS)
  })

  test('hands back where to resume when the pass reaches its cap', async () => {
    const leases = new InMemoryLeaseService()
    for (let i = 0; i < 1_500; i++) {
      await release(leases, `workflow-run:r${String(i).padStart(4, '0')}`)
    }
    const first = await sweepRunLeases(leases, async () => 'running')
    assert.equal(first.forgotten, 0)
    assert.ok(first.next)
    const second = await sweepRunLeases(
      leases,
      async () => 'completed',
      first.next
    )
    assert.equal(second.forgotten, 1_500 - 1_000)
    assert.equal(second.next, undefined)
  })

  test('does nothing on a lease service that cannot list released rows', async () => {
    const leases = { acquire: async () => null } as unknown as LeaseService
    assert.deepEqual(await sweepRunLeases(leases, async () => undefined), {
      forgotten: 0,
      next: undefined,
    })
  })
})
