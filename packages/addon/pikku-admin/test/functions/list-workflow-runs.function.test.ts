import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { listWorkflowRuns } from '../../src/functions/list-workflow-runs.function.js'

const run = (
  fn: { func: (...args: any[]) => unknown },
  ...args: unknown[]
): Promise<any> => fn.func(...args) as Promise<any>

const wire = {} as never

const recording = () => {
  const calls: any[] = []
  return {
    calls,
    services: {
      workflowRunService: {
        listRunPage: async (options: unknown) => {
          calls.push(options)
          return { rows: [], nextCursor: null, totalCount: 0 }
        },
      },
    } as never,
  }
}

describe('listWorkflowRuns', () => {
  test('hands the store the workflow, statuses, window, sort, page and run id', async () => {
    const { services, calls } = recording()
    const result = await run(
      listWorkflowRuns,
      services,
      {
        filter: [
          { workflow: 'checkout' },
          { status: ['failed', 'running'] },
          { since: '2026-01-01T00:00:00Z' },
          { until: { equals: '2026-02-01T00:00:00Z' } },
        ],
        search: '  run-1 ',
        sort: [{ column: 'duration', direction: 'asc' }],
        limit: 25,
        cursor: 'abc',
      },
      wire
    )
    assert.deepEqual(result, { rows: [], nextCursor: null, totalCount: 0 })
    assert.deepEqual(calls, [
      {
        workflowName: 'checkout',
        statuses: ['failed', 'running'],
        since: new Date('2026-01-01T00:00:00Z'),
        until: new Date('2026-02-01T00:00:00Z'),
        runId: 'run-1',
        sort: { column: 'duration', direction: 'asc' },
        limit: 25,
        cursor: 'abc',
      },
    ])
  })

  test('a single predicate and { in } work too', async () => {
    const { services, calls } = recording()
    await run(
      listWorkflowRuns,
      services,
      { filter: { workflow: { equals: 'checkout' } } },
      wire
    )
    await run(
      listWorkflowRuns,
      services,
      { filter: [{ workflow: 'checkout' }, { status: { in: ['completed'] } }] },
      wire
    )
    assert.equal(calls[0].workflowName, 'checkout')
    assert.deepEqual(calls[1].statuses, ['completed'])
  })

  const refused: Array<[string, unknown, RegExp]> = [
    [
      'no workflow',
      { filter: { status: 'failed' } },
      /filter.workflow is required/,
    ],
    ['no filter', {}, /filter.workflow is required/],
    [
      'an unknown status',
      { filter: [{ workflow: 'w' }, { status: 'done' }] },
      /not a run status/,
    ],
    [
      'an unknown field',
      { filter: [{ workflow: 'w' }, { input: 'x' }] },
      /cannot be filtered by input/,
    ],
    [
      'an OR group',
      { filter: { a: { workflow: 'w' }, b: { workflow: 'v' } } },
      /OR group/,
    ],
    [
      'an operator it cannot index',
      { filter: { workflow: { contains: 'w' } } },
      /not contains/,
    ],
    [
      'a bad date',
      { filter: [{ workflow: 'w' }, { since: 'soon' }] },
      /filter.since must be an ISO 8601 date/,
    ],
    [
      'two sort columns',
      {
        filter: { workflow: 'w' },
        sort: [
          { column: 'status', direction: 'asc' },
          { column: 'createdAt', direction: 'desc' },
        ],
      },
      /one column/,
    ],
  ]
  for (const [label, input, message] of refused) {
    test(`refuses ${label}, before asking the store`, async () => {
      const { services, calls } = recording()
      await assert.rejects(
        run(listWorkflowRuns, services, input, wire),
        message
      )
      assert.equal(calls.length, 0)
    })
  }
})
