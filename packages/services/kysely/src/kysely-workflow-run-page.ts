import { sql, type ExpressionBuilder, type Kysely } from 'kysely'
import {
  decodeRunCursor,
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
import type { KyselyPikkuDB } from './kysely-tables.js'
import { isMysql } from './kysely-upsert.js'
import {
  isPostgres,
  isSqlite,
  runIdSelect,
  runIdText,
  runTimestamp,
  runTimestampCompare,
  runTimestampSelect,
} from './kysely-workflow-storage.js'

type Key = 'createdAt' | 'updatedAt' | 'status' | 'duration' | 'id'

const KEYS: Record<WorkflowRunSortColumn, Key[]> = {
  createdAt: ['createdAt', 'id'],
  updatedAt: ['updatedAt', 'id'],
  status: ['status', 'createdAt', 'id'],
  duration: ['duration', 'id'],
}

/**
 * `updated_at - created_at`, spelled exactly as the duration index in the
 * `workflow-storage` schema spells it, so the planner can use it.
 */
const durationExpression = (db: Kysely<any>) =>
  isMysql(db)
    ? sql`timestampdiff(microsecond, ${sql.ref('createdAt')}, ${sql.ref('updatedAt')})`
    : isPostgres(db)
      ? sql`(${sql.ref('updatedAt')} - ${sql.ref('createdAt')})`
      : sql`(julianday(${sql.ref('updatedAt')}) - julianday(${sql.ref('createdAt')}))`

const keyExpression = (db: Kysely<any>, key: Key) => {
  switch (key) {
    case 'duration':
      return durationExpression(db)
    case 'id':
      return sql.ref('workflowRunId')
    default:
      return sql.ref(key)
  }
}

/**
 * A key as the cursor keeps it: exactly what the column holds, so it compares
 * equal on the next page. A timestamp is read as text, which keeps its
 * microseconds: on sqlite prefixed, or the deserializer turns it into a `Date`
 * and its spelling is lost, and on Postgres spelled out, since a plain cast
 * follows the session's `DateStyle`. A Postgres duration is its microseconds,
 * since an interval's text follows `IntervalStyle`.
 */
const keySelect = (db: Kysely<any>, key: Key, alias: string) => {
  const expression = keyExpression(db, key)
  if (key === 'createdAt' || key === 'updatedAt') {
    if (isSqlite(db)) return sql<string>`'k' || ${expression}`.as(alias)
    if (isMysql(db)) return sql<string>`cast(${expression} as char)`.as(alias)
    return sql<string>`to_char(${expression}, 'YYYY-MM-DD"T"HH24:MI:SS.US')`.as(
      alias
    )
  }
  if (key === 'duration' && isPostgres(db)) {
    return sql<string>`cast(extract(epoch from ${expression}) * 1000000 as bigint)`.as(
      alias
    )
  }
  if (key === 'id') return runIdSelect(db, 'workflowRunId').as(alias)
  return sql`${expression}`.as(alias)
}

const keyFromRow = (db: Kysely<any>, key: Key, value: unknown) => {
  if ((key === 'createdAt' || key === 'updatedAt') && isSqlite(db)) {
    return String(value).slice(1)
  }
  if (key === 'id') return runIdText(db, value)
  if (key === 'duration') return Number(value)
  return value == null ? null : String(value)
}

const TIMESTAMP_TEXT =
  /^((?!0000)\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d)(\.\d+)?Z?$/

/**
 * Whether `value` is a whole timestamp naming a real date and time. No store
 * spells one with an offset, and there is no year 0, which JavaScript accepts
 * and Postgres does not.
 */
const isTimestampText = (value: unknown): boolean => {
  const [, date, time] =
    (typeof value === 'string' && TIMESTAMP_TEXT.exec(value)) || []
  if (!date || !time) return false
  // A date that does not exist (`02-30`) is invalid or rolls over to another.
  const at = new Date(`${date}T${time}Z`)
  return (
    !Number.isNaN(at.getTime()) &&
    at.toISOString().slice(0, 19) === `${date}T${time}`
  )
}

/**
 * A sort value this listing hands out, as `keyFromRow` reads it: a timestamp
 * as text and a duration as a number, whole microseconds on Postgres.
 */
const cursorValueCheck =
  (db: Kysely<any>): RunCursorValueCheck =>
  (value, index, column) =>
    KEYS[column][index] === 'duration'
      ? isPostgres(db)
        ? Number.isSafeInteger(value)
        : typeof value === 'number' && Number.isFinite(value)
      : isTimestampText(value)

const keyParam = (db: Kysely<any>, key: Key, value: unknown) =>
  key === 'duration' && isPostgres(db)
    ? sql`(cast(${value} as bigint) * interval '1 microsecond')`
    : sql`${value}`

const applyFilters = (
  db: Kysely<any>,
  query: any,
  options: WorkflowRunPageOptions
) => {
  let filtered = query.where('workflow', '=', options.workflowName)
  if (options.statuses && options.statuses.length > 0) {
    filtered = filtered.where('status', 'in', options.statuses)
  }
  if (options.runId !== undefined) {
    filtered = filtered.where('workflowRunId', '=', options.runId)
  }
  if (options.since) {
    const since = options.since
    filtered = filtered.where((eb: ExpressionBuilder<any, any>) =>
      runTimestampCompare(db, eb, 'createdAt', '>=', since)
    )
  }
  if (options.until) {
    const until = options.until
    filtered = filtered.where((eb: ExpressionBuilder<any, any>) =>
      runTimestampCompare(db, eb, 'createdAt', '<', until)
    )
  }
  return filtered
}

/**
 * One page of a workflow's runs, by keyset: the sort key of the last row the
 * previous page returned, `workflow_run_id` breaking ties, so a page is an
 * index range whatever page it is.
 */
export const listRunPage = async (
  db: Kysely<KyselyPikkuDB>,
  options: WorkflowRunPageOptions
): Promise<WorkflowRunPage> => {
  const anyDb = db as Kysely<any>
  const sort = runPageSort(options.sort)
  const cursor = decodeRunCursor(options.cursor, sort, cursorValueCheck(anyDb))
  const pageSize = runPageSize(options.limit)
  // An explicit empty selection is no status at all; absent is every status.
  if (options.statuses && options.statuses.length === 0) {
    return { rows: [], nextCursor: null, ...(cursor ? {} : { totalCount: 0 }) }
  }
  const keys = KEYS[sort.column]
  const past = sort.direction === 'asc' ? '>' : '<'

  let query = applyFilters(
    anyDb,
    anyDb
      .selectFrom('workflowRuns')
      .select([
        runIdSelect(anyDb, 'workflowRunId').as('id'),
        'status',
        'error',
        runTimestampSelect(anyDb, 'createdAt').as('createdAtIso'),
        runTimestampSelect(anyDb, 'updatedAt').as('updatedAtIso'),
        ...keys.map((key, i) => keySelect(anyDb, key, `k${i}`)),
      ]),
    options
  )
  if (cursor) {
    if (cursor.key.length !== keys.length) {
      throw new Error('cursor does not match this sort')
    }
    // The OR chain is exact but no engine reads it as an index range, so the
    // sort key without `id` bounds the range too: the page starts at the
    // cursor instead of walking every row before it.
    const bounded = keys.slice(0, -1)
    const bound =
      bounded.length === 1
        ? sql`${keyExpression(anyDb, bounded[0]!)} ${sql.raw(past)}= ${keyParam(anyDb, bounded[0]!, cursor.key[0])}`
        : sql`(${sql.join(bounded.map((key) => keyExpression(anyDb, key)))}) ${sql.raw(past)}= (${sql.join(bounded.map((key, i) => keyParam(anyDb, key, cursor.key[i])))})`
    query = query.where(bound as any)
    query = query.where((eb: ExpressionBuilder<any, any>) =>
      eb.or(
        keys.map((key, i) =>
          eb.and([
            ...keys
              .slice(0, i)
              .map((earlier, j) =>
                eb(
                  keyExpression(anyDb, earlier),
                  '=',
                  keyParam(anyDb, earlier, cursor.key[j])
                )
              ),
            eb(
              keyExpression(anyDb, key),
              past,
              keyParam(anyDb, key, cursor.key[i])
            ),
          ])
        )
      )
    )
  }
  for (const key of keys) {
    query = query.orderBy(keyExpression(anyDb, key), sort.direction)
  }
  const fetched: any[] = await query.limit(pageSize + 1).execute()

  const { items, nextCursor } = runPageOf(fetched, pageSize, (last) => ({
    column: sort.column,
    direction: sort.direction,
    key: keys.map((key, i) => keyFromRow(anyDb, key, last[`k${i}`])) as Array<
      string | number | null
    >,
  }))

  const ids = items.map((row) => runIdText(anyDb, row.id))
  const steps =
    items.length === 0
      ? []
      : await db
          .selectFrom('workflowStep')
          .select([
            runIdSelect(anyDb, 'workflowRunId').as('runId'),
            'stepName',
            'status',
            runTimestampSelect(anyDb, 'updatedAt').as('updatedAt'),
          ])
          .where('workflowRunId', 'in', ids)
          .execute()
  const stepsByRun = new Map<
    string,
    Array<{ stepName: string; status: string; at: number }>
  >()
  for (const step of steps) {
    const stepRun = runIdText(anyDb, step.runId)
    const list = stepsByRun.get(stepRun) ?? []
    list.push({
      stepName: step.stepName,
      status: step.status,
      at: runTimestamp(step.updatedAt)?.getTime() ?? 0,
    })
    stepsByRun.set(stepRun, list)
  }

  let totalCount: number | undefined
  if (!cursor) {
    const counted = await applyFilters(
      anyDb,
      anyDb
        .selectFrom('workflowRuns')
        .select((eb: ExpressionBuilder<any, any>) =>
          eb.fn.countAll().as('count')
        ),
      options
    ).executeTakeFirst()
    totalCount = Number(counted?.count ?? 0)
  }

  const now = new Date()
  return {
    rows: items.map((row, i) => {
      const status = row.status as WorkflowStatus
      return runRow(
        {
          id: ids[i]!,
          status,
          createdAt: runTimestamp(row.createdAtIso) ?? now,
          updatedAt: runTimestamp(row.updatedAtIso) ?? now,
          error: row.error,
        },
        runStoppedAt(status, stepsByRun.get(ids[i]!) ?? []),
        now
      )
    }),
    nextCursor,
    ...(totalCount === undefined ? {} : { totalCount }),
  }
}
