import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { emptyWorkflowStatusCounts } from '@pikku/core/workflow'
import { getWorkflowSummary } from '../../src/functions/get-workflow-summary.function.js'
import { clearWorkflowRuns } from '../../src/functions/clear-workflow-runs.function.js'
import { recountWorkflowStorage } from '../../src/functions/recount-workflow-storage.function.js'

const run = (
  fn: { func: (...args: any[]) => unknown },
  ...args: unknown[]
): Promise<any> => fn.func(...args) as Promise<any>

const wire = {} as never

const summary = (workflow: string) => ({
  workflow,
  counts: emptyWorkflowStatusCounts(),
  total: 0,
  runningNow: 0,
  lastStartedAt: null,
  failedSteps: [],
})

const servicesRecording = () => {
  const calls: Record<string, any[]> = {}
  const record =
    (name: string, result: unknown) => async (options: unknown) => {
      ;(calls[name] ??= []).push(options)
      return result
    }
  return {
    calls,
    services: {
      workflowRunService: {
        getWorkflowSummary: record('getWorkflowSummary', [
          summary('spindle:extract'),
          summary('spindle2:extract'),
          summary('plain'),
        ]),
        clearRuns: record('clearRuns', 4),
        recountStorage: record('recountStorage', { workflows: 2 }),
      },
    } as never,
  }
}

describe('getWorkflowSummary', () => {
  test('hands the store `since` as a date', async () => {
    const { services, calls } = servicesRecording()
    const result = await run(
      getWorkflowSummary,
      services,
      { since: '2026-01-01T00:00:00.000Z' },
      wire
    )
    assert.equal(result.length, 3)
    assert.deepEqual(calls.getWorkflowSummary, [
      { since: new Date('2026-01-01T00:00:00.000Z') },
    ])
  })

  test('an addon gets only its own workflows', async () => {
    const { services } = servicesRecording()
    const result = await run(
      getWorkflowSummary,
      services,
      { since: '2026-01-01', addon: 'spindle' },
      wire
    )
    assert.deepEqual(
      result.map((row: { workflow: string }) => row.workflow),
      ['spindle:extract']
    )
  })

  test('refuses a `since` that is not a date', async () => {
    const { services, calls } = servicesRecording()
    await assert.rejects(
      run(getWorkflowSummary, services, { since: 'last tuesday' }, wire),
      /since must be an ISO 8601 date/
    )
    assert.equal(calls.getWorkflowSummary, undefined)
  })
})

describe('clearWorkflowRuns', () => {
  test('passes the workflow, the cut-off and keepFailed, and reports the count', async () => {
    const { services, calls } = servicesRecording()
    const result = await run(
      clearWorkflowRuns,
      services,
      {
        workflowName: 'plain',
        olderThan: '2026-01-01T00:00:00Z',
        keepFailed: true,
      },
      wire
    )
    assert.deepEqual(result, { deleted: 4 })
    assert.deepEqual(calls.clearRuns, [
      {
        workflowName: 'plain',
        olderThan: new Date('2026-01-01T00:00:00Z'),
        keepFailed: true,
      },
    ])
  })

  test('refuses an `olderThan` that is not a date, before deleting anything', async () => {
    const { services, calls } = servicesRecording()
    await assert.rejects(
      run(
        clearWorkflowRuns,
        services,
        { workflowName: 'plain', olderThan: '' },
        wire
      ),
      /olderThan must be an ISO 8601 date/
    )
    assert.equal(calls.clearRuns, undefined)
  })
})

describe('recountWorkflowStorage', () => {
  test('recounts one workflow, or all of them', async () => {
    const { services, calls } = servicesRecording()
    assert.deepEqual(
      await run(
        recountWorkflowStorage,
        services,
        { workflowName: 'plain' },
        wire
      ),
      { workflows: 2 }
    )
    await run(recountWorkflowStorage, services, null, wire)
    assert.deepEqual(calls.recountStorage, [
      { workflowName: 'plain' },
      { workflowName: undefined },
    ])
  })
})
