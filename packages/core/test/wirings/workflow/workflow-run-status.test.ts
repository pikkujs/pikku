import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { HistoryEntry } from '../../../src/wirings/workflow/run-timeline.js'
import { summarizeRunStatus } from '../../../src/wirings/workflow/workflow-run-status.js'
import type { WorkflowRun } from '../../../src/wirings/workflow/workflow.types.js'

const run: WorkflowRun = {
  id: 'report-1',
  workflow: 'report',
  status: 'running',
  input: {},
  wire: { type: 'rpc' },
  createdAt: new Date(0),
  updatedAt: new Date(50),
}
const pending: HistoryEntry = {
  stepName: 'send',
  stepId: 'send',
  status: 'pending',
  attemptCount: 1,
  createdAt: new Date(5),
  updatedAt: new Date(10),
}
const succeeded: HistoryEntry = {
  ...pending,
  status: 'succeeded',
  runningAt: new Date(12),
  succeededAt: new Date(19),
  updatedAt: new Date(20),
}

test('a later update wins even when the previous state has no end time', () => {
  for (const history of [
    [pending, succeeded],
    [succeeded, pending],
  ]) {
    assert.deepEqual(summarizeRunStatus(run, history).steps, [
      { name: 'send', status: 'succeeded', attempts: 1, duration: 7 },
    ])
  }
})

test('a late update to an earlier attempt cannot replace the retry', () => {
  const retry = { ...pending, attemptCount: 2, updatedAt: new Date(25) }
  const failed: HistoryEntry = {
    ...pending,
    status: 'failed',
    failedAt: new Date(25),
    updatedAt: new Date(40),
  }
  for (const history of [
    [failed, retry],
    [retry, failed],
  ]) {
    assert.deepEqual(summarizeRunStatus(run, history).steps, [
      { name: 'send', status: 'pending', attempts: 2, duration: undefined },
    ])
  }
})
