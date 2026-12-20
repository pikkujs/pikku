import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { InMemoryWorkflowService } from '@pikku/core/services/in-memory-workflow'
import { defineServiceTests } from '../../src/index.js'

defineServiceTests({
  name: 'in-memory',
  services: {
    workflowSummary: async () => {
      const service = new InMemoryWorkflowService()
      return {
        workflowService: service,
        runService: service,
        backdate: async (runId, createdAt, updatedAt) => {
          const run = await service.getRun(runId)
          if (!run) throw new Error(`no run ${runId}`)
          run.createdAt = createdAt
          if (updatedAt) run.updatedAt = updatedAt
        },
      }
    },
  },
})

const wire = { type: 'test' }
const DAY = 24 * 60 * 60 * 1000

describe('InMemoryWorkflowService accounting', () => {
  test('a payload JSON cannot hold is stored, and counts as nothing', async () => {
    const service = new InMemoryWorkflowService()
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    const runId = await service.createRun(
      'accounting-bigint',
      { amount: 1n },
      false,
      'hash',
      wire
    )
    const step = await service.insertStepState(runId, 'charge', 'charge', {
      amount: 2n,
    })
    await service.setStepResult(step.stepId, cyclic)
    await service.updateRunStatus(runId, 'completed', { total: 3n })
    assert.equal((await service.getRun(runId))?.status, 'completed')
    await service.recountStorage({ workflowName: 'accounting-bigint' })
  })

  test('an empty run id is still one run, counted once', async () => {
    const service = new InMemoryWorkflowService()
    for (let i = 0; i < 2; i++) {
      await service.createRun('accounting-empty-id', {}, false, 'hash', wire, {
        runId: '',
      })
    }
    const [summary] = await service.getWorkflowSummary({
      since: new Date(Date.now() - DAY),
    })
    assert.equal(summary?.total, 1)
    assert.equal(summary?.storage?.runs, 1)
    await service.deleteRun('')
    const after = await service.getWorkflowSummary({
      since: new Date(Date.now() - DAY),
    })
    assert.equal(after[0]?.storage?.runs ?? 0, 0)
  })

  test('deleting a run drops the data of its superseded retry attempts', async () => {
    const service = new InMemoryWorkflowService()
    const runId = await service.createRun(
      'accounting-retry',
      {},
      false,
      'hash',
      wire
    )
    const step = await service.insertStepState(runId, 'charge', 'charge', {
      amount: 1,
    })
    await service.setStepError(step.stepId, new Error('declined'))
    await service.createRetryAttempt(step.stepId, 'pending')
    await service.deleteRun(runId)
    assert.equal((service as any).stepData.size, 0)
  })

  test('clearRuns judges the run in the map, not a stale snapshot', async () => {
    const service = new InMemoryWorkflowService()
    const workflow = 'accounting-snapshot'
    const ids: string[] = []
    for (let i = 0; i < 2; i++) {
      const runId = await service.createRun(workflow, {}, false, 'hash', wire, {
        runId: `${workflow}-${i}`,
      })
      await service.updateRunStatus(runId, 'completed', { ok: true })
      ;(await service.getRun(runId))!.createdAt = new Date(
        Date.now() - 10 * DAY
      )
      ids.push(runId)
    }
    // While the first delete is awaited, the second run is replaced by a new, running one.
    const deleteRun = service.deleteRun.bind(service)
    let replaced = false
    service.deleteRun = async (id: string) => {
      const result = await deleteRun(id)
      if (!replaced) {
        replaced = true
        await deleteRun(ids[1]!)
        await service.createRun(workflow, {}, false, 'hash', wire, {
          runId: ids[1],
        })
      }
      return result
    }
    const deleted = await service.clearRuns({
      workflowName: workflow,
      olderThan: new Date(Date.now() - DAY),
    })
    assert.equal(deleted, 1)
    assert.equal((await service.getRun(ids[1]!))?.status, 'running')
  })
})
