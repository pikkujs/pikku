import {
  PostgresAdapter,
  sql,
  type ExpressionBuilder,
  type RawBuilder,
  type Kysely,
} from 'kysely'
import {
  STORAGE_BASELINE_DAY,
  storageDay,
  type WorkflowStorageBucket,
} from '@pikku/core/workflow'
import type { KyselyPikkuDB } from './kysely-tables.js'
import { isMysql } from './kysely-upsert.js'
import { hasPikkuSchema } from './schema/index.js'
import { workflowStorageSchema } from './schema/workflow-storage.schema.js'

const DAY_MS = 24 * 60 * 60 * 1000

export const isPostgres = (db: Kysely<any>): boolean =>
  db.getExecutor().adapter instanceof PostgresAdapter

/** Neither Postgres nor MySQL: every sqlite flavour (better-sqlite3, libsql, bun, node). */
export const isSqlite = (db: Kysely<any>): boolean =>
  !isPostgres(db) && !isMysql(db)

/**
 * `column op at` for a run timestamp.
 *
 * On sqlite a defaulted `created_at` is `CURRENT_TIMESTAMP` text
 * (`2026-01-02 03:04:05`) while a written one is ISO 8601 (`2026-01-02T03:…Z`),
 * and the two do not compare as text. A comparison on the day alone holds for
 * both and keeps the index; the normalised form settles the rows on that day.
 */
export const runTimestampCompare = (
  db: Kysely<any>,
  eb: ExpressionBuilder<any, any>,
  column: string,
  op: '>=' | '<',
  at: Date
) => {
  if (!isSqlite(db)) {
    // A Date, bound the way the run writes bind theirs: the column is a
    // `timestamp` without a zone, and an ISO string is read as that wall time
    // whatever zone the Date was stored through, which skews a comparison by
    // the session's offset.
    return eb(column, op, at)
  }
  const iso = at.toISOString()
  const coarse =
    op === '>=' ? iso.slice(0, 10) : storageDay(new Date(at.getTime() + DAY_MS))
  return eb.and([
    eb(column, op, coarse),
    eb(sql`strftime('%Y-%m-%dT%H:%M:%fZ', ${sql.ref(column)})`, op, iso),
  ])
}

/**
 * A run timestamp to select, as ISO 8601 on sqlite. Read back raw, the
 * zone-less `CURRENT_TIMESTAMP` text is taken for local time by the
 * deserializer.
 */
export const runTimestampSelect = (
  db: Kysely<any>,
  expression: RawBuilder<unknown> | string
) => {
  const value =
    typeof expression === 'string' ? sql.ref(expression) : expression
  return isSqlite(db)
    ? sql<string>`strftime('%Y-%m-%dT%H:%M:%fZ', ${value})`
    : sql<string>`${value}`
}

/** A run timestamp as read back, sqlite's zone-less `CURRENT_TIMESTAMP` read as UTC. */
export const runTimestamp = (value: unknown): Date | null => {
  if (value == null) return null
  if (value instanceof Date) return value
  const text = String(value)
  return new Date(
    /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d+)?$/.test(text)
      ? `${text.replace(' ', 'T')}Z`
      : text
  )
}

/**
 * A run id to select, exactly as stored. On sqlite `SerializePlugin` parses a
 * selected string that looks like JSON (`{"x":1}`), a boolean or a timestamp,
 * so the id is prefixed and read back through {@link runIdText}.
 */
export const runIdSelect = (db: Kysely<any>, column: string) =>
  isSqlite(db)
    ? sql<string>`'k' || ${sql.ref(column)}`
    : sql<string>`${sql.ref(column)}`

/** The id {@link runIdSelect} selected, prefix stripped. */
export const runIdText = (db: Kysely<any>, value: unknown): string =>
  isSqlite(db) ? String(value).slice(1) : String(value)

/** The stored UTF-8 length of a text column, `0` for `null`. */
const octets = (db: Kysely<any>, column: string) => {
  const ref = sql.ref(column)
  if (isPostgres(db))
    return sql<number>`coalesce(octet_length(cast(${ref} as text)), 0)`
  if (isMysql(db)) return sql<number>`coalesce(length(${ref}), 0)`
  return sql<number>`coalesce(length(cast(${ref} as blob)), 0)`
}

/** How long a lookup that found no counter table is believed. */
const ABSENT_RECHECK_MS = 30_000

const sharedCounters = new WeakMap<object, WorkflowStorageCounters>()

/**
 * The counters of a connection, shared by every service on it, so that a
 * recount that finds the table in place tells the write path too.
 */
export const countersFor = (
  db: Kysely<KyselyPikkuDB>
): WorkflowStorageCounters => {
  let counters = sharedCounters.get(db)
  if (!counters) {
    counters = new WorkflowStorageCounters(db)
    sharedCounters.set(db, counters)
  }
  return counters
}

/**
 * Whether the storage counter table has been migrated in. Once found it is
 * remembered. While it is missing the lookup repeats at most every
 * `recheckMs`, and straight away on an explicit recount, so migrating a
 * running service starts the counters without a restart.
 */
export class WorkflowStorageCounters {
  private present?: boolean
  private checkedAt = 0
  private recheckMs: number

  constructor(
    private db: Kysely<KyselyPikkuDB>,
    options: { recheckMs?: number } = {}
  ) {
    this.recheckMs = options.recheckMs ?? ABSENT_RECHECK_MS
  }

  /** A lookup that fails is not cached: the write counts nothing and the next one asks again. */
  async enabled(options: { refresh?: boolean } = {}): Promise<boolean> {
    if (this.present) return true
    const now = Date.now()
    if (
      this.present === false &&
      !options.refresh &&
      now - this.checkedAt < this.recheckMs
    ) {
      return false
    }
    try {
      this.present = await hasPikkuSchema(this.db, workflowStorageSchema)
      this.checkedAt = now
      return this.present
    } catch {
      return false
    }
  }

  /** Add to today's counter for `workflow`. */
  async add(
    workflow: string,
    delta: { bytes: number; runs?: number; written?: number },
    db: Kysely<KyselyPikkuDB> = this.db
  ): Promise<void> {
    if (!(await this.enabled())) return
    const values = {
      workflow,
      day: storageDay(),
      bytes: delta.bytes,
      runs: delta.runs ?? 0,
      bytesWritten: delta.written ?? 0,
    }
    const insert = db.insertInto('workflowStorage').values(values)
    if (isMysql(db)) {
      await insert
        .onDuplicateKeyUpdate({
          bytes: sql`${sql.ref('bytes')} + values(${sql.ref('bytes')})`,
          runs: sql`${sql.ref('runs')} + values(${sql.ref('runs')})`,
          bytesWritten: sql`${sql.ref('bytesWritten')} + values(${sql.ref('bytesWritten')})`,
        })
        .execute()
      return
    }
    await insert
      .onConflict((oc) =>
        oc.columns(['workflow', 'day']).doUpdateSet((eb) => ({
          bytes: eb('workflowStorage.bytes', '+', eb.ref('excluded.bytes')),
          runs: eb('workflowStorage.runs', '+', eb.ref('excluded.runs')),
          bytesWritten: eb(
            'workflowStorage.bytesWritten',
            '+',
            eb.ref('excluded.bytesWritten')
          ),
        }))
      )
      .execute()
  }

  /** Count bytes written to one run. */
  async addToRun(runId: string, bytes: number): Promise<void> {
    if (bytes === 0 || !(await this.enabled())) return
    const run = await this.db
      .selectFrom('workflowRuns')
      .select('workflow')
      .where('workflowRunId', '=', runId)
      .executeTakeFirst()
    if (run) await this.add(run.workflow, { bytes, written: bytes })
  }

  /** Count bytes written to one step (or its history). */
  async addToStep(stepId: string, bytes: number): Promise<void> {
    if (bytes === 0 || !(await this.enabled())) return
    const run = await this.db
      .selectFrom('workflowStep as s')
      .innerJoin('workflowRuns as r', 'r.workflowRunId', 's.workflowRunId')
      .select('r.workflow')
      .where('s.workflowStepId', '=', stepId)
      .executeTakeFirst()
    if (run) await this.add(run.workflow, { bytes, written: bytes })
  }

  /** Every counter bucket, or none while the table is not there. */
  async buckets(): Promise<WorkflowStorageBucket[]> {
    if (!(await this.enabled())) return []
    const rows = await this.db
      .selectFrom('workflowStorage')
      .select(['workflow', 'day', 'bytes', 'runs', 'bytesWritten'])
      .execute()
    return rows.map((row) => ({
      workflow: row.workflow,
      day: String(row.day),
      bytes: Number(row.bytes),
      runs: Number(row.runs),
      bytesWritten: Number(row.bytesWritten),
    }))
  }
}

/** Which runs a delete or a recount covers. */
export interface RunSelection {
  workflowRunId?: string
  /** Exactly these runs, however many: the set a delete has locked. */
  workflowRunIds?: string[]
  workflow?: string
  statuses?: string[]
  createdBefore?: Date
  /**
   * A `cancelled` run only once it was last updated before this: its unwind
   * may still be pending. Covers an unwind that starts within
   * `CANCELLED_CLEANUP_GRACE_MS` of the cancel.
   */
  cancelledSettledBefore?: Date
}

const selectRuns = (
  db: Kysely<any>,
  qb: any,
  alias: string,
  selection: RunSelection
) => {
  let query = qb
  if (selection.workflowRunId !== undefined) {
    query = query.where(`${alias}.workflowRunId`, '=', selection.workflowRunId)
  }
  if (selection.workflowRunIds !== undefined) {
    query = query.where(
      `${alias}.workflowRunId`,
      'in',
      selection.workflowRunIds
    )
  }
  if (selection.workflow !== undefined) {
    query = query.where(`${alias}.workflow`, '=', selection.workflow)
  }
  if (selection.statuses) {
    query = query.where(`${alias}.status`, 'in', selection.statuses)
  }
  if (selection.createdBefore) {
    const before = selection.createdBefore
    query = query.where((eb: ExpressionBuilder<any, any>) =>
      runTimestampCompare(db, eb, `${alias}.createdAt`, '<', before)
    )
  }
  if (selection.cancelledSettledBefore) {
    const settled = selection.cancelledSettledBefore
    query = query.where((eb: ExpressionBuilder<any, any>) =>
      eb.or([
        eb(`${alias}.status`, '<>', 'cancelled'),
        runTimestampCompare(db, eb, `${alias}.updatedAt`, '<', settled),
      ])
    )
  }
  return query
}

/**
 * What the selected runs store, by workflow: the runs, their steps and the
 * steps' history. Reads only the selected runs' rows.
 */
export const measureRuns = async (
  db: Kysely<KyselyPikkuDB>,
  selection: RunSelection
): Promise<Map<string, { bytes: number; runs: number }>> => {
  const anyDb = db as Kysely<any>
  const runs = await selectRuns(
    anyDb,
    anyDb
      .selectFrom('workflowRuns as r')
      .select((eb: ExpressionBuilder<any, any>) => [
        'r.workflow',
        eb.fn.countAll().as('runs'),
        eb.fn
          .sum(
            sql`${octets(anyDb, 'r.input')} + ${octets(anyDb, 'r.output')} + ${octets(anyDb, 'r.error')}`
          )
          .as('bytes'),
      ])
      .groupBy('r.workflow'),
    'r',
    selection
  ).execute()
  const steps = await selectRuns(
    anyDb,
    anyDb
      .selectFrom('workflowStep as s')
      .innerJoin('workflowRuns as r', 'r.workflowRunId', 's.workflowRunId')
      .select((eb: ExpressionBuilder<any, any>) => [
        'r.workflow',
        eb.fn
          .sum(
            sql`${octets(anyDb, 's.data')} + ${octets(anyDb, 's.result')} + ${octets(anyDb, 's.error')}`
          )
          .as('bytes'),
      ])
      .groupBy('r.workflow'),
    'r',
    selection
  ).execute()
  const history = await selectRuns(
    anyDb,
    anyDb
      .selectFrom('workflowStepHistory as h')
      .innerJoin('workflowStep as s', 's.workflowStepId', 'h.workflowStepId')
      .innerJoin('workflowRuns as r', 'r.workflowRunId', 's.workflowRunId')
      .select((eb: ExpressionBuilder<any, any>) => [
        'r.workflow',
        eb.fn
          .sum(sql`${octets(anyDb, 'h.result')} + ${octets(anyDb, 'h.error')}`)
          .as('bytes'),
      ])
      .groupBy('r.workflow'),
    'r',
    selection
  ).execute()

  const totals = new Map<string, { bytes: number; runs: number }>()
  for (const row of runs) {
    totals.set(row.workflow, {
      bytes: Number(row.bytes ?? 0),
      runs: Number(row.runs ?? 0),
    })
  }
  for (const row of [...steps, ...history]) {
    const total = totals.get(row.workflow)
    if (total) total.bytes += Number(row.bytes ?? 0)
  }
  return totals
}

/** Ids per statement: well under every engine's bound-parameter limit. */
const ID_CHUNK = 500

const chunked = <T>(items: T[], size = ID_CHUNK): T[][] => {
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size))
  }
  return chunks
}

/**
 * Lock the selected runs and return exactly the ones locked. The set is read
 * once and used for measuring and for every delete, so a run that becomes
 * eligible afterwards (and was not measured) is left alone.
 *
 * PostgreSQL and MySQL: a locking read, which re-checks the selection against
 * the latest committed row, so a run that stopped qualifying while the lock
 * was awaited is not returned. sqlite has no row locks: a no-op write takes
 * its one write lock for the transaction, after which the read is exact. None
 * of this needs `RETURNING`, which MySQL has not got.
 */
const lockRuns = async (
  trx: Kysely<any>,
  selection: RunSelection
): Promise<string[]> => {
  if (isSqlite(trx)) {
    await selectRuns(
      trx,
      trx
        .updateTable('workflowRuns as r')
        .set((eb: ExpressionBuilder<any, any>) => ({
          status: eb.ref('r.status'),
        })),
      'r',
      selection
    ).execute()
  }
  let query = selectRuns(
    trx,
    trx
      .selectFrom('workflowRuns as r')
      .select(runIdSelect(trx, 'r.workflowRunId').as('runId')),
    'r',
    selection
  )
  if (!isSqlite(trx)) query = query.forUpdate()
  const rows: Array<{ runId: string }> = await query.execute()
  return rows.map((row) => runIdText(trx, row.runId))
}

/**
 * Delete the selected runs with their steps and history, and take what they
 * stored off the counters. The child rows are deleted explicitly rather than
 * left to `on delete cascade`, which sqlite enforces only with
 * `PRAGMA foreign_keys` on.
 *
 * The counter write is optional bookkeeping: it runs under a savepoint, so a
 * database that rejects it loses the counter update, reported for a recount,
 * and not the delete.
 */
export const deleteRuns = async (
  db: Kysely<KyselyPikkuDB>,
  counters: WorkflowStorageCounters,
  selection: RunSelection,
  options: { chunkSize?: number } = {}
): Promise<number> => {
  const counted = await counters.enabled()
  const trx = await db.startTransaction().execute()
  try {
    const anyTrx = trx as Kysely<any>
    // Locked first, so a lifecycle change (cancel starting compensation) made
    // after this point waits for the commit instead of landing between the
    // child deletes and the run delete. One made before it is no longer
    // eligible. Everything below works on the ids returned here.
    const ids = await lockRuns(anyTrx, selection)
    const measured = new Map<string, { bytes: number; runs: number }>()
    let deleted = 0
    for (const chunk of chunked(ids, options.chunkSize)) {
      if (counted) {
        for (const [workflow, total] of await measureRuns(trx, {
          workflowRunIds: chunk,
        })) {
          const sum = measured.get(workflow) ?? { bytes: 0, runs: 0 }
          sum.bytes += total.bytes
          sum.runs += total.runs
          measured.set(workflow, sum)
        }
      }
      await anyTrx
        .deleteFrom('workflowStepHistory')
        .where('workflowStepId', 'in', (eb: any) =>
          eb
            .selectFrom('workflowStep')
            .select('workflowStepId')
            .where('workflowRunId', 'in', chunk)
        )
        .execute()
      await anyTrx
        .deleteFrom('workflowStep')
        .where('workflowRunId', 'in', chunk)
        .execute()
      const result = await anyTrx
        .deleteFrom('workflowRuns')
        .where('workflowRunId', 'in', chunk)
        .executeTakeFirst()
      deleted += Number(result?.numDeletedRows ?? 0n)
    }
    for (const [workflow, total] of measured) {
      // Raw SQL, not `trx.savepoint()`: a driver is not obliged to implement it.
      // A database that refuses the savepoint itself skips the counter update
      // too, rather than risk a counter failure taking the delete with it.
      try {
        await sql`savepoint workflow_storage_counter`.execute(trx)
      } catch (error) {
        console.warn(
          `workflow storage counters not updated for '${workflow}' after deleting runs; run recountStorage to repair`,
          error
        )
        continue
      }
      try {
        await counters.add(
          workflow,
          { bytes: -total.bytes, runs: -total.runs },
          trx
        )
        await sql`release savepoint workflow_storage_counter`.execute(trx)
      } catch (error) {
        await sql`rollback to savepoint workflow_storage_counter`.execute(trx)
        console.warn(
          `workflow storage counters not updated for '${workflow}' after deleting runs; run recountStorage to repair`,
          error
        )
      }
    }
    await trx.commit().execute()
    return deleted
  } catch (error) {
    // The original error is the one to surface, whatever the rollback does.
    if (!trx.isCommitted && !trx.isRolledBack) {
      await trx
        .rollback()
        .execute()
        .catch(() => {})
    }
    throw error
  }
}

/**
 * Measure every stored run (of one workflow, or all of them) and make that
 * the baseline counter, zeroing the daily counters it replaces. Their
 * `bytesWritten`, which growth is read from, is kept.
 */
export const recountStorage = async (
  db: Kysely<KyselyPikkuDB>,
  counters: WorkflowStorageCounters,
  workflowName?: string
): Promise<{ workflows: number }> => {
  if (!(await counters.enabled({ refresh: true }))) {
    throw new Error(
      "The 'workflow-storage' schema is not in this database. Run `pikku db generate` and `pikku db migrate` to create it, then recount."
    )
  }
  const totals = await measureRuns(
    db,
    workflowName ? { workflow: workflowName } : {}
  )
  await db.transaction().execute(async (trx) => {
    let reset = trx.updateTable('workflowStorage').set({ bytes: 0, runs: 0 })
    if (workflowName) reset = reset.where('workflow', '=', workflowName)
    await reset.execute()
    for (const [workflow, total] of totals) {
      await trx
        .deleteFrom('workflowStorage')
        .where('workflow', '=', workflow)
        .where('day', '=', STORAGE_BASELINE_DAY)
        .execute()
      await trx
        .insertInto('workflowStorage')
        .values({
          workflow,
          day: STORAGE_BASELINE_DAY,
          bytes: total.bytes,
          runs: total.runs,
          bytesWritten: 0,
        })
        .execute()
    }
  })
  return { workflows: totals.size }
}
