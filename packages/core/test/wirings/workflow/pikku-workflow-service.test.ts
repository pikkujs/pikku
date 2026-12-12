import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import type { StandardSchemaV1 } from '@standard-schema/spec'

import { InMemoryWorkflowService } from '../../../src/wirings/workflow/in-memory-workflow-service.js'
import { QueuedWorkflowHarness } from '../../support/queued-workflow-harness.js'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'
import { addWorkflow } from '../../../src/wirings/workflow/dsl/workflow-runner.js'
import {
  WorkflowApprovalResolvedError,
  WorkflowSuspendedException,
} from '../../../src/wirings/workflow/workflow-errors.js'
import type { PikkuWorkflowWire } from '../../../src/wirings/workflow/workflow.types.js'

describe('pikku-workflow-service worker registration', () => {
  test('registers sleeper function metadata after wireQueueWorkers', () => {
    resetPikkuState()

    const ws = new InMemoryWorkflowService()
    ws.wireQueueWorkers()

    const functionMeta = pikkuState(null, 'function', 'meta')
    assert.deepEqual(functionMeta.pikkuWorkflowSleeper, {
      pikkuFuncId: 'pikkuWorkflowSleeper',
      sessionless: true,
      functionType: 'helper',
      inputSchemaName: null,
      outputSchemaName: null,
    })
  })
})

describe('pikku-workflow-service per-workflow queue warning', () => {
  type WorkflowEntry = {
    name: string
    source?: 'dsl' | 'scenario'
    nodes?: Record<string, unknown>
  }
  const graphWorkflow = (name: string): WorkflowEntry => ({
    name,
    nodes: { step: { nodeId: 'step', rpcName: 'doStep' } },
  })

  const registerWorkflows = (
    workflows: WorkflowEntry[],
    perWorkflowQueues: string[] = []
  ) => {
    const metaState = pikkuState(null, 'workflows', 'meta')
    for (const { name, source = 'dsl', nodes } of workflows) {
      metaState[name] = {
        name,
        pikkuFuncId: name,
        source,
        graphHash: `${name}-hash`,
        ...(nodes ? { nodes } : {}),
      } as any
    }

    const queueMeta = pikkuState(null, 'queue', 'meta')
    for (const queueName of perWorkflowQueues) {
      queueMeta[queueName] = {
        pikkuFuncId: queueName,
        name: queueName,
      } as any
    }
  }

  const setup = (
    workflows: WorkflowEntry[],
    perWorkflowQueues: string[] = []
  ) => {
    resetPikkuState()
    const warnings: string[] = []
    pikkuState(null, 'package', 'singletonServices', {
      logger: {
        error: () => {},
        info: () => {},
        debug: () => {},
        warn: (message: string) => warnings.push(message),
      },
    } as any)
    registerWorkflows(workflows, perWorkflowQueues)
    return warnings
  }

  const captureConsoleWarn = (run: () => void): string[] => {
    const warnings: string[] = []
    const original = console.warn
    console.warn = (message: string) => warnings.push(message)
    try {
      run()
    } finally {
      console.warn = original
    }
    return warnings
  }

  test('warns when workflows exist but no per-workflow orchestrator queue is registered', () => {
    const warnings = setup([graphWorkflow('someWorkflow')])

    new InMemoryWorkflowService().wireQueueWorkers()

    assert.ok(
      warnings.some((w) => /no per-workflow orchestrator queues/.test(w)),
      `expected a per-workflow queue warning, got: ${JSON.stringify(warnings)}`
    )
  })

  test('does not warn when per-workflow orchestrator queues are present', () => {
    const warnings = setup(
      [graphWorkflow('someWorkflow')],
      ['wf-orchestrator-some-workflow']
    )

    new InMemoryWorkflowService().wireQueueWorkers()

    assert.ok(
      !warnings.some((w) => /no per-workflow orchestrator queues/.test(w)),
      `expected no warning, got: ${JSON.stringify(warnings)}`
    )
  })

  test('does not warn when the app registers no workflows at all', () => {
    const warnings = setup([])

    new InMemoryWorkflowService().wireQueueWorkers()

    assert.ok(
      !warnings.some((w) => /no per-workflow orchestrator queues/.test(w)),
      `expected no warning, got: ${JSON.stringify(warnings)}`
    )
  })

  test('does not warn for workflows the inspector gives no queue: runtime-registered ones and scenarios', () => {
    const warnings = setup([
      { name: 'runtime.registered' },
      { ...graphWorkflow('signupScenario'), source: 'scenario' },
    ])

    new InMemoryWorkflowService().wireQueueWorkers()

    assert.ok(
      !warnings.some((w) => /no per-workflow orchestrator queues/.test(w)),
      `expected no warning, got: ${JSON.stringify(warnings)}`
    )
  })

  test('wiring queues before singleton services exist does not throw, and warns on the console', () => {
    resetPikkuState()
    registerWorkflows([graphWorkflow('someWorkflow')])

    const warnings = captureConsoleWarn(() => {
      new InMemoryWorkflowService().wireQueueWorkers()
    })

    assert.ok(
      pikkuState(null, 'function', 'functions').has('pikkuWorkflowOrchestrator')
    )
    assert.ok(
      warnings.some((w) => /no per-workflow orchestrator queues/.test(w)),
      `expected a console warning, got: ${JSON.stringify(warnings)}`
    )
  })
})

describe('pikku-workflow-service run-level inline', () => {
  test('workflow runs inline (and queues nothing) when no queue service is configured', async () => {
    const ws = new InMemoryWorkflowService()
    const workflowName = 'testRunInlineNoQueue'
    const graphHash = 'run-inline-no-queue-hash'

    pikkuState(null, 'package', 'singletonServices', {
      logger: {
        error: () => {},
        info: () => {},
        warn: () => {},
        debug: () => {},
      },
    } as any)

    const metaState = pikkuState(null, 'workflows', 'meta')
    metaState[workflowName] = {
      name: workflowName,
      pikkuFuncId: workflowName,
      source: 'dsl',
      graphHash,
    }

    const functionMetaState = pikkuState(null, 'function', 'meta')
    functionMetaState[workflowName] = {
      name: workflowName,
      sessionless: true,
      permissions: [],
    } as any

    addWorkflow(workflowName, {
      func: async () => {
        return { ok: true }
      },
    })

    const { runId } = await ws.startWorkflow(workflowName, {}, {}, {})

    const run = await ws.getRun(runId)
    assert.equal(run?.inline, true, 'run should be marked as inline')

    delete metaState[workflowName]
    delete functionMetaState[workflowName]
    pikkuState(null, 'workflows', 'registrations').delete(workflowName)
  })

  test('workflow is dispatched to the queue when a queueService exists', async () => {
    const ws = new InMemoryWorkflowService()
    const workflowName = 'testNonInlineMetaFlag'
    const graphHash = 'non-inline-meta-hash'

    let queued = false
    pikkuState(null, 'package', 'singletonServices', {
      queueService: {
        add: async () => {
          queued = true
        },
      },
    } as any)

    const metaState = pikkuState(null, 'workflows', 'meta')
    metaState[workflowName] = {
      name: workflowName,
      pikkuFuncId: workflowName,
      source: 'dsl',
      graphHash,
    }

    const functionMetaState = pikkuState(null, 'function', 'meta')
    functionMetaState[workflowName] = {
      name: workflowName,
      sessionless: true,
      permissions: [],
    } as any

    addWorkflow(workflowName, {
      func: async () => {
        return { ok: true }
      },
    })

    await ws.startWorkflow(workflowName, {}, {})

    await new Promise((r) => setTimeout(r, 50))

    assert.equal(queued, true, 'workflow should have been queued')

    delete metaState[workflowName]
    delete functionMetaState[workflowName]
    pikkuState(null, 'workflows', 'registrations').delete(workflowName)
  })
})

describe('pikku-workflow-service per-function step dispatch', () => {
  class TestWorkflowService extends InMemoryWorkflowService {
    public callDispatchStep(rpcName: string, runId = 'run-1') {
      return this.dispatchStep(runId, 'step-1', rpcName, {})
    }
    public markInline(runId: string) {
      this.registerInlineRun(runId)
    }
  }

  const setupFunction = (rpcName: string, workflowQueued?: boolean) => {
    pikkuState(null, 'rpc', 'meta')[rpcName] = rpcName as any
    pikkuState(null, 'function', 'meta')[rpcName] = {
      pikkuFuncId: rpcName,
      sessionless: true,
      ...(workflowQueued === undefined ? {} : { workflowQueued }),
    } as any
  }

  const cleanup = (rpcName: string) => {
    delete pikkuState(null, 'rpc', 'meta')[rpcName]
    delete pikkuState(null, 'function', 'meta')[rpcName]
  }

  test('default (inline) step is NOT dispatched to the queue', async () => {
    const ws = new TestWorkflowService()
    let queued = false
    pikkuState(null, 'package', 'singletonServices', {
      logger: { error() {}, info() {}, warn() {}, debug() {} },
      queueService: {
        add: async () => {
          queued = true
        },
      },
    } as any)

    setupFunction('defaultInlineStep')
    const dispatched = await ws.callDispatchStep('defaultInlineStep')
    assert.equal(dispatched, false, 'default step should run inline')
    assert.equal(queued, false, 'default step should not queue')
    cleanup('defaultInlineStep')
  })

  test('workflowQueued: true step IS dispatched to the queue when a queueService exists', async () => {
    const ws = new TestWorkflowService()
    let queued = false
    pikkuState(null, 'package', 'singletonServices', {
      logger: { error() {}, info() {}, warn() {}, debug() {} },
      queueService: {
        add: async () => {
          queued = true
        },
      },
    } as any)

    setupFunction('queuedStep', true)
    const dispatched = await ws.callDispatchStep('queuedStep')
    assert.equal(dispatched, true, 'workflowQueued step should dispatch')
    assert.equal(queued, true, 'workflowQueued step should queue')
    cleanup('queuedStep')
  })

  const setupWorkflow = (name: string) => {
    pikkuState(null, 'workflows', 'meta')[name] = {
      name,
      pikkuFuncId: name,
      graphHash: 'hash',
    } as any
  }

  const cleanupWorkflow = (name: string) => {
    delete pikkuState(null, 'workflows', 'meta')[name]
  }

  test('a step naming a workflow queues even though it is unmarked', async () => {
    const ws = new TestWorkflowService()
    let queued = false
    pikkuState(null, 'package', 'singletonServices', {
      logger: { error() {}, info() {}, warn() {}, debug() {} },
      queueService: {
        add: async () => {
          queued = true
        },
      },
    } as any)

    setupWorkflow('childWorkflowStep')
    const dispatched = await ws.callDispatchStep('childWorkflowStep')
    assert.equal(dispatched, true, 'a child workflow should dispatch')
    assert.equal(queued, true, 'a child workflow should queue')
    cleanupWorkflow('childWorkflowStep')
  })

  test('a step naming a workflow stays inline when the parent run is inline', async () => {
    const ws = new TestWorkflowService()
    let queued = false
    pikkuState(null, 'package', 'singletonServices', {
      logger: { error() {}, info() {}, warn() {}, debug() {} },
      queueService: {
        add: async () => {
          queued = true
        },
      },
    } as any)

    setupWorkflow('childOfInlineParent')
    ws.markInline('inline-parent')
    const dispatched = await ws.callDispatchStep(
      'childOfInlineParent',
      'inline-parent'
    )
    assert.equal(dispatched, false, 'an inline parent keeps its child inline')
    assert.equal(queued, false, 'an inline parent queues nothing')
    cleanupWorkflow('childOfInlineParent')
  })

  test('a step naming a workflow stays inline when there is no queueService', async () => {
    const ws = new TestWorkflowService()
    pikkuState(null, 'package', 'singletonServices', {
      logger: { error() {}, info() {}, warn() {}, debug() {} },
    } as any)

    setupWorkflow('childWorkflowNoQueue')
    const dispatched = await ws.callDispatchStep('childWorkflowNoQueue')
    assert.equal(dispatched, false, 'no queue leaves the child inline')
    cleanupWorkflow('childWorkflowNoQueue')
  })

  test('workflowQueued: true step throws when no queueService is configured', async () => {
    const ws = new TestWorkflowService()
    pikkuState(null, 'package', 'singletonServices', {
      logger: { error() {}, info() {}, warn() {}, debug() {} },
    } as any)

    setupFunction('queuedStepNoQueue', true)
    await assert.rejects(
      () => ws.callDispatchStep('queuedStepNoQueue'),
      /workflowQueued: true.*no queue service/i
    )
    cleanup('queuedStepNoQueue')
  })
})

describe('pikku-workflow-service version mismatch fallback', () => {
  test('should fall back to stored graph for dsl workflow version mismatch', async () => {
    const ws = new InMemoryWorkflowService()
    const workflowName = 'testDslVersionMismatch'
    const oldHash = 'old-hash'
    const newHash = 'new-hash'

    pikkuState(null, 'package', 'singletonServices', {
      queueService: {
        add: async () => {},
      },
    } as any)

    const metaState = pikkuState(null, 'workflows', 'meta')
    metaState[workflowName] = {
      name: workflowName,
      pikkuFuncId: workflowName,
      source: 'dsl',
      graphHash: newHash,
    }

    await ws.upsertWorkflowVersion(
      workflowName,
      oldHash,
      {
        name: workflowName,
        pikkuFuncId: workflowName,
        source: 'dsl',
        graphHash: oldHash,
        nodes: {
          nodeA: { nodeId: 'nodeA', rpcName: 'doA', stepName: 'nodeA' },
        },
        entryNodeIds: ['nodeA'],
      },
      'dsl'
    )
    pikkuState(null, 'function', 'meta')[workflowName] = {
      pikkuFuncId: workflowName,
      name: workflowName,
      sessionless: true,
      permissions: [],
    } as any
    pikkuState(null, 'function', 'functions').set(workflowName, {
      func: async () => ({}),
    } as any)
    const runId = await ws.createRun(workflowName, {}, false, oldHash, {
      type: 'test',
    })

    await ws.runWorkflowJob(runId, { rpcWithWire: async () => ({}) })

    const step = await ws.getStepState(runId, 'nodeA')
    const run = await ws.getRun(runId)
    assert.notEqual(step.stepId, '')
    assert.equal(step.status, 'succeeded')
    assert.equal(run?.status, 'completed')

    delete metaState[workflowName]
  })

  test('should continue from stored graph version when hashes mismatch', async () => {
    const ws = new InMemoryWorkflowService()
    const workflowName = 'testGraphVersionMismatch'
    const oldHash = 'old-graph-hash'
    const newHash = 'new-graph-hash'

    const metaState = pikkuState(null, 'workflows', 'meta')
    metaState[workflowName] = {
      name: workflowName,
      pikkuFuncId: workflowName,
      source: 'graph',
      auth: false,
      graphHash: newHash,
      nodes: {
        changedNode: { nodeId: 'changedNode', rpcName: 'changedRpc' },
      },
      entryNodeIds: ['changedNode'],
    }

    await ws.upsertWorkflowVersion(
      workflowName,
      oldHash,
      {
        name: workflowName,
        pikkuFuncId: workflowName,
        source: 'graph',
        auth: false,
        graphHash: oldHash,
        nodes: {},
        entryNodeIds: [],
      },
      'graph'
    )

    const runId = await ws.createRun(workflowName, {}, false, oldHash, {
      type: 'test',
    })
    await ws.runWorkflowJob(runId, {})

    const run = await ws.getRun(runId)
    assert.equal(run?.status, 'completed')

    delete metaState[workflowName]
  })
})

describe('pikku-workflow-service executeWorkflowStep', () => {
  test('should set pending step to running before succeeding', async () => {
    const ws = new InMemoryWorkflowService()
    pikkuState(null, 'package', 'singletonServices', {
      queueService: {
        add: async () => {},
      },
    } as any)

    const runId = await ws.createRun(
      'pending-step-running',
      {},
      false,
      'hash',
      { type: 'test' }
    )
    await ws.insertStepState(runId, 'stepA', 'doStepA', { a: 1 })

    await ws.executeWorkflowStep(
      runId,
      'stepA',
      'doStepA',
      { a: 1 },
      {
        rpcWithWire: async () => ({ ok: true }),
      }
    )

    const step = await ws.getStepState(runId, 'stepA')
    assert.equal(step.status, 'succeeded')
    assert.ok(step.runningAt instanceof Date)
  })
})

describe('pikku-workflow-service suspend', () => {
  test('should set run status to suspended when workflow.suspend is called', async () => {
    const ws = new InMemoryWorkflowService()
    pikkuState(null, 'package', 'singletonServices', {
      queueService: {
        add: async () => {},
      },
    } as any)

    const workflowName = 'testSuspendWorkflow'
    const graphHash = 'suspend-hash'
    const metaState = pikkuState(null, 'workflows', 'meta')
    metaState[workflowName] = {
      name: workflowName,
      pikkuFuncId: workflowName,
      source: 'dsl',
      graphHash,
    }
    const functionMetaState = pikkuState(null, 'function', 'meta')
    functionMetaState[workflowName] = {
      name: workflowName,
      sessionless: true,
      permissions: [],
    } as any

    addWorkflow(workflowName, {
      func: async (
        _services: any,
        _data: any,
        { workflow }: { workflow: PikkuWorkflowWire }
      ) => {
        await workflow.suspend('Needs approval')
        return { ok: true }
      },
    })

    const runId = await ws.createRun(workflowName, {}, false, graphHash, {
      type: 'test',
    })
    await assert.rejects(
      ws.runWorkflowJob(runId, {}),
      (error: unknown) => error instanceof WorkflowSuspendedException
    )

    const run = await ws.getRun(runId)
    assert.equal(run?.status, 'suspended')
    assert.equal(run?.error?.code, 'WORKFLOW_SUSPENDED')
    assert.equal(run?.error?.message, 'Needs approval')

    await ws.resumeWorkflow(runId)
    await ws.runWorkflowJob(runId, {})
    const resumedRun = await ws.getRun(runId)
    assert.equal(resumedRun?.status, 'completed')
    assert.deepEqual(resumedRun?.output, { ok: true })

    delete metaState[workflowName]
    delete functionMetaState[workflowName]
    pikkuState(null, 'workflows', 'registrations').delete(workflowName)
  })

  test('should support multiple independent suspend points in one workflow', async () => {
    const ws = new InMemoryWorkflowService()
    pikkuState(null, 'package', 'singletonServices', {
      queueService: {
        add: async () => {},
      },
    } as any)

    const workflowName = 'testMultiSuspendWorkflow'
    const graphHash = 'multi-suspend-hash'
    const metaState = pikkuState(null, 'workflows', 'meta')
    metaState[workflowName] = {
      name: workflowName,
      pikkuFuncId: workflowName,
      source: 'dsl',
      graphHash,
    }
    const functionMetaState = pikkuState(null, 'function', 'meta')
    functionMetaState[workflowName] = {
      name: workflowName,
      sessionless: true,
      permissions: [],
    } as any

    addWorkflow(workflowName, {
      func: async (
        _services: any,
        _data: any,
        { workflow }: { workflow: PikkuWorkflowWire }
      ) => {
        await workflow.suspend('Building')
        await workflow.suspend('Awaiting approval')
        return { ok: true }
      },
    })

    const runId = await ws.createRun(workflowName, {}, false, graphHash, {
      type: 'test',
    })

    await assert.rejects(
      ws.runWorkflowJob(runId, {}),
      (error: unknown) => error instanceof WorkflowSuspendedException
    )
    let run = await ws.getRun(runId)
    assert.equal(run?.status, 'suspended')
    assert.equal(run?.error?.message, 'Building')

    await ws.resumeWorkflow(runId)
    await assert.rejects(
      ws.runWorkflowJob(runId, {}),
      (error: unknown) => error instanceof WorkflowSuspendedException
    )
    run = await ws.getRun(runId)
    assert.equal(run?.status, 'suspended')
    assert.equal(run?.error?.message, 'Awaiting approval')
    assert.equal(
      (await ws.getStepState(runId, '__workflow_suspend:Building')).status,
      'succeeded'
    )
    assert.equal(
      (await ws.getStepState(runId, '__workflow_suspend:Awaiting approval'))
        .status,
      'running'
    )

    await ws.resumeWorkflow(runId)
    await ws.runWorkflowJob(runId, {})
    run = await ws.getRun(runId)
    assert.equal(run?.status, 'completed')
    assert.deepEqual(run?.output, { ok: true })

    delete metaState[workflowName]
    delete functionMetaState[workflowName]
    pikkuState(null, 'workflows', 'registrations').delete(workflowName)
  })
})

const approvalDecisionSchema: StandardSchemaV1<
  { approved: boolean; comment?: string },
  { approved: boolean; comment?: string }
> = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate: (value: unknown) => {
      if (typeof value !== 'object' || value === null) {
        return { issues: [{ message: 'expected an object' }] }
      }
      const { approved, comment } = value as Record<string, unknown>
      if (typeof approved !== 'boolean') {
        return {
          issues: [
            { message: 'approved must be a boolean', path: ['approved'] },
          ],
        }
      }
      if (comment !== undefined && typeof comment !== 'string') {
        return {
          issues: [{ message: 'comment must be a string', path: ['comment'] }],
        }
      }
      return { value: { approved, ...(comment ? { comment } : {}) } }
    },
  },
}

const registerApprovalWorkflow = (
  workflowName: string,
  graphHash: string,
  func: (
    services: any,
    data: any,
    wire: { workflow: PikkuWorkflowWire }
  ) => Promise<any>
) => {
  pikkuState(null, 'package', 'singletonServices', {
    queueService: {
      add: async () => {},
    },
  } as any)

  const metaState = pikkuState(null, 'workflows', 'meta')
  metaState[workflowName] = {
    name: workflowName,
    pikkuFuncId: workflowName,
    source: 'dsl',
    graphHash,
  }
  const functionMetaState = pikkuState(null, 'function', 'meta')
  functionMetaState[workflowName] = {
    name: workflowName,
    sessionless: true,
    permissions: [],
  } as any

  addWorkflow(workflowName, { func })

  return () => {
    delete metaState[workflowName]
    delete functionMetaState[workflowName]
    pikkuState(null, 'workflows', 'registrations').delete(workflowName)
  }
}

describe('pikku-workflow-service approval', () => {
  test('resuming without a decision must NOT fall through the approval', async () => {
    const ws = new InMemoryWorkflowService()
    const workflowName = 'testApprovalNoFallthrough'
    const graphHash = 'approval-no-fallthrough'
    let bodyRuns = 0

    const cleanup = registerApprovalWorkflow(
      workflowName,
      graphHash,
      async (_services, _data, { workflow }) => {
        bodyRuns++
        const decision = await workflow.approval('Approve invoice', {
          schema: approvalDecisionSchema,
        })
        return { decision }
      }
    )

    const runId = await ws.createRun(workflowName, {}, false, graphHash, {
      type: 'test',
    })

    await assert.rejects(
      ws.runWorkflowJob(runId, {}),
      (error: unknown) => error instanceof WorkflowSuspendedException
    )
    assert.equal((await ws.getRun(runId))?.status, 'suspended')

    await ws.resumeWorkflow(runId)
    await assert.rejects(
      ws.runWorkflowJob(runId, {}),
      (error: unknown) => error instanceof WorkflowSuspendedException
    )
    assert.equal((await ws.getRun(runId))?.status, 'suspended')
    assert.equal(bodyRuns, 2)

    cleanup()
  })

  test('approveStep records a decision the workflow then returns', async () => {
    const ws = new InMemoryWorkflowService()
    const workflowName = 'testApprovalDecision'
    const graphHash = 'approval-decision'

    const cleanup = registerApprovalWorkflow(
      workflowName,
      graphHash,
      async (_services, _data, { workflow }) => {
        const decision = await workflow.approval('Approve invoice', {
          schema: approvalDecisionSchema,
        })
        return { decision }
      }
    )

    const runId = await ws.createRun(workflowName, {}, false, graphHash, {
      type: 'test',
    })
    await assert.rejects(
      ws.runWorkflowJob(runId, {}),
      (error: unknown) => error instanceof WorkflowSuspendedException
    )

    await ws.approveStep(runId, 'Approve invoice', {
      approved: true,
      comment: 'lgtm',
    })
    await ws.runWorkflowJob(runId, {})

    const run = await ws.getRun(runId)
    assert.equal(run?.status, 'completed')
    const decision = (run?.output as any)?.decision
    assert.equal(decision.status, 'decided')
    assert.deepEqual(decision.data, { approved: true, comment: 'lgtm' })

    cleanup()
  })

  test('a no is a decision: the gate settles and the workflow takes its branch', async () => {
    const ws = new InMemoryWorkflowService()
    const workflowName = 'testApprovalDeclined'
    const graphHash = 'approval-declined'

    const cleanup = registerApprovalWorkflow(
      workflowName,
      graphHash,
      async (_services, _data, { workflow }) => {
        const decision = await workflow.approval('Approve invoice', {
          schema: approvalDecisionSchema,
        })
        if (decision.status === 'decided' && !decision.data.approved) {
          return { outcome: 'declined' }
        }
        return { outcome: 'paid' }
      }
    )

    const runId = await ws.createRun(workflowName, {}, false, graphHash, {
      type: 'test',
    })
    await assert.rejects(
      ws.runWorkflowJob(runId, {}),
      (error: unknown) => error instanceof WorkflowSuspendedException
    )

    await ws.approveStep(runId, 'Approve invoice', { approved: false })
    await ws.runWorkflowJob(runId, {})

    const run = await ws.getRun(runId)
    assert.equal(run?.status, 'completed')
    assert.deepEqual(run?.output, { outcome: 'declined' })
    await assert.rejects(
      ws.approveStep(runId, 'Approve invoice', { approved: true }),
      (error: unknown) => error instanceof WorkflowApprovalResolvedError
    )

    cleanup()
  })

  test('a run waiting at a gate is found through the run service', async () => {
    const ws = new InMemoryWorkflowService()
    const workflowName = 'testApprovalWaiting'
    const graphHash = 'approval-waiting'

    const cleanup = registerApprovalWorkflow(
      workflowName,
      graphHash,
      async (_services, _data, { workflow }) => {
        await workflow.suspend('Waiting on the warehouse')
        await workflow.approval('Approve invoice', {
          schema: approvalDecisionSchema,
        })
        return {}
      }
    )

    const runId = await ws.createRun(workflowName, {}, false, graphHash, {
      type: 'test',
    })
    await assert.rejects(ws.runWorkflowJob(runId, {}))

    const gatesOf = async (id: string) =>
      (await ws.getRunSteps(id)).filter(
        (step) =>
          step.rpcName === 'pikkuWorkflowApproval' && step.status === 'running'
      )

    const [suspended] = await ws.listRuns({
      workflowName,
      status: 'suspended',
    })
    assert.equal(suspended?.id, runId)
    assert.equal(
      (await gatesOf(runId)).length,
      0,
      'a plain suspend is not waiting on an approval'
    )

    await ws.resumeWorkflow(runId)
    await assert.rejects(ws.runWorkflowJob(runId, {}))

    const [gate] = await gatesOf(runId)
    assert.equal(gate?.data.reason, 'Approve invoice')
    assert.equal((await ws.getRun(runId))?.status, 'suspended')

    await ws.approveStep(runId, gate.data.reason, { approved: true })
    await ws.runWorkflowJob(runId, {})
    assert.deepEqual(await gatesOf(runId), [])

    cleanup()
  })

  test('approveStep rejects a payload that fails the schema', async () => {
    const ws = new InMemoryWorkflowService()
    const workflowName = 'testApprovalSchema'
    const graphHash = 'approval-schema'

    const cleanup = registerApprovalWorkflow(
      workflowName,
      graphHash,
      async (_services, _data, { workflow }) => {
        const decision = await workflow.approval('Approve invoice', {
          schema: approvalDecisionSchema,
        })
        return { decision }
      }
    )

    const runId = await ws.createRun(workflowName, {}, false, graphHash, {
      type: 'test',
    })
    await assert.rejects(
      ws.runWorkflowJob(runId, {}),
      (error: unknown) => error instanceof WorkflowSuspendedException
    )

    await ws.approveStep(runId, 'Approve invoice', { approved: 'yes-please' })

    await assert.rejects(
      ws.runWorkflowJob(runId, {}),
      (error: unknown) => error instanceof WorkflowSuspendedException
    )
    assert.equal((await ws.getRun(runId))?.status, 'suspended')

    const state = await ws.getRunState(runId)
    assert.match(
      JSON.stringify(state),
      /approved/,
      'expected the validation failure to be recorded in run state'
    )

    await ws.approveStep(runId, 'Approve invoice', { approved: false })
    await ws.runWorkflowJob(runId, {})
    const run = await ws.getRun(runId)
    assert.equal(run?.status, 'completed')
    const decision = (run?.output as any)?.decision
    assert.equal(decision.status, 'decided')
    assert.deepEqual(decision.data, { approved: false })

    cleanup()
  })

  test('an expired approval returns { status: expired } instead of hanging', async () => {
    const ws = new InMemoryWorkflowService()
    const workflowName = 'testApprovalExpiry'
    const graphHash = 'approval-expiry'

    const cleanup = registerApprovalWorkflow(
      workflowName,
      graphHash,
      async (_services, _data, { workflow }) => {
        const decision = await workflow.approval('Approve invoice', {
          schema: approvalDecisionSchema,
          expiry: '200ms',
        })
        return { decision }
      }
    )

    const runId = await ws.createRun(workflowName, {}, false, graphHash, {
      type: 'test',
    })
    await assert.rejects(
      ws.runWorkflowJob(runId, {}),
      (error: unknown) => error instanceof WorkflowSuspendedException
    )

    // Long enough that a loaded runner still suspends before the approval
    // lapses; the first run expiring it outright never suspends at all.
    await new Promise((resolve) => setTimeout(resolve, 250))

    await ws.resumeWorkflow(runId)
    await ws.runWorkflowJob(runId, {})

    const run = await ws.getRun(runId)
    assert.equal(run?.status, 'completed')
    assert.deepEqual(run?.output, { decision: { status: 'expired' } })

    cleanup()
  })

  test('a decision arriving after the gate resolved is rejected, not dropped', async () => {
    const ws = new InMemoryWorkflowService()
    const workflowName = 'testApprovalAfterResolved'
    const graphHash = 'approval-after-resolved'

    const cleanup = registerApprovalWorkflow(
      workflowName,
      graphHash,
      async (_services, _data, { workflow }) => {
        const decision = await workflow.approval('Approve invoice', {
          schema: approvalDecisionSchema,
          expiry: '10ms',
        })
        return { decision }
      }
    )

    const runId = await ws.createRun(workflowName, {}, false, graphHash, {
      type: 'test',
    })
    await assert.rejects(
      ws.runWorkflowJob(runId, {}),
      (error: unknown) => error instanceof WorkflowSuspendedException
    )

    await new Promise((resolve) => setTimeout(resolve, 25))
    await ws.resumeWorkflow(runId)
    await ws.runWorkflowJob(runId, {})
    assert.equal((await ws.getRun(runId))?.status, 'completed')

    await assert.rejects(
      ws.approveStep(runId, 'Approve invoice', { approved: true }),
      (error: unknown) =>
        error instanceof WorkflowApprovalResolvedError &&
        error.payload.outcome === 'expired'
    )

    const run = await ws.getRun(runId)
    assert.deepEqual(run?.output, { decision: { status: 'expired' } })

    cleanup()
  })

  test('a decision that landed before expiry wins over the expiry', async () => {
    const ws = new InMemoryWorkflowService()
    const workflowName = 'testApprovalExpiryRace'
    const graphHash = 'approval-expiry-race'

    const cleanup = registerApprovalWorkflow(
      workflowName,
      graphHash,
      async (_services, _data, { workflow }) => {
        const decision = await workflow.approval('Approve invoice', {
          schema: approvalDecisionSchema,
          expiry: '250ms',
        })
        return { decision }
      }
    )

    const runId = await ws.createRun(workflowName, {}, false, graphHash, {
      type: 'test',
    })
    await assert.rejects(
      ws.runWorkflowJob(runId, {}),
      (error: unknown) => error instanceof WorkflowSuspendedException
    )

    await ws.approveStep(runId, 'Approve invoice', { approved: true })

    await new Promise((resolve) => setTimeout(resolve, 400))
    await ws.resumeWorkflow(runId)
    await ws.runWorkflowJob(runId, {})

    const run = await ws.getRun(runId)
    assert.equal(run?.status, 'completed')
    const decision = (run?.output as any)?.decision
    assert.equal(decision.status, 'decided')
    assert.deepEqual(decision.data, { approved: true })
    // Answered with no session, so there is nobody to name — but when the
    // answer arrived is recorded either way.
    assert.equal(decision.decidedBy, undefined)
    assert.ok(!Number.isNaN(Date.parse(decision.decidedAt)))

    cleanup()
  })
})

describe('pikku-workflow-service run identity on failure', () => {
  const runFailing = async (name: string) => {
    resetPikkuState()
    const ws = new InMemoryWorkflowService()
    pikkuState(null, 'package', 'singletonServices', {
      logger: { error() {}, info() {}, warn() {}, debug() {} },
    } as any)

    const metaState = pikkuState(null, 'workflows', 'meta')
    metaState[name] = {
      name,
      pikkuFuncId: name,
      source: 'scenario',
      graphHash: `${name}-hash`,
    } as any
    pikkuState(null, 'function', 'meta')[name] = {
      name,
      sessionless: true,
      permissions: [],
    } as any

    addWorkflow(name, {
      func: async () => {
        throw new Error('the scenario blew up')
      },
    } as any)

    const created: string[] = []
    let error: any
    try {
      await ws.startWorkflow(name, {}, {} as any, {}, {
        onRunCreated: (runId: string) => created.push(runId),
      } as any)
    } catch (e: any) {
      error = e
    }
    return { ws, created, error }
  }

  test('reports the run id of a run that fails inline', async () => {
    const { ws, created, error } = await runFailing('onRunCreatedFailing')

    assert.equal(error?.message, 'the scenario blew up')
    assert.equal(created.length, 1, 'the run existed, so its id must be known')
    const run = await ws.getRun(created[0]!)
    assert.equal(run?.status, 'failed')
    assert.equal(run?.error?.message, 'the scenario blew up')
  })

  for (const inline of [true, false]) {
    test(`reports the run id of a graph run started ${inline ? 'inline' : 'on the queue'}`, async () => {
      const h = new QueuedWorkflowHarness(new InMemoryWorkflowService())
      h.register('only', { ...h.ok(), queued: !inline })
      h.defineGraph('onRunCreatedGraph', 'only', { only: {} })
      const seenAtStep: Array<string | undefined> = []
      h.handlers.only!.forward = async () => void seenAtStep.push(created[0])

      const created: string[] = []
      const { runId } = await h.ws.startWorkflow(
        'onRunCreatedGraph',
        {},
        { type: 'test' },
        h.rpc as never,
        { inline, onRunCreated: (id) => created.push(id) }
      )
      await h.pump()

      assert.deepEqual(created, [runId])
      assert.deepEqual(seenAtStep, [runId], 'known before the first step ran')
    })
  }
})

describe('the production workflow service carries no scenario surface', () => {
  test('the virtual user client is not reachable from the workflow service module graph', async () => {
    const { readFileSync } = await import('node:fs')
    const source = readFileSync(
      new URL(
        '../../../src/wirings/workflow/pikku-workflow-service.ts',
        import.meta.url
      ),
      'utf8'
    )
    assert.ok(
      !source.includes('http-virtual-users'),
      'PikkuWorkflowService must not reference the HTTP virtual user client — it pulls the AI virtual user loop into every bundle'
    )
  })
})
