import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import { addWorkflow } from '../../../src/wirings/workflow/dsl/workflow-runner.js'
import { InMemoryWorkflowService } from '../../../src/wirings/workflow/in-memory-workflow-service.js'
import {
  declareWorkflowOrchestratorQueue,
  orchestratorQueueName,
} from '../../../src/wirings/workflow/workflow-queue-routing.js'

const SHARED = 'pikku-workflow-orchestrator'
const DEDICATED = 'wf-orchestrator-studio-intake-run'

const registerMeta = (name: string) => {
  pikkuState(null, 'workflows', 'meta')[name] = {
    name,
    pikkuFuncId: `workflow_${name}`,
    source: 'dsl',
  } as never
}

const boot = () => {
  const workflowService = new InMemoryWorkflowService()
  pikkuState(null, 'package', 'singletonServices', {
    logger: { error() {}, info() {}, warn() {}, debug() {} },
    workflowService,
  } as never)
  return workflowService
}

beforeEach(() => {
  resetPikkuState()
})

describe('addWorkflow dedicatedQueue', () => {
  test('without the option a run-time workflow routes to the shared queue', () => {
    boot()
    registerMeta('studioIntakeRun')
    addWorkflow('studioIntakeRun', { func: async () => {} })

    assert.equal(
      orchestratorQueueName('per-workflow', 'studioIntakeRun'),
      SHARED
    )
    assert.equal(pikkuState(null, 'queue', 'meta')[DEDICATED], undefined)
  })

  test('the option declares the queue and wires it on a service that already wired', () => {
    boot()
    registerMeta('studioIntakeRun')
    addWorkflow('studioIntakeRun', { func: async () => {} }, null, {
      dedicatedQueue: true,
    })

    assert.deepEqual(pikkuState(null, 'queue', 'meta')[DEDICATED], {
      name: DEDICATED,
      pikkuFuncId: 'pikkuWorkflowOrchestrator:studioIntakeRun',
    })
    assert.equal(
      orchestratorQueueName('per-workflow', 'studioIntakeRun'),
      DEDICATED
    )
    assert.ok(
      pikkuState(null, 'queue', 'registrations').has(DEDICATED),
      'a worker is registered for the dedicated queue'
    )
  })

  test('declaring twice leaves one queue and one worker', () => {
    boot()
    registerMeta('studioIntakeRun')
    const declare = () => declareWorkflowOrchestratorQueue('studioIntakeRun')

    assert.equal(declare(), DEDICATED)
    const worker = pikkuState(null, 'queue', 'registrations').get(DEDICATED)
    assert.equal(declare(), DEDICATED)
    assert.equal(
      pikkuState(null, 'queue', 'registrations').get(DEDICATED),
      worker
    )
  })

  test('other workflows keep the shared queue', () => {
    boot()
    registerMeta('studioIntakeRun')
    registerMeta('somethingElse')
    declareWorkflowOrchestratorQueue('studioIntakeRun')

    assert.equal(orchestratorQueueName('per-workflow', 'somethingElse'), SHARED)
  })

  test('the shared-groups strategy still uses the shared queue', () => {
    boot()
    declareWorkflowOrchestratorQueue('studioIntakeRun')

    assert.equal(
      orchestratorQueueName('shared-groups', 'studioIntakeRun'),
      SHARED
    )
  })

  test('declaring before any service exists records the queue for the service to wire later', () => {
    declareWorkflowOrchestratorQueue('studioIntakeRun')
    assert.ok(pikkuState(null, 'queue', 'meta')[DEDICATED])
    assert.equal(
      pikkuState(null, 'queue', 'registrations').has(DEDICATED),
      false
    )

    boot().wireQueueWorkers()
    assert.ok(pikkuState(null, 'queue', 'registrations').has(DEDICATED))
  })

  test('an addon workflow (non-root package) is left alone', () => {
    boot()
    pikkuState('addon', 'workflows', 'meta')['remoteFlow'] = {
      name: 'remoteFlow',
      pikkuFuncId: 'workflow_remoteFlow',
    } as never
    addWorkflow('remoteFlow', { func: async () => {} }, 'addon', {
      dedicatedQueue: true,
    })

    assert.equal(
      pikkuState(null, 'queue', 'meta')['wf-orchestrator-remote-flow'],
      undefined
    )
  })
})
