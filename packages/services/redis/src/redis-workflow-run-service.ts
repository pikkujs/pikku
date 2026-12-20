import type {
  WorkflowRun,
  StepState,
  WorkflowStatus,
  WorkflowRunService,
  WorkflowSummary,
  WorkflowRunPage,
  WorkflowRunPageOptions,
} from '@pikku/core/workflow'
import {
  CANCELLED_CLEANUP_GRACE_MS,
  clearableWorkflowStatuses,
} from '@pikku/core/workflow'
import type { Redis } from 'ioredis'
import { RedisWorkflowIndex } from './redis-workflow-index.js'

/**
 * Delete a run and the keys prepared for it in one script, and return what it
 * read from the run hash as it did, so the index is taken off with the
 * metadata of what was actually deleted.
 *
 * `KEYS[1]` is the run hash, the rest are its state, step and history keys.
 * `ARGV`: the createdAt the keys were prepared for ('' for any), the workflow
 * the run must belong to ('' for any), the cutoff in ms a run must have
 * started before ('' for none), the number of keys per DEL, the time now in ms
 * and the grace period in ms ('' for none) that a `cancelled` run must have
 * been left alone for, then the statuses it may be in (none for any).
 * A run that no longer matches (gone, or its id reused by a run of another
 * workflow, a newer one, or one in another status) is left whole and the
 * reply is empty. Otherwise: workflow, status, failedStep, storedBytes,
 * counted, createdAt. Keys go in chunks, so a run with many steps cannot
 * exceed the argument limit of one DEL.
 */
const DELETE_RUN = `
if redis.call('EXISTS', KEYS[1]) == 0 then return {} end
local f = redis.call('HMGET', KEYS[1], 'workflow', 'status', 'failedStep', 'storedBytes', 'counted', 'createdAt', 'updatedAt')
local workflow = f[1] or ''
local status = f[2] or ''
local createdAt = f[6] or ''
if ARGV[1] ~= '' and createdAt ~= ARGV[1] then return {} end
if ARGV[2] ~= '' and workflow ~= ARGV[2] then return {} end
if ARGV[3] ~= '' and (tonumber(createdAt) == nil or tonumber(createdAt) >= tonumber(ARGV[3])) then return {} end
if ARGV[5] ~= '' and status == 'cancelled' then
  local updatedAt = tonumber(f[7])
  if updatedAt == nil or tonumber(ARGV[5]) - updatedAt < tonumber(ARGV[6]) then return {} end
end
if #ARGV > 6 then
  local allowed = false
  for i = 7, #ARGV do
    if status == ARGV[i] then allowed = true end
  end
  if not allowed then return {} end
end
local total = #KEYS
local first = 1
while first <= total do
  local last = math.min(first + tonumber(ARGV[4]) - 1, total)
  redis.call('DEL', unpack(KEYS, first, last))
  first = last + 1
end
return { workflow, status, f[3] or '', f[4] or '', f[5] or '', createdAt }
`

export class RedisWorkflowRunService implements WorkflowRunService {
  private index: RedisWorkflowIndex

  constructor(
    private redis: Redis,
    private keyPrefix = 'workflows',
    options?: { deleteChunk?: number; selectBatch?: number }
  ) {
    this.index = new RedisWorkflowIndex(redis, keyPrefix, options?.selectBatch)
    this.deleteChunk = options?.deleteChunk ?? 1000
  }

  /** Keys per `DEL` inside the delete script. */
  private deleteChunk: number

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
   * The step hashes that belong to run `id`, as `[stepKey, stepId]`. A step
   * hash carries the id of its run, and belongs to it only if that is `id`
   * exactly: the key pattern alone also matches the steps of a run whose id
   * is `id:something`. A hash from before the run id was stored can only go by
   * its key, so it is taken only if no run exists under a longer id that the
   * key also reads as (`id:a` for the key `id:a:step`).
   */
  private async ownedSteps(
    id: string
  ): Promise<Array<[string, string | null | undefined]>> {
    const owned: Array<[string, string | null | undefined]> = []
    for (const key of await this.scanKeys(this.stepKeyPattern(id))) {
      const [runId, stepId] = await this.redis.hmget(key, 'runId', 'stepId')
      if (runId) {
        if (runId === id) owned.push([key, stepId])
        continue
      }
      const rest = this.extractStepName(key, id).split(':')
      let other = false
      for (let i = 1; i < rest.length && !other; i++) {
        const candidate = `${id}:${rest.slice(0, i).join(':')}`
        other = (await this.redis.exists(this.runKey(candidate))) === 1
      }
      if (!other) owned.push([key, stepId])
    }
    return owned
  }

  /**
   * Delete a run, its steps, their history and its state hash in one script
   * that checks the run as it deletes: still the instance that was inspected,
   * and, if `guard` is given, still of that workflow, started before its
   * cutoff and in one of its statuses. A run that has moved on or been
   * replaced since it was selected (cancel starting compensation, an id reused)
   * is left whole. The index is taken off with what the script read from the
   * deleted run, so it is the deleted instance's memberships and bytes that go.
   * If that index write fails the error is thrown after the run is gone;
   * `recountStorage` of the workflow repairs the index.
   */
  private async removeRun(
    id: string,
    guard?: { workflow: string; olderThan: Date; statuses: string[] },
    onIndexError?: (error: Error) => void
  ): Promise<boolean> {
    // The instance the step keys are collected for; the script checks it.
    const createdAt =
      (await this.redis.hget(this.runKey(id), 'createdAt')) ?? ''
    const keys = [this.runKey(id), this.runStateKey(id)]
    for (const [stepKey, stepId] of await this.ownedSteps(id)) {
      keys.push(stepKey)
      if (stepId) keys.push(this.stepHistoryKey(stepId))
    }
    const reply = (await this.redis.eval(
      DELETE_RUN,
      keys.length,
      ...keys,
      createdAt,
      guard?.workflow ?? '',
      guard ? String(guard.olderThan.getTime()) : '',
      String(this.deleteChunk),
      guard ? String(Date.now()) : '',
      guard ? String(CANCELLED_CLEANUP_GRACE_MS) : '',
      ...(guard?.statuses ?? [])
    )) as string[] | null
    if (!reply || reply.length === 0) return false
    const [workflow, status, failedStep, storedBytes, counted] = reply
    try {
      await this.index.deleted({
        id,
        workflow: workflow || null,
        status: status || null,
        failedStep: failedStep || null,
        storedBytes: storedBytes || null,
        counted,
      })
    } catch (error) {
      // The run is gone either way. A caller that is deleting many hands the
      // error back to report once; otherwise it is thrown.
      if (!onIndexError) throw error
      onIndexError(error as Error)
    }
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
    if (statuses.length === 0) return 0
    let deleted = 0
    const indexErrors: Error[] = []
    // Each page is cleared before the next is read, and the next starts after
    // the last (score, id) read, so what is deleted, left or replaced meanwhile
    // cannot make it skip or repeat a run.
    for (const status of new Set(statuses)) {
      let after: { score: number; id: string } | undefined
      for (;;) {
        const page = await this.index.runsBeforePage(
          options.workflowName,
          status,
          options.olderThan,
          after
        )
        for (const { id: runId } of page) {
          const removed = await this.removeRun(
            runId,
            {
              workflow: options.workflowName,
              olderThan: options.olderThan,
              statuses,
            },
            (error) => indexErrors.push(error)
          )
          if (removed) deleted++
        }
        if (page.length < this.index.batchSize) break
        after = page[page.length - 1]
      }
    }
    if (indexErrors.length > 0) {
      throw new Error(
        `redis workflow cleanup: deleted ${deleted} runs, but taking ${indexErrors.length} off the index failed (${indexErrors[0]!.message}); recountStorage({ workflowName: '${options.workflowName}' }) repairs the index`
      )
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
