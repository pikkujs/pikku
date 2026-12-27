import { BadRequestError } from '../../errors/errors.js'
import { WORKFLOW_STATUSES } from './workflow-summary.js'
import type {
  WorkflowRunPageOptions,
  WorkflowRunRow,
  WorkflowRunSortColumn,
  WorkflowStatus,
} from './workflow.types.js'

/** The page size a run listing uses when none is asked for. */
export const DEFAULT_RUN_PAGE_SIZE = 50
/** The most rows one page of a run listing returns. */
export const MAX_RUN_PAGE_SIZE = 200
/** How much of a run's error message a row carries. */
export const RUN_ROW_ERROR_LENGTH = 200

/** The columns a run listing can sort by. */
export const WORKFLOW_RUN_SORT_COLUMNS: readonly WorkflowRunSortColumn[] = [
  'createdAt',
  'updatedAt',
  'status',
  'duration',
]

/** A requested page size, defaulted and capped. */
export const runPageSize = (limit?: number): number =>
  Math.max(
    1,
    Math.min(
      MAX_RUN_PAGE_SIZE,
      Math.floor(Number(limit) || DEFAULT_RUN_PAGE_SIZE)
    )
  )

/**
 * Where a page ended: the sort it was read in and the sort key of its last
 * row, `id` last. Opaque to callers.
 */
export interface WorkflowRunCursor {
  column: WorkflowRunSortColumn
  direction: 'asc' | 'desc'
  /** The last row's sort key values, `id` last. */
  key: Array<string | number | null>
}

/** `btoa` takes only Latin-1, so the JSON goes in as its UTF-8 bytes: run ids can be any text. */
export const encodeRunCursor = (cursor: WorkflowRunCursor): string =>
  btoa(
    Array.from(
      new TextEncoder().encode(
        JSON.stringify([cursor.column, cursor.direction, cursor.key])
      ),
      (byte) => String.fromCharCode(byte)
    ).join('')
  )
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')

/**
 * Whether a cursor's sort value, at `index` of its key, is one this store
 * hands out for the column. Not asked about the run id or the status.
 */
export type RunCursorValueCheck = (
  value: string | number | null,
  index: number,
  column: WorkflowRunSortColumn
) => boolean

/** Whether a cursor's sort value is a {@link WorkflowStatus}. */
const isStatusValue = (value: string | number | null): boolean =>
  (WORKFLOW_STATUSES as readonly unknown[]).includes(value)

/**
 * The sort values of a store that keys times and durations as numbers: every
 * value but the status (which `decodeRunCursor` checks) is a finite number.
 */
export const numericRunCursorValue: RunCursorValueCheck = (value) =>
  typeof value === 'number' && Number.isFinite(value)

/**
 * The cursor a page handed out, refused when it is not one or was read in a
 * different sort than this request's. `isSortValue` checks each sort value
 * against what this store hands out, so a forged one is refused here instead
 * of quietly matching nothing.
 */
export const decodeRunCursor = (
  cursor: string | undefined,
  sort: Required<NonNullable<WorkflowRunPageOptions['sort']>>,
  isSortValue: RunCursorValueCheck = numericRunCursorValue
): WorkflowRunCursor | undefined => {
  if (!cursor) return undefined
  try {
    const [column, direction, key] = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(
        Uint8Array.from(
          atob(cursor.replace(/-/g, '+').replace(/_/g, '/')),
          (c) => c.charCodeAt(0)
        )
      )
    )
    if (
      column === sort.column &&
      direction === sort.direction &&
      Array.isArray(key) &&
      // A sort value per column, then the run id: `status` sorts by status and start.
      key.length === (column === 'status' ? 3 : 2) &&
      typeof key[key.length - 1] === 'string' &&
      key.every(
        (part: unknown) =>
          part === null || typeof part === 'string' || typeof part === 'number'
      ) &&
      key
        .slice(0, -1)
        .every((part: string | number | null, index: number) =>
          column === 'status' && index === 0
            ? isStatusValue(part)
            : isSortValue(part, index, column)
        )
    ) {
      return { column, direction, key }
    }
  } catch {
    // Falls through to the refusal below.
  }
  throw new BadRequestError(
    'cursor is not one this listing handed out for this sort'
  )
}

/** The sort a listing reads in: `createdAt` descending unless asked otherwise. */
export const runPageSort = (
  sort: WorkflowRunPageOptions['sort']
): Required<NonNullable<WorkflowRunPageOptions['sort']>> => {
  const column = sort?.column ?? 'createdAt'
  if (!WORKFLOW_RUN_SORT_COLUMNS.includes(column)) {
    throw new BadRequestError(`cannot sort runs by ${String(column)}`)
  }
  return { column, direction: sort?.direction === 'asc' ? 'asc' : 'desc' }
}

/** A run's serialized error as a row shows it: the message, cut short. */
export const runErrorMessage = (error: unknown): string | null => {
  let value = error
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      // A plain string is its own message.
    }
  }
  const message =
    value && typeof value === 'object' && 'message' in value
      ? String((value as { message: unknown }).message)
      : typeof value === 'string'
        ? value
        : null
  if (!message) return null
  return message.length > RUN_ROW_ERROR_LENGTH
    ? `${message.slice(0, RUN_ROW_ERROR_LENGTH - 1)}…`
    : message
}

const IN_FLIGHT_STEP = new Set(['pending', 'running', 'scheduled', 'suspended'])

/**
 * The step a run stopped at: for a failed run the step that failed last, for a
 * running or suspended run the step in flight (or the last one started), and
 * nothing for any other status.
 */
export const runStoppedAt = (
  status: WorkflowStatus,
  steps: Array<{ stepName: string; status: string; at: number }>
): string | null => {
  const latest = (wanted: (status: string) => boolean) =>
    steps.filter((step) => wanted(step.status)).sort((a, b) => b.at - a.at)[0]
      ?.stepName ?? null
  if (status === 'failed' || status === 'compensation_failed') {
    return latest((step) => step === 'failed')
  }
  if (status === 'running' || status === 'suspended') {
    return latest((step) => IN_FLIGHT_STEP.has(step)) ?? latest(() => true)
  }
  return null
}

/**
 * How long a run has taken: to its last update once it has stopped, to now
 * while it is running or suspended.
 */
export const runDurationMs = (
  status: WorkflowStatus,
  createdAt: Date,
  updatedAt: Date,
  now: Date = new Date()
): number =>
  Math.max(
    0,
    (status === 'running' || status === 'suspended' || status === 'compensating'
      ? now.getTime()
      : updatedAt.getTime()) - createdAt.getTime()
  )

/** One row of a run listing. */
export const runRow = (
  run: {
    id: string
    status: WorkflowStatus
    createdAt: Date
    updatedAt: Date
    error?: unknown
  },
  stoppedAt: string | null,
  now: Date = new Date()
): WorkflowRunRow => ({
  id: run.id,
  status: run.status,
  createdAt: run.createdAt.toISOString(),
  updatedAt: run.updatedAt.toISOString(),
  durationMs: runDurationMs(run.status, run.createdAt, run.updatedAt, now),
  stoppedAt,
  error: runErrorMessage(run.error),
})

/** A page from one more row than asked for: the extra row says another page exists. */
export const runPageOf = <T>(
  fetched: T[],
  pageSize: number,
  cursorOf: (last: T) => WorkflowRunCursor
): { items: T[]; nextCursor: string | null } => {
  const items = fetched.slice(0, pageSize)
  return {
    items,
    nextCursor:
      fetched.length > pageSize && items.length > 0
        ? encodeRunCursor(cursorOf(items[items.length - 1]!))
        : null,
  }
}
