import type {
  WorkflowRun,
  StepState,
  WorkflowStatus,
  WorkflowRunService,
  WorkflowSlowRunning,
  WorkflowSummary,
  WorkflowRunPage,
  WorkflowRunPageOptions,
} from '@pikku/core/workflow'
import {
  CANCELLED_CLEANUP_GRACE_MS,
  SLOW_RUN_MEDIAN_SAMPLE,
  WORKFLOW_STATUSES,
  assembleWorkflowSummaries,
  clearableWorkflowStatuses,
  slowRunningOf,
} from '@pikku/core/workflow'
import type { Kysely } from 'kysely'
import type { KyselyPikkuDB } from './kysely-tables.js'
import { parseJson } from './kysely-json.js'
import { listRunPage } from './kysely-workflow-run-page.js'
import {
  type WorkflowStorageCounters,
  countersFor,
  deleteRuns,
  recountStorage,
  runIdSelect,
  runIdText,
  runTimestamp,
  runTimestampCompare,
  runTimestampSelect,
} from './kysely-workflow-storage.js'

export class KyselyWorkflowRunService implements WorkflowRunService {
  private storage: WorkflowStorageCounters

  constructor(private db: Kysely<KyselyPikkuDB>) {
    this.storage = countersFor(db)
  }

  async listRuns(options?: {
    workflowName?: string
    status?: string
    limit?: number
    offset?: number
  }): Promise<WorkflowRun[]> {
    const { workflowName, status, limit = 50, offset = 0 } = options ?? {}

    let query = this.db
      .selectFrom('workflowRuns')
      .select([
        runIdSelect(this.db, 'workflowRunId').as('workflowRunId'),
        'workflow',
        'status',
        'input',
        'output',
        'error',
        'inline',
        'graphHash',
        'deterministic',
        'plannedSteps',
        'wire',
        'createdAt',
        'updatedAt',
      ])

    if (workflowName) {
      query = query.where('workflow', '=', workflowName)
    }

    if (status) {
      query = query.where('status', '=', status as WorkflowStatus)
    }

    const result = await query
      .orderBy('createdAt', 'desc')
      .limit(limit)
      .offset(offset)
      .execute()

    return result.map((row) => this.mapRunRow(row))
  }

  async getRun(id: string): Promise<WorkflowRun | null> {
    const row = await this.db
      .selectFrom('workflowRuns')
      .select([
        runIdSelect(this.db, 'workflowRunId').as('workflowRunId'),
        'workflow',
        'status',
        'input',
        'output',
        'error',
        'inline',
        'graphHash',
        'deterministic',
        'plannedSteps',
        'wire',
        'createdAt',
        'updatedAt',
      ])
      .where('workflowRunId', '=', id)
      .executeTakeFirst()

    if (!row) return null
    return this.mapRunRow(row)
  }

  async getRunSteps(
    runId: string
  ): Promise<
    Array<StepState & { stepName: string; rpcName?: string; data?: any }>
  > {
    const result = await this.db
      .selectFrom('workflowStep as s')
      .select([
        's.workflowStepId',
        's.stepName',
        's.rpcName',
        's.data',
        's.status',
        's.result',
        's.error',
        's.childRunId',
        's.retries',
        's.retryDelay',
        's.createdAt',
        's.updatedAt',
      ])
      .select((eb) =>
        eb
          .selectFrom('workflowStepHistory')
          .select(eb.fn.countAll<number>().as('cnt'))
          .whereRef(
            'workflowStepHistory.workflowStepId',
            '=',
            's.workflowStepId'
          )
          .as('attemptCount')
      )
      // Build these correlated subqueries through the query builder rather
      // than a raw `sql` fragment so the active schema (e.g.
      // `withSchema('app')`) is applied to `workflow_step_history`. A raw
      // fragment hardcodes an unqualified table name and dies against a
      // connection whose search_path does not include the schema.
      .select((eb) =>
        eb
          .selectFrom('workflowStepHistory')
          .select((eb2) => eb2.fn.max('workflowStepHistory.runningAt').as('m'))
          .whereRef(
            'workflowStepHistory.workflowStepId',
            '=',
            's.workflowStepId'
          )
          .as('runningAt')
      )
      .select((eb) =>
        eb
          .selectFrom('workflowStepHistory')
          .select((eb2) =>
            eb2.fn.max('workflowStepHistory.succeededAt').as('m')
          )
          .whereRef(
            'workflowStepHistory.workflowStepId',
            '=',
            's.workflowStepId'
          )
          .as('succeededAt')
      )
      .select((eb) =>
        eb
          .selectFrom('workflowStepHistory')
          .select((eb2) => eb2.fn.max('workflowStepHistory.failedAt').as('m'))
          .whereRef(
            'workflowStepHistory.workflowStepId',
            '=',
            's.workflowStepId'
          )
          .as('failedAt')
      )
      .where('s.workflowRunId', '=', runId)
      .orderBy('s.createdAt', 'asc')
      .execute()

    return result.map((row) => ({
      stepId: row.workflowStepId,
      stepName: row.stepName,
      rpcName: row.rpcName ?? undefined,
      data: parseJson(row.data),
      status: row.status as StepState['status'],
      result: parseJson(row.result),
      error: parseJson(row.error),
      childRunId: row.childRunId ?? undefined,
      attemptCount: Number(row.attemptCount || 1),
      retries: row.retries != null ? Number(row.retries) : undefined,
      retryDelay: row.retryDelay ?? undefined,
      createdAt: new Date(row.createdAt as unknown as string),
      updatedAt: new Date(row.updatedAt as unknown as string),
      runningAt: row.runningAt
        ? new Date(row.runningAt as unknown as string)
        : undefined,
      succeededAt: row.succeededAt
        ? new Date(row.succeededAt as unknown as string)
        : undefined,
      failedAt: row.failedAt
        ? new Date(row.failedAt as unknown as string)
        : undefined,
    }))
  }

  async getRunHistory(
    runId: string
  ): Promise<Array<StepState & { stepName: string }>> {
    const result = await this.db
      .selectFrom('workflowStep as s')
      .innerJoin(
        'workflowStepHistory as h',
        'h.workflowStepId',
        's.workflowStepId'
      )
      .select([
        's.workflowStepId',
        's.stepName',
        's.fromStepName',
        's.retries',
        's.retryDelay',
        'h.status',
        'h.result',
        'h.error',
        'h.attempt',
        'h.createdAt',
        'h.runningAt',
        'h.scheduledAt',
        'h.succeededAt',
        'h.failedAt',
      ])
      .where('s.workflowRunId', '=', runId)
      // `attempt` breaks the tie when a retry lands in the same millisecond as
      // the attempt it replaces, which `createdAt` alone cannot order.
      .orderBy('h.createdAt', 'asc')
      .orderBy('h.attempt', 'asc')
      .execute()

    let attemptCounters: Record<string, number> = {}
    return result.map((row) => {
      const stepId = row.workflowStepId
      attemptCounters[stepId] = (attemptCounters[stepId] ?? 0) + 1

      return {
        stepId,
        stepName: row.stepName,
        fromStepName: row.fromStepName ?? undefined,
        status: row.status as StepState['status'],
        result: parseJson(row.result),
        error: parseJson(row.error),
        attemptCount: attemptCounters[stepId]!,
        retries: row.retries != null ? Number(row.retries) : undefined,
        retryDelay: row.retryDelay ?? undefined,
        createdAt: new Date(row.createdAt as unknown as string),
        updatedAt: new Date(row.createdAt as unknown as string),
        runningAt: row.runningAt
          ? new Date(row.runningAt as unknown as string)
          : undefined,
        scheduledAt: row.scheduledAt
          ? new Date(row.scheduledAt as unknown as string)
          : undefined,
        succeededAt: row.succeededAt
          ? new Date(row.succeededAt as unknown as string)
          : undefined,
        failedAt: row.failedAt
          ? new Date(row.failedAt as unknown as string)
          : undefined,
      }
    })
  }

  async getDistinctWorkflowNames(): Promise<string[]> {
    const result = await this.db
      .selectFrom('workflowRuns')
      .select('workflow')
      .distinct()
      .orderBy('workflow')
      .execute()

    return result.map((row) => row.workflow)
  }

  async getWorkflowVersion(
    name: string,
    graphHash: string
  ): Promise<{ graph: any; source: string } | null> {
    const row = await this.db
      .selectFrom('workflowVersions')
      .select(['graph', 'source'])
      .where('workflowName', '=', name)
      .where('graphHash', '=', graphHash)
      .executeTakeFirst()

    if (!row) return null
    return {
      graph: parseJson(row.graph),
      source: row.source,
    }
  }

  async deleteRun(id: string): Promise<boolean> {
    return (await deleteRuns(this.db, this.storage, { workflowRunId: id })) > 0
  }

  /**
   * Each part is an index range: the runs started since `since`
   * (`workflow, created_at`), the running runs (`status, created_at`), the
   * failed runs since `since` joined to their failed steps
   * (`workflow_run_id, status`), and per workflow one `max(created_at)` probe.
   * The slow-run median reads the latest {@link SLOW_RUN_MEDIAN_SAMPLE} runs of
   * a workflow that has runs in flight. Storage is the counter table.
   */
  async getWorkflowSummary(options: {
    since: Date
  }): Promise<WorkflowSummary[]> {
    const now = new Date()
    const since = options.since

    const counts = await this.db
      .selectFrom('workflowRuns')
      .select((eb) => ['workflow', 'status', eb.fn.countAll().as('count')])
      // Every status, spelled out, so the range is on (status, created_at).
      .where('status', 'in', [...WORKFLOW_STATUSES])
      .where((eb) => runTimestampCompare(this.db, eb, 'createdAt', '>=', since))
      .groupBy(['workflow', 'status'])
      .execute()

    const running = await this.db
      .selectFrom('workflowRuns')
      .select([
        runIdSelect(this.db, 'workflowRunId').as('workflowRunId'),
        'workflow',
        runTimestampSelect(this.db, 'createdAt').as('createdAt'),
      ])
      .where('status', '=', 'running')
      .execute()

    const failedSteps = await this.db
      .selectFrom('workflowRuns as r')
      .innerJoin('workflowStep as s', 's.workflowRunId', 'r.workflowRunId')
      .select((eb) => [
        'r.workflow',
        's.stepName',
        eb.fn.count('r.workflowRunId').distinct().as('count'),
        runTimestampSelect(this.db, eb.fn.max('s.updatedAt') as any).as(
          'latestAt'
        ),
      ])
      .where('r.status', '=', 'failed')
      .where((eb) =>
        runTimestampCompare(this.db, eb, 'r.createdAt', '>=', since)
      )
      .where('s.status', '=', 'failed')
      .groupBy(['r.workflow', 's.stepName'])
      .execute()

    const storage = await this.storage.buckets()

    const runningByWorkflow = new Map<
      string,
      Array<{ id: string; startedAt: Date }>
    >()
    for (const row of running) {
      const list = runningByWorkflow.get(row.workflow) ?? []
      list.push({
        id: runIdText(this.db, row.workflowRunId),
        startedAt: runTimestamp(row.createdAt) ?? now,
      })
      runningByWorkflow.set(row.workflow, list)
    }

    const slowRunning: Array<{ workflow: string; slow: WorkflowSlowRunning }> =
      []
    for (const [workflow, list] of runningByWorkflow) {
      const latest = await this.db
        .selectFrom('workflowRuns')
        .select([
          'status',
          runTimestampSelect(this.db, 'createdAt').as('createdAt'),
          runTimestampSelect(this.db, 'updatedAt').as('updatedAt'),
        ])
        .where('workflow', '=', workflow)
        .orderBy('createdAt', 'desc')
        .limit(SLOW_RUN_MEDIAN_SAMPLE)
        .execute()
      const durations = latest
        .filter((row) => row.status === 'completed')
        .map(
          (row) =>
            (runTimestamp(row.updatedAt)?.getTime() ?? 0) -
            (runTimestamp(row.createdAt)?.getTime() ?? 0)
        )
      const slow = slowRunningOf(durations, list, now)
      if (slow) slowRunning.push({ workflow, slow })
    }

    const listed = new Set<string>([
      ...counts.map((row) => row.workflow),
      ...runningByWorkflow.keys(),
      ...failedSteps.map((row) => row.workflow),
      ...storage.map((bucket) => bucket.workflow),
    ])
    const lastStartedAt = await Promise.all(
      [...listed].map(async (workflow) => {
        const row = await this.db
          .selectFrom('workflowRuns')
          .select((eb) =>
            runTimestampSelect(this.db, eb.fn.max('createdAt') as any).as('at')
          )
          .where('workflow', '=', workflow)
          .executeTakeFirst()
        return { workflow, at: runTimestamp(row?.at) }
      })
    )

    return assembleWorkflowSummaries({
      counts: counts.map((row) => ({
        workflow: row.workflow,
        status: row.status,
        count: Number(row.count),
      })),
      runningNow: [...runningByWorkflow].map(([workflow, list]) => ({
        workflow,
        count: list.length,
      })),
      lastStartedAt,
      failedSteps: failedSteps.map((row) => ({
        workflow: row.workflow,
        stepName: row.stepName,
        count: Number(row.count),
        latestAt: runTimestamp(row.latestAt) ?? now,
      })),
      slowRunning,
      storage,
      now,
    })
  }

  /**
   * Keyset paging over `(workflow, created_at)`, `(workflow, status,
   * created_at)`, `(workflow, updated_at)` or the duration expression index;
   * the last three come with the `workflow-storage` schema. `totalCount` is
   * an index range count, on the first page only.
   */
  async listRunPage(options: WorkflowRunPageOptions): Promise<WorkflowRunPage> {
    return listRunPage(this.db, options)
  }

  async clearRuns(options: {
    workflowName: string
    olderThan: Date
    keepFailed?: boolean
  }): Promise<number> {
    return deleteRuns(this.db, this.storage, {
      workflow: options.workflowName,
      statuses: clearableWorkflowStatuses(options.keepFailed),
      createdBefore: options.olderThan,
      cancelledSettledBefore: new Date(Date.now() - CANCELLED_CLEANUP_GRACE_MS),
    })
  }

  async recountStorage(options?: {
    workflowName?: string
  }): Promise<{ workflows: number }> {
    return recountStorage(this.db, this.storage, options?.workflowName)
  }

  private mapRunRow(row: any): WorkflowRun {
    return {
      id: runIdText(this.db, row.workflowRunId),
      workflow: row.workflow as string,
      status: row.status as WorkflowStatus,
      input: parseJson(row.input),
      output: parseJson(row.output),
      error: parseJson(row.error),
      inline: row.inline as boolean | undefined,
      graphHash: row.graphHash as string | undefined,
      deterministic: row.deterministic as boolean | undefined,
      plannedSteps: parseJson(row.plannedSteps),
      wire: parseJson(row.wire) ?? { type: 'unknown' },
      createdAt: new Date(row.createdAt as string),
      updatedAt: new Date(row.updatedAt as string),
    }
  }
}
