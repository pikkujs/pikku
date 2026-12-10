import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { InMemoryWorkflowService } from '../../../src/wirings/workflow/in-memory-workflow-service.js'
import { pikkuState, resetPikkuState } from '../../../src/pikku-state.js'

const silentLogger = { error() {}, info() {}, warn() {}, debug() {} }

let bodyRuns = 0
const registerFlow = () => {
  const body = async () => {
    bodyRuns++
    return 'done'
  }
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

describe('starting a workflow under a caller-chosen run id', () => {
  let service: InMemoryWorkflowService
  const rpc = { rpcWithWire: async () => 'unused' }

  beforeEach(() => {
    resetPikkuState()
    pikkuState(null, 'package', 'singletonServices', {
      logger: silentLogger,
    } as any)
    bodyRuns = 0
    registerFlow()
    service = new InMemoryWorkflowService()
  })

  test('the run is created under that id', async () => {
    const { runId } = await service.startWorkflow(
      'flow',
      {},
      { type: 'test' },
      rpc as any,
      { runId: 'chosen-id' }
    )
    assert.equal(runId, 'chosen-id')
    assert.equal((await service.getRun('chosen-id'))?.workflow, 'flow')
  })

  test('starting it again returns the same run and creates no second one', async () => {
    const first = await service.startWorkflow(
      'flow',
      {},
      { type: 'test' },
      rpc as any,
      { runId: 'chosen-id' }
    )
    const again = await service.startWorkflow(
      'flow',
      {},
      { type: 'test' },
      rpc as any,
      { runId: 'chosen-id' }
    )
    assert.equal(again.runId, first.runId)
    assert.equal((await service.listRuns()).length, 1)
    // The first start ran it to the end; a second start must not reset it.
    const run = await service.getRun('chosen-id')
    assert.equal(run?.status, 'completed')
    assert.equal(run?.output, 'done')
    assert.equal(bodyRuns, 1, 'the second start ran the workflow again')
  })

  test('without an id every start is its own run', async () => {
    await service.startWorkflow('flow', {}, { type: 'test' }, rpc as any)
    await service.startWorkflow('flow', {}, { type: 'test' }, rpc as any)
    assert.equal((await service.listRuns()).length, 2)
  })
})
