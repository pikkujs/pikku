import type { Collection, Filter } from 'mongodb'
import { BadRequestError } from '@pikku/core/errors'
import {
  decodeRunCursor,
  numericRunCursorValue,
  runPageOf,
  runPageSize,
  runPageSort,
  runRow,
  runStoppedAt,
  type RunCursorValueCheck,
  type WorkflowRunPage,
  type WorkflowRunPageOptions,
  type WorkflowRunSortColumn,
  type WorkflowStatus,
} from '@pikku/core/workflow'

interface RunDoc {
  _id: string
  workflow: string
  status: string
  error: unknown
  durationMs?: number | null
  deletingAt?: Date
  createdAt: Date
  updatedAt: Date
}

interface StepDoc {
  _id: string
  workflowRunId: string
  stepName: string
  status: string
  updatedAt: Date
}

const FIELDS: Record<WorkflowRunSortColumn, Array<keyof RunDoc>> = {
  createdAt: ['createdAt', '_id'],
  updatedAt: ['updatedAt', '_id'],
  status: ['status', 'createdAt', '_id'],
  duration: ['durationMs', '_id'],
}

const isDate = (field: keyof RunDoc) =>
  field === 'createdAt' || field === 'updatedAt'

const toCursorValue = (field: keyof RunDoc, value: unknown) =>
  value == null
    ? null
    : isDate(field)
      ? (value as Date).getTime()
      : (value as string | number)

const fromCursorValue = (field: keyof RunDoc, value: unknown) => {
  if (value == null) return null
  if (!isDate(field)) return value
  const at = Number(value)
  if (!Number.isFinite(at) || Number.isNaN(new Date(at).getTime())) {
    throw new BadRequestError(
      'cursor is not one this listing handed out for this sort'
    )
  }
  return new Date(at)
}

/**
 * A sort value this listing hands out: a date as its epoch milliseconds, the
 * status as a string, and the duration as a number, or null for a run written
 * before `durationMs` was kept.
 */
const isCursorValue: RunCursorValueCheck = (value, index, column) =>
  (column === 'duration' && value === null) ||
  numericRunCursorValue(value, index, column)

/**
 * "After the cursor" as a Mongo filter. `durationMs` is missing on runs written
 * before it was kept, and `null` sorts first and compares with nothing, so a
 * missing value is its own branch.
 */
const pastCursor = (
  fields: Array<keyof RunDoc>,
  values: unknown[],
  direction: 'asc' | 'desc'
): Filter<RunDoc> => {
  const past = direction === 'asc' ? '$gt' : '$lt'
  const branches: Filter<RunDoc>[] = []
  fields.forEach((field, i) => {
    const equal = Object.fromEntries(
      fields.slice(0, i).map((earlier, j) => [earlier, values[j] ?? null])
    )
    const value = values[i]
    if (value == null) {
      if (direction === 'asc') {
        branches.push({ ...equal, [field]: { $ne: null } } as Filter<RunDoc>)
      }
      return
    }
    branches.push({ ...equal, [field]: { [past]: value } } as Filter<RunDoc>)
    if (direction === 'desc' && field === 'durationMs') {
      branches.push({ ...equal, [field]: null } as Filter<RunDoc>)
    }
  })
  return { $or: branches }
}

export const listRunPage = async (
  runs: Collection<RunDoc>,
  steps: Collection<StepDoc>,
  options: WorkflowRunPageOptions
): Promise<WorkflowRunPage> => {
  const sort = runPageSort(options.sort)
  const cursor = decodeRunCursor(options.cursor, sort, isCursorValue)
  const pageSize = runPageSize(options.limit)
  const fields = FIELDS[sort.column]

  // An explicit empty selection is no status at all; absent is every status.
  if (options.statuses?.length === 0) {
    return { rows: [], nextCursor: null, ...(cursor ? {} : { totalCount: 0 }) }
  }
  const filter: Filter<RunDoc> = {
    workflow: options.workflowName,
    deletingAt: { $exists: false },
  }
  if (options.statuses) filter.status = { $in: options.statuses }
  if (options.runId !== undefined) filter._id = options.runId
  if (options.since || options.until) {
    filter.createdAt = {
      ...(options.since ? { $gte: options.since } : {}),
      ...(options.until ? { $lt: options.until } : {}),
    }
  }

  const page = cursor
    ? {
        $and: [
          filter,
          pastCursor(
            fields,
            cursor.key.map((value, i) => fromCursorValue(fields[i]!, value)),
            sort.direction
          ),
        ],
      }
    : filter
  const order = sort.direction === 'asc' ? 1 : -1
  const fetched = await runs
    .find(page as Filter<RunDoc>, {
      projection: {
        status: 1,
        error: 1,
        durationMs: 1,
        createdAt: 1,
        updatedAt: 1,
      },
    })
    .sort(Object.fromEntries(fields.map((field) => [field, order])))
    .limit(pageSize + 1)
    .toArray()

  const { items, nextCursor } = runPageOf(fetched, pageSize, (last) => ({
    column: sort.column,
    direction: sort.direction,
    key: fields.map((field) => toCursorValue(field, last[field])),
  }))

  const stepsByRun = new Map<
    string,
    Array<{ stepName: string; status: string; at: number }>
  >()
  if (items.length > 0) {
    for (const step of await steps
      .find(
        { workflowRunId: { $in: items.map((run) => run._id) } },
        {
          projection: {
            workflowRunId: 1,
            stepName: 1,
            status: 1,
            updatedAt: 1,
          },
        }
      )
      .toArray()) {
      const list = stepsByRun.get(step.workflowRunId) ?? []
      list.push({
        stepName: step.stepName,
        status: step.status,
        at: step.updatedAt.getTime(),
      })
      stepsByRun.set(step.workflowRunId, list)
    }
  }

  const totalCount = cursor ? undefined : await runs.countDocuments(filter)
  const now = new Date()
  return {
    rows: items.map((run) => {
      const status = run.status as WorkflowStatus
      return runRow(
        {
          id: run._id,
          status,
          createdAt: run.createdAt,
          updatedAt: run.updatedAt,
          error: run.error,
        },
        runStoppedAt(status, stepsByRun.get(run._id) ?? []),
        now
      )
    }),
    nextCursor,
    ...(totalCount === undefined ? {} : { totalCount }),
  }
}
