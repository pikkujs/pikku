import type {
  WorkflowPlannedStep,
  WorkflowRun,
  StepState,
  WorkflowStatus,
  WorkflowRunService,
} from '@pikku/core/workflow'
import type { Db, Collection } from 'mongodb'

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
  cancelledAt: Date | null
}

interface WorkflowVersionDoc {
  workflowName: string
  graphHash: string
  graph: any
  source: string
  createdAt: Date
}

/**
 * For every collection holding workflow state, whatever the connection defaults
 * to: a write must survive a failover, and a read must see the latest one.
 *
 * knowledge: decisions/internals/each-workflow-store-reads-the-latest-write.md (@pikku/core)
 */
export const WORKFLOW_STATE_OPTIONS = {
  readPreference: 'primary',
  writeConcern: { w: 'majority' },
} as const

export class MongoDBWorkflowRunService implements WorkflowRunService {
  private runs: Collection<WorkflowRunDoc>
  private steps: Collection<WorkflowStepDoc>
  private stepHistory: Collection<WorkflowStepHistoryDoc>
  private versions: Collection<WorkflowVersionDoc>

  constructor(db: Db) {
    this.runs = db.collection<WorkflowRunDoc>(
      'workflow_runs',
      WORKFLOW_STATE_OPTIONS
    )
    this.steps = db.collection<WorkflowStepDoc>(
      'workflow_step',
      WORKFLOW_STATE_OPTIONS
    )
    this.stepHistory = db.collection<WorkflowStepHistoryDoc>(
      'workflow_step_history',
      WORKFLOW_STATE_OPTIONS
    )
    this.versions = db.collection<WorkflowVersionDoc>(
      'workflow_versions',
      WORKFLOW_STATE_OPTIONS
    )
  }

  async listRuns(options?: {
    workflowName?: string
    status?: string
    limit?: number
    offset?: number
  }): Promise<WorkflowRun[]> {
    const { workflowName, status, limit = 50, offset = 0 } = options ?? {}

    const filter: Record<string, any> = {}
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
    const row = await this.runs.findOne({ _id: id })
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
      runningAt: latest.get(row._id)?.runningAt
        ? new Date(latest.get(row._id)!.runningAt!)
        : undefined,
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
        cancelledAt: row.cancelledAt ? new Date(row.cancelledAt) : undefined,
      }
    })
  }

  async getDistinctWorkflowNames(): Promise<string[]> {
    const result = await this.runs.distinct('workflow')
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
    const steps = await this.steps.find({ workflowRunId: id }).toArray()
    const stepIds = steps.map((s) => s._id)

    if (stepIds.length > 0) {
      await this.stepHistory.deleteMany({ workflowStepId: { $in: stepIds } })
      await this.steps.deleteMany({ workflowRunId: id })
    }

    const result = await this.runs.deleteOne({ _id: id })
    return result.deletedCount > 0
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
