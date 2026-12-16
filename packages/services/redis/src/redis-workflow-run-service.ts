import type {
  WorkflowRun,
  StepState,
  WorkflowStatus,
  WorkflowRunService,
  WorkflowSummary,
  WorkflowRunPage,
  WorkflowRunPageOptions,
} from '@pikku/core/workflow'
import { clearableWorkflowStatuses } from '@pikku/core/workflow'
import type { Redis } from 'ioredis'
import { RedisWorkflowIndex } from './redis-workflow-index.js'

/** Delete `KEYS` only while the run in `KEYS[1]` is in one of the statuses in `ARGV`. */
const DELETE_RUN_IN_STATUS = `
local status = redis.call('HGET', KEYS[1], 'status')
for _, allowed in ipairs(ARGV) do
  if status == allowed then
    redis.call('DEL', unpack(KEYS))
    return 1
  end
end
return 0
`

export class RedisWorkflowRunService implements WorkflowRunService {
  private index: RedisWorkflowIndex

  constructor(
    private redis: Redis,
    private keyPrefix = 'workflows'
  ) {
    this.index = new RedisWorkflowIndex(redis, keyPrefix)
  }

  private runKey(runId: string): string {
    return `${this.keyPrefix}:run:${runId}`
  }

  private stepKeyPattern(runId: string): string {
    return `${this.keyPrefix}:step:${runId}:*`
  }

  private runStateKey(runId: string): string {
    return `${this.keyPrefix}:run-state:${runId}`
  }

  private stepHistoryKey(stepId: string): string {
    return `${this.keyPrefix}:step-history:${stepId}`
  }

  private versionKey(name: string, graphHash: string): string {
    return `${this.keyPrefix}:version:${name}:${graphHash}`
  }

  async listRuns(options?: {
    workflowName?: string
    status?: string
    limit?: number
    offset?: number
  }): Promise<WorkflowRun[]> {
    const { workflowName, status, limit = 50, offset = 0 } = options ?? {}

    const runKeys = await this.scanKeys(`${this.keyPrefix}:run:*`)

    const runs: WorkflowRun[] = []
    for (const key of runKeys) {
      const data = await this.redis.hgetall(key)
      if (!data.id) continue

      if (workflowName && data.workflow !== workflowName) continue
      if (status && data.status !== status) continue

      runs.push(this.mapRunData(data))
    }

    runs.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())

    return runs.slice(offset, offset + limit)
  }

  async getRun(id: string): Promise<WorkflowRun | null> {
    const data = await this.redis.hgetall(this.runKey(id))
    if (!data.id) return null
    return this.mapRunData(data)
  }

  async getRunSteps(
    runId: string
  ): Promise<
    Array<StepState & { stepName: string; rpcName?: string; data?: any }>
  > {
    const stepKeys = await this.scanKeys(this.stepKeyPattern(runId))

    const steps: Array<
      StepState & { stepName: string; rpcName?: string; data?: any }
    > = []

    for (const key of stepKeys) {
      const data = await this.redis.hgetall(key)
      if (!data.stepId) continue

      const settled = data.status === 'succeeded' || data.status === 'failed'
      const [latest] = settled
        ? await this.redis.zrange(this.stepHistoryKey(data.stepId), '-1', '-1')
        : []
      const finished = latest ? JSON.parse(latest) : undefined

      steps.push({
        stepId: data.stepId,
        stepName: this.extractStepName(key, runId),
        succeededAt: finished?.succeededAt
          ? new Date(finished.succeededAt)
          : undefined,
        failedAt: finished?.failedAt ? new Date(finished.failedAt) : undefined,
        rpcName: data.rpcName || undefined,
        data: data.data ? JSON.parse(data.data) : undefined,
        status: data.status as any,
        result: data.result ? JSON.parse(data.result) : undefined,
        error: data.error ? JSON.parse(data.error) : undefined,
        attemptCount: Number(data.attemptCount || 1),
        retries: data.retries ? Number(data.retries) : undefined,
        retryDelay: data.retryDelay || undefined,
        childRunId: data.childRunId || undefined,
        createdAt: new Date(Number(data.createdAt)),
        updatedAt: new Date(Number(data.updatedAt)),
      })
    }

    steps.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())

    return steps
  }

  async getRunHistory(
    runId: string
  ): Promise<Array<StepState & { stepName: string }>> {
    const stepKeys = await this.scanKeys(this.stepKeyPattern(runId))

    const allHistoryEntries: Array<StepState & { stepName: string }> = []

    for (const key of stepKeys) {
      const data = await this.redis.hgetall(key)
      if (!data.stepId) continue

      const historyEntries = await this.redis.zrange(
        this.stepHistoryKey(data.stepId),
        0,
        '-1'
      )

      for (const entryStr of historyEntries) {
        const entry = JSON.parse(entryStr)
        allHistoryEntries.push({
          stepId: entry.stepId,
          stepName: entry.stepName,
          status: entry.status,
          result: entry.result ? JSON.parse(entry.result) : undefined,
          error: entry.error ? JSON.parse(entry.error) : undefined,
          attemptCount: entry.attemptCount,
          retries: entry.retries,
          retryDelay: entry.retryDelay,
          createdAt: new Date(entry.createdAt),
          updatedAt: new Date(entry.createdAt),
          runningAt: entry.runningAt ? new Date(entry.runningAt) : undefined,
          scheduledAt: entry.scheduledAt
            ? new Date(entry.scheduledAt)
            : undefined,
          succeededAt: entry.succeededAt
            ? new Date(entry.succeededAt)
            : undefined,
          failedAt: entry.failedAt ? new Date(entry.failedAt) : undefined,
        })
      }
    }

    return allHistoryEntries.sort(
      (a, b) => a.createdAt.getTime() - b.createdAt.getTime()
    )
  }

  async getDistinctWorkflowNames(): Promise<string[]> {
    const runKeys = await this.scanKeys(`${this.keyPrefix}:run:*`)

    const names = new Set<string>()
    for (const key of runKeys) {
      const workflow = await this.redis.hget(key, 'workflow')
      if (workflow) names.add(workflow)
    }

    return [...names].sort()
  }

  async getWorkflowVersion(
    name: string,
    graphHash: string
  ): Promise<{ graph: any; source: string } | null> {
    const data = await this.redis.hgetall(this.versionKey(name, graphHash))
    if (!data.graph) return null
    return {
      graph: JSON.parse(data.graph),
      source: data.source!,
    }
  }

  async deleteRun(id: string): Promise<boolean> {
    return this.removeRun(id)
  }

  /**
   * Delete a run, its steps, their history and its state hash. With
   * `onlyStatuses` the delete is one script that checks the run's status as it
   * deletes, so a run that has moved on since it was selected (cancel starting
   * compensation) is left whole; only a call that removed the run takes it off
   * the index and counters.
   */
  private async removeRun(
    id: string,
    onlyStatuses?: string[]
  ): Promise<boolean> {
    const [workflow, status, failedStep, storedBytes] = await this.redis.hmget(
      this.runKey(id),
      'workflow',
      'status',
      'failedStep',
      'storedBytes'
    )
    const exists = await this.redis.exists(this.runKey(id))
    if (!exists) return false
    if (onlyStatuses && !onlyStatuses.includes(status!)) return false

    const stepKeys = await this.scanKeys(this.stepKeyPattern(id))

    const keysToDelete = [this.runKey(id), this.runStateKey(id)]

    for (const stepKey of stepKeys) {
      const stepId = await this.redis.hget(stepKey, 'stepId')
      keysToDelete.push(stepKey)
      if (stepId) {
        keysToDelete.push(this.stepHistoryKey(stepId))
      }
    }

    if (onlyStatuses) {
      const removed = await this.redis.eval(
        DELETE_RUN_IN_STATUS,
        keysToDelete.length,
        ...keysToDelete,
        ...onlyStatuses
      )
      if (!removed) return false
    } else {
      await this.redis.del(...keysToDelete)
    }
    await this.index.deleted({ id, workflow, status, failedStep, storedBytes })
    return true
  }

  /**
   * Read from the sorted sets and counters the workflow service keeps as it
   * writes: per workflow, a `ZCOUNT` per status, the running set, the failed
   * steps and the storage hash. Runs written before those indexes existed are
   * not counted until `recountStorage` has rebuilt them.
   */
  async getWorkflowSummary(options: {
    since: Date
  }): Promise<WorkflowSummary[]> {
    return this.index.summary(options.since)
  }

  /**
   * Keyset paging over the sorted sets the workflow service keeps, per
   * workflow and status. Runs written before those existed are listed once
   * `recountStorage` has indexed them. `since` and `until` need the createdAt
   * or status sort.
   */
  async listRunPage(options: WorkflowRunPageOptions): Promise<WorkflowRunPage> {
    return this.index.listRunPage(options)
  }

  /** Only indexed runs are found; `recountStorage` indexes older ones. */
  async clearRuns(options: {
    workflowName: string
    olderThan: Date
    keepFailed?: boolean
  }): Promise<number> {
    const statuses = clearableWorkflowStatuses(options.keepFailed)
    const runIds = await this.index.runsBefore(
      options.workflowName,
      statuses,
      options.olderThan
    )
    let deleted = 0
    for (const runId of runIds) {
      if (await this.removeRun(runId, statuses)) deleted++
    }
    return deleted
  }

  async recountStorage(options?: {
    workflowName?: string
  }): Promise<{ workflows: number }> {
    return this.index.recount(options?.workflowName)
  }

  private mapRunData(data: Record<string, string>): WorkflowRun {
    return {
      id: data.id!,
      workflow: data.workflow!,
      status: data.status! as WorkflowStatus,
      input: JSON.parse(data.input!),
      output: data.output ? JSON.parse(data.output) : undefined,
      error: data.error ? JSON.parse(data.error) : undefined,
      inline: data.inline === 'true' ? true : undefined,
      graphHash: data.graphHash || undefined,
      deterministic: data.deterministic === 'true' ? true : undefined,
      plannedSteps: data.plannedSteps
        ? JSON.parse(data.plannedSteps)
        : undefined,
      wire: data.wire ? JSON.parse(data.wire) : { type: 'unknown' },
      createdAt: new Date(Number(data.createdAt!)),
      updatedAt: new Date(Number(data.updatedAt!)),
    }
  }

  private extractStepName(key: string, runId: string): string {
    const prefix = `${this.keyPrefix}:step:${runId}:`
    return key.slice(prefix.length)
  }

  private async scanKeys(pattern: string): Promise<string[]> {
    const keys: string[] = []
    let cursor = '0'
    do {
      const [newCursor, foundKeys] = await this.redis.scan(
        cursor,
        'MATCH',
        pattern,
        'COUNT',
        100
      )
      cursor = newCursor
      keys.push(...foundKeys)
    } while (cursor !== '0')
    return keys
  }
}
