import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { InMemoryWorkflowService } from '../../../src/wirings/workflow/in-memory-workflow-service.js'
import { PikkuWorkflowService } from '../../../src/wirings/workflow/pikku-workflow-service.js'
import { InMemoryLeaseService } from '../../../src/services/in-memory-lease-service.js'
import {
  LeaseTakenError,
  type LeaseService,
} from '../../../src/services/lease-service.js'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'

const silentLogger = { error() {}, info() {}, warn() {}, debug() {} }

/** In-memory storage behind the base run lease, as a persistent store has. */
class LeasedWorkflowService extends InMemoryWorkflowService {
  protected override readonly leaseService: LeaseService | undefined

  constructor(leaseService: LeaseService) {
    super()
    this.leaseService = leaseService
  }

  override withRunLease<T>(id: string, fn: () => Promise<T>): Promise<T> {
    return PikkuWorkflowService.prototype.withRunLease.call(this, id, fn)
  }
}

const registerFlow = (body: (...args: any[]) => Promise<unknown>) => {
  pikkuState(null, 'workflows', 'meta', {
    flow: {
      name: 'flow',
      pikkuFuncId: 'flow',
      source: 'dsl',
      graphHash: 'flow-hash',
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

describe('two passes over one run in one process', () => {
  beforeEach(() => {
    resetPikkuState()
    pikkuState(null, 'package', 'singletonServices', {
      logger: silentLogger,
      queueService: { add: async () => 'job' },
    } as any)
  })

  test('the pass the lease turns away leaves the other pass its step numbering', async () => {
    let reachedGate!: () => void
    const atGate = new Promise<void>((resolve) => (reachedGate = resolve))
    let openGate!: () => void
    const gate = new Promise<void>((resolve) => (openGate = resolve))

    registerFlow(async (_services, _data, wire) => {
      await wire.workflow.do('Step', async () => 'first')
      reachedGate()
      await gate
      await wire.workflow.do('Step', async () => 'second')
    })
    const service = new LeasedWorkflowService(new InMemoryLeaseService())
    const runId = await service.createRun('flow', {}, false, 'flow-hash', {
      type: 'test',
    })

    const firstPass = service.runWorkflowJob(runId, {} as any)
    await atGate
    await assert.rejects(
      service.runWorkflowJob(runId, {} as any),
      LeaseTakenError
    )
    openGate()
    await firstPass

    const steps = (await service.getStepInstances(runId)).map(
      (step) => step.stepName
    )
    assert.deepEqual(
      steps,
      ['Step', 'Step#1'],
      'the second pass reset the first pass numbering, so its second Step replayed the first'
    )
  })
  test('a pass reads the run fresh, not from the replay a worker still in this process holds', async () => {
    let ran = false
    registerFlow(async (_services, _data, wire) => {
      await wire.workflow.do('New', async () => {
        ran = true
        return 'done'
      })
    })
    const service = new LeasedWorkflowService(new InMemoryLeaseService())
    const runId = await service.createRun('flow', {}, false, 'flow-hash', {
      type: 'test',
    })
    await service.updateRunStatus(runId, 'running')

    // A queued step worker in this process holds the run's context, with the
    // run it read while the run was still running.
    const context = (service as any).runContexts.enter(runId)
    context.replay = { run: { ...(await service.getRun(runId))! } }
    await service.updateRunStatus(runId, 'cancelled')

    await service.runWorkflowJob(runId, {} as any).catch(() => {})

    assert.equal(
      ran,
      false,
      'the pass routed on a cancelled run it read as running'
    )
  })
})
