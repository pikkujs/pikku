import type {
  WorkflowPlannedStep,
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
  assembleWorkflowSummaries,
  clearableWorkflowStatuses,
  slowRunningOf,
} from '@pikku/core/workflow'
import type { Db, Collection } from 'mongodb'
import {
  LIVE_RUNS,
  MongoDBWorkflowStorage,
} from './mongodb-workflow-storage.js'
import { listRunPage } from './mongodb-workflow-run-page.js'

interface WorkflowRunDoc {
  _id: string
  workflow: string
  status: string
  input: any
  output: any | null
  error: any | null
  state: Record<string, unknown>
  inline: boolean
  graphHash: string | null
  deterministic?: boolean
  plannedSteps?: WorkflowPlannedStep[]
  wire: any | null
  /** What the run and its steps store, counted as they are written. */
  storedBytes?: number
  /** Set once a delete has claimed the run; reads skip it. */
  deletingAt?: Date
  deletingBy?: string
  /** `updatedAt - createdAt`, kept at each status change so a listing can sort by it. */
  durationMs?: number
  createdAt: Date
  updatedAt: Date
}

interface WorkflowStepDoc {
  _id: string
  workflowRunId: string
  stepName: string
  rpcName: string | null
  data: any | null
  status: string
  result: any | null
  error: any | null
  childRunId?: string
  branchTaken: string | null
  retries: number | null
  retryDelay: string | null
  attempt: number
  createdAt: Date
  updatedAt: Date
}

interface WorkflowStepHistoryDoc {
  _id: string
  workflowStepId: string
  status: string
  result: any | null
  error: any | null
  attempt: number
  createdAt: Date
  runningAt: Date | null
  scheduledAt: Date | null
  succeededAt: Date | null
  failedAt: Date | null
}

interface WorkflowVersionDoc {
  workflowName: string
  graphHash: string
  graph: any
  source: string
  createdAt: Date
}

export class MongoDBWorkflowRunService implements WorkflowRunService {
  private runs: Collection<WorkflowRunDoc>
  private steps: Collection<WorkflowStepDoc>
  private stepHistory: Collection<WorkflowStepHistoryDoc>
  private versions: Collection<WorkflowVersionDoc>
  private storage: MongoDBWorkflowStorage

  constructor(db: Db, options: { claimLeaseMs?: number } = {}) {
    this.storage = new MongoDBWorkflowStorage(db, options)
    this.runs = db.collection<WorkflowRunDoc>('workflow_runs')
    this.steps = db.collection<WorkflowStepDoc>('workflow_step')
    this.stepHistory = db.collection<WorkflowStepHistoryDoc>(
      'workflow_step_history'
    )
    this.versions = db.collection<WorkflowVersionDoc>('workflow_versions')
  }

  async listRuns(options?: {
    workflowName?: string
    status?: string
    limit?: number
    offset?: number
  }): Promise<WorkflowRun[]> {
    const { workflowName, status, limit = 50, offset = 0 } = options ?? {}

    const filter: Record<string, any> = { ...LIVE_RUNS }
    if (workflowName) filter.workflow = workflowName
    if (status) filter.status = status

    const result = await this.runs
      .find(filter)
      .sort({ createdAt: -1 })
      .skip(offset)
      .limit(limit)
      .toArray()

    return result.map((row) => this.mapRunRow(row))
  }

  async getRun(id: string): Promise<WorkflowRun | null> {
    const row = await this.runs.findOne({ _id: id, ...LIVE_RUNS })
    if (!row) return null
    return this.mapRunRow(row)
  }

  async getRunSteps(
    runId: string
  ): Promise<
    Array<StepState & { stepName: string; rpcName?: string; data?: any }>
  > {
    const result = await this.steps
      .find({ workflowRunId: runId })
      .sort({ createdAt: 1 })
      .toArray()

    const history = await this.stepHistory
      .find({ workflowStepId: { $in: result.map((row) => row._id) } })
      .sort({ createdAt: 1, attempt: 1 })
      .toArray()
    const latest = new Map<string, (typeof history)[number]>()
    for (const row of history) latest.set(row.workflowStepId, row)

    return result.map((row) => ({
      stepId: row._id,
      stepName: row.stepName,
      rpcName: row.rpcName ?? undefined,
      data: row.data ?? undefined,
      childRunId: row.childRunId ?? undefined,
      succeededAt: latest.get(row._id)?.succeededAt
        ? new Date(latest.get(row._id)!.succeededAt!)
        : undefined,
      failedAt: latest.get(row._id)?.failedAt
        ? new Date(latest.get(row._id)!.failedAt!)
        : undefined,
      status: row.status as StepState['status'],
      result: row.result ?? undefined,
      error: row.error ?? undefined,
      attemptCount: row.attempt,
      retries: row.retries != null ? Number(row.retries) : undefined,
      retryDelay: row.retryDelay ?? undefined,
      createdAt: new Date(row.createdAt),
      updatedAt: new Date(row.updatedAt),
    }))
  }

  async getRunHistory(
    runId: string
  ): Promise<Array<StepState & { stepName: string }>> {
    const steps = await this.steps.find({ workflowRunId: runId }).toArray()

    const stepMap = new Map(steps.map((s) => [s._id, s]))
    const stepIds = steps.map((s) => s._id)

    const history = await this.stepHistory
      .find({ workflowStepId: { $in: stepIds } })
      .sort({ createdAt: 1, attempt: 1 })
      .toArray()

    return history.map((row) => {
      const stepId = row.workflowStepId
      const step = stepMap.get(stepId)!

      return {
        stepId,
        stepName: step.stepName,
        status: row.status as StepState['status'],
        result: row.result ?? undefined,
        error: row.error ?? undefined,
        attemptCount: row.attempt,
        retries: step.retries != null ? Number(step.retries) : undefined,
        retryDelay: step.retryDelay ?? undefined,
        createdAt: new Date(row.createdAt),
        updatedAt: new Date(row.createdAt),
        runningAt: row.runningAt ? new Date(row.runningAt) : undefined,
        scheduledAt: row.scheduledAt ? new Date(row.scheduledAt) : undefined,
        succeededAt: row.succeededAt ? new Date(row.succeededAt) : undefined,
        failedAt: row.failedAt ? new Date(row.failedAt) : undefined,
      }
    })
  }

  async getDistinctWorkflowNames(): Promise<string[]> {
    const result = await this.runs.distinct('workflow', LIVE_RUNS)
    return result.sort()
  }

  async getWorkflowVersion(
    name: string,
    graphHash: string
  ): Promise<{ graph: any; source: string } | null> {
    const row = await this.versions.findOne({
      workflowName: name,
      graphHash,
    })

    if (!row) return null
    return {
      graph: row.graph,
      source: row.source,
    }
  }

  async deleteRun(id: string): Promise<boolean> {
    return (await this.storage.deleteRuns({ _id: id })) > 0
  }

  /**
   * Each part is an index range: runs since `since` (`createdAt`), running
   * runs (`status, createdAt`), failed runs since `since` looked up against
   * their failed steps (`workflowRunId`), and per workflow one latest-run probe
   * (`workflow, createdAt`). The slow-run median reads the latest
   * {@link SLOW_RUN_MEDIAN_SAMPLE} runs of a workflow with runs in flight.
   * Storage is the counter collection.
   */
  async getWorkflowSummary(options: {
    since: Date
  }): Promise<WorkflowSummary[]> {
    const now = new Date()
    const since = options.since

    const counts = await this.runs
      .aggregate<{ _id: { workflow: string; status: string }; count: number }>([
        { $match: { createdAt: { $gte: since }, ...LIVE_RUNS } },
        {
          $group: {
            _id: { workflow: '$workflow', status: '$status' },
            count: { $sum: 1 },
          },
        },
      ])
      .toArray()

    const running = await this.runs
      .find(
        { status: 'running', ...LIVE_RUNS },
        { projection: { workflow: 1, createdAt: 1 } }
      )
      .toArray()

    const failedSteps = await this.runs
      .aggregate<{
        _id: { workflow: string; stepName: string }
        runs: string[]
        latestAt: Date
      }>([
        {
          $match: {
            status: 'failed',
            createdAt: { $gte: since },
            ...LIVE_RUNS,
          },
        },
        {
          $lookup: {
            from: 'workflow_step',
            localField: '_id',
            foreignField: 'workflowRunId',
            as: 'step',
            pipeline: [
              { $match: { status: 'failed' } },
              { $project: { stepName: 1, updatedAt: 1 } },
            ],
          },
        },
        { $unwind: '$step' },
        {
          $group: {
            _id: { workflow: '$workflow', stepName: '$step.stepName' },
            runs: { $addToSet: '$_id' },
            latestAt: { $max: '$step.updatedAt' },
          },
        },
      ])
      .toArray()

    const storage = await this.storage.buckets()

    const runningByWorkflow = new Map<
      string,
      Array<{ id: string; startedAt: Date }>
    >()
    for (const run of running) {
      const list = runningByWorkflow.get(run.workflow) ?? []
      list.push({ id: run._id, startedAt: run.createdAt })
      runningByWorkflow.set(run.workflow, list)
    }

    const slowRunning: Array<{ workflow: string; slow: WorkflowSlowRunning }> =
      []
    for (const [workflow, list] of runningByWorkflow) {
      const latest = await this.runs
        .find(
          { workflow, ...LIVE_RUNS },
          { projection: { status: 1, createdAt: 1, updatedAt: 1 } }
        )
        .sort({ createdAt: -1 })
        .limit(SLOW_RUN_MEDIAN_SAMPLE)
        .toArray()
      const durations = latest
        .filter((run) => run.status === 'completed')
        .map((run) => run.updatedAt.getTime() - run.createdAt.getTime())
      const slow = slowRunningOf(durations, list, now)
      if (slow) slowRunning.push({ workflow, slow })
    }

    const listed = new Set<string>([
      ...counts.map((row) => row._id.workflow),
      ...runningByWorkflow.keys(),
      ...failedSteps.map((row) => row._id.workflow),
      ...storage.map((bucket) => bucket.workflow),
    ])
    const lastStartedAt = await Promise.all(
      [...listed].map(async (workflow) => {
        const latest = await this.runs.findOne(
          { workflow, ...LIVE_RUNS },
          { sort: { createdAt: -1 }, projection: { createdAt: 1 } }
        )
        return { workflow, at: latest?.createdAt ?? null }
      })
    )

    return assembleWorkflowSummaries({
      counts: counts.map((row) => ({
        workflow: row._id.workflow,
        status: row._id.status,
        count: row.count,
      })),
      runningNow: [...runningByWorkflow].map(([workflow, list]) => ({
        workflow,
        count: list.length,
      })),
      lastStartedAt,
      failedSteps: failedSteps.map((row) => ({
        workflow: row._id.workflow,
        stepName: row._id.stepName,
        count: row.runs.length,
        latestAt: row.latestAt,
      })),
      slowRunning,
      storage,
      now,
    })
  }

  /**
   * Keyset paging on `{ workflow, status, createdAt }`, `{ workflow,
   * createdAt }`, `{ workflow, updatedAt }` or `{ workflow, durationMs }`.
   * `totalCount` is an index count, on the first page only.
   */
  async listRunPage(options: WorkflowRunPageOptions): Promise<WorkflowRunPage> {
    return listRunPage(this.runs as any, this.steps as any, options)
  }

  async clearRuns(options: {
    workflowName: string
    olderThan: Date
    keepFailed?: boolean
  }): Promise<number> {
    return this.storage.deleteRuns(
      {
        workflow: options.workflowName,
        status: { $in: clearableWorkflowStatuses(options.keepFailed) },
        createdAt: { $lt: options.olderThan },
        // A cancelled run's unwind may still be pending: only once settled.
        // Covers an unwind that starts within CANCELLED_CLEANUP_GRACE_MS of
        // the cancel; one that starts later than that is not protected.
        $or: [
          { status: { $ne: 'cancelled' } },
          {
            updatedAt: {
              $lt: new Date(Date.now() - CANCELLED_CLEANUP_GRACE_MS),
            },
          },
        ],
      },
      // A run an earlier call claimed and did not finish is finished here,
      // whatever its status.
      { workflow: options.workflowName }
    )
  }

  async recountStorage(options?: {
    workflowName?: string
  }): Promise<{ workflows: number }> {
    return this.storage.recount(options?.workflowName)
  }

  private mapRunRow(row: WorkflowRunDoc): WorkflowRun {
    return {
      id: row._id,
      workflow: row.workflow,
      status: row.status as WorkflowStatus,
      input: row.input,
      output: row.output ?? undefined,
      error: row.error ?? undefined,
      inline: row.inline,
      graphHash: row.graphHash ?? undefined,
      deterministic: row.deterministic ?? undefined,
      plannedSteps: row.plannedSteps ?? undefined,
      wire: row.wire ?? { type: 'unknown' },
      createdAt: new Date(row.createdAt),
      updatedAt: new Date(row.updatedAt),
    }
  }
}
