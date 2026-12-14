import type { PikkuSchema } from './pikku-schema.types.js'

/**
 * Per-workflow, per-day storage counters, kept as runs are written and
 * deleted so a summary reads a handful of rows instead of measuring every run.
 *
 * A schema of its own rather than a fifth table in `workflow`: the workflow
 * services refuse to start without their schema, and a database migrated
 * before this table existed would stop booting. Here the services look for it
 * instead, and keep no counters until `pikku db migrate` has created it.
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
}
