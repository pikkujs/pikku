import { BadRequestError } from '@pikku/core/errors'
import type {
  WorkflowRunRow,
  WorkflowRunSortColumn,
} from '@pikku/core/workflow'
import { pikkuListFunc } from '#pikku/addon/function'
import { parseRunFilter, type WorkflowRunFilter } from '../lib/run-filter.js'

export const listWorkflowRuns = pikkuListFunc<
  WorkflowRunFilter,
  WorkflowRunRow,
  WorkflowRunSortColumn
>({
  title: 'List Workflow Runs',
  description:
    "Every run of one workflow, a page at a time, in the shared list shape. `filter` needs `workflow` and takes `status` (one or a list), `since` and `until` (ISO 8601, on the run's start), as a list of predicates. `search` is a run id. `sort` is one of createdAt (the default, newest first), updatedAt, status or duration. Paged by an opaque cursor over indexed columns, so every page costs the same; `totalCount` comes with the first page where the store can count cheaply. Each row has the run's id, status, start, last update, duration, the step it stopped at and its error message.",
  tags: ['admin:workflows'],
  expose: true,
  scopes: ['admin:workflows:read'],
  func: async (
    { workflowRunService },
    { filter, search, sort, limit, cursor }
  ) => {
    if (sort && sort.length > 1) {
      throw new BadRequestError('runs sort by one column')
    }
    const runId = search?.trim()
    return await workflowRunService.listRunPage({
      ...parseRunFilter(filter),
      ...(runId ? { runId } : {}),
      sort: sort?.[0],
      limit,
      cursor,
    })
  },
})
