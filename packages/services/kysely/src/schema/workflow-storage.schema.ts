import { PostgresAdapter, sql } from 'kysely'
import {
  rawStatement,
  type PikkuSchema,
  type SchemaStatementFactory,
} from './pikku-schema.types.js'

/**
 * The index a listing sorted by duration reads: `updated_at - created_at`,
 * spelled exactly as the listing spells it in queries. Not on MySQL: a
 * functional index needs 8.0.13, and MariaDB, which `pikku db generate` must
 * reach to refuse with its own sentence, has none, so there the duration sort
 * reads the `(workflow, …)` rows unindexed.
 */
const durationIndex: SchemaStatementFactory = (db, types, ctx) => {
  if (ctx.mysql) return undefined
  const expression =
    db.getExecutor().adapter instanceof PostgresAdapter
      ? sql`(updated_at - created_at)`
      : sql`(julianday(updated_at) - julianday(created_at))`
  return rawStatement(
    ({ table }) =>
      sql`CREATE INDEX idx_workflow_runs_workflow_duration ON ${table('workflow_runs')} (workflow, ${expression})`
  )(db, types, ctx)
}

/**
 * Per-workflow, per-day storage counters, kept as runs are written and
 * deleted so a summary reads a handful of rows instead of measuring every run,
 * and the indexes a paged run listing reads: by workflow and status, by last
 * update, and by duration.
 *
 * A schema of its own rather than a fifth table in `workflow`: the workflow
 * services refuse to start without their schema, and a database migrated
 * before this table existed would stop booting. Here the services look for it
 * instead, and keep no counters until `pikku db migrate` has created it; the
 * listing works without the indexes, only slower.
 */
export const workflowStorageSchema: PikkuSchema = {
  name: 'workflow-storage',
  ownedBy: ['workflowService', 'workflowRunService'],
  tables: {
    workflowStorage: {
      columns: {
        workflow: { type: 'key', required: true },
        day: { type: 'key', required: true },
        bytes: { type: 'bigint', required: true, default: 0 },
        runs: { type: 'integer', required: true, default: 0 },
        bytesWritten: { type: 'bigint', required: true, default: 0 },
      },
      primaryKey: ['workflow', 'day'],
    },
  },
  extraStatements: [
    rawStatement(
      ({ table }) =>
        sql`CREATE INDEX idx_workflow_runs_workflow_status_created ON ${table('workflow_runs')} (workflow, status, created_at)`
    ),
    rawStatement(
      ({ table }) =>
        sql`CREATE INDEX idx_workflow_runs_workflow_updated ON ${table('workflow_runs')} (workflow, updated_at)`
    ),
    durationIndex,
  ],
}
