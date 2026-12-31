import { beforeEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { InMemoryWorkflowService } from '../../../src/wirings/workflow/in-memory-workflow-service.js'
import { rpcService } from '../../../src/wirings/rpc/rpc-runner.js'
import {
  getSingletonServices,
  pikkuState,
  resetPikkuState,
} from '../../../src/pikku-state.js'
import { defineBodyWorkflow } from '../../support/body-workflow.js'

const silentLogger = { error() {}, info() {}, warn() {}, debug() {} }

let bodyRuns = 0
const registerFlow = () =>
  defineBodyWorkflow('flow', async () => {
    bodyRuns++
    return 'done'
  })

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

  for (const operation of ['delete', 'close']) {
    test(`${operation} releases the RPC of a caller-chosen id`, async () => {
      const rpc = rpcService.getContextRPCService(getSingletonServices(), {})
      const { runId } = await service.startWorkflow(
        'flow',
        {},
        { type: 'test' },
        rpc,
        { runId: 'order:1', inline: true }
      )
      if (operation === 'delete') await service.deleteRun(runId)
      else await service.close()
      // A new run with this id has no in-memory caller. It must take the
      // queue path, which correctly fails on this queue-free host.
      await service.createRun(
        'flow',
        {},
        false,
        'hash',
        { type: 'test' },
        { runId }
      )
      await assert.rejects(
        service.resumeWorkflow(runId),
        /QueueService not configured/
      )
    })
  }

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

  test('a pinned start checks the name and graph before creation and on replay', async () => {
    const wire = { type: 'trigger', id: 'review' }
    const expectedWorkflow = { name: 'flow', graphHash: 'flow-hash' }
    const start = (graph = expectedWorkflow, source = wire) =>
      service.startWorkflow('flow', {}, source, rpc as any, {
        runId: 'fixed',
        expectedWorkflow: graph,
      })
    for (const existing of [false, true]) {
      await assert.rejects(
        start({ ...expectedWorkflow, graphHash: 'wrong' }),
        /version/i
      )
      await assert.rejects(
        start({ ...expectedWorkflow, name: 'other' }),
        /version/i
      )
      assert.equal(bodyRuns, existing ? 1 : 0)
      await start()
    }
    await assert.rejects(
      start(expectedWorkflow, { ...wire, id: 'other' }),
      /version/i
    )
    pikkuState(null, 'workflows', 'meta').flow.graphHash = 'new'
    await start()
    assert.equal(bodyRuns, 1)
    assert.equal((await service.getRun('fixed'))?.graphHash, 'flow-hash')
  })

  test('two concurrent starts cannot overwrite the same run', async () => {
    const start = () =>
      service.startWorkflow('flow', {}, { type: 'test' }, rpc as any, {
        runId: 'fixed',
      })
    const attempts = await Promise.all([start(), start()])
    assert.deepEqual(attempts, [{ runId: 'fixed' }, { runId: 'fixed' }])
    assert.equal(bodyRuns, 1)
    assert.equal((await service.listRuns()).length, 1)
  })

  test('concurrent pinned starts reject a different trigger origin', async () => {
    const start = (id: string) =>
      service.startWorkflow('flow', {}, { type: 'trigger', id }, rpc as any, {
        runId: 'shared',
        expectedWorkflow: { name: 'flow', graphHash: 'flow-hash' },
      })
    const results = await Promise.allSettled([start('first'), start('second')])
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
    const rejected = results.find((r) => r.status === 'rejected')
    assert.match(String(rejected?.reason), /origin/)
    assert.equal(bodyRuns, 1)
  })

  test('without an id every start is its own run', async () => {
    await service.startWorkflow('flow', {}, { type: 'test' }, rpc as any)
    await service.startWorkflow('flow', {}, { type: 'test' }, rpc as any)
    assert.equal((await service.listRuns()).length, 2)
  })
})
