import type { Redis } from 'ioredis'
import {
  SLOW_RUN_MEDIAN_SAMPLE,
  STORAGE_BASELINE_DAY,
  WORKFLOW_STATUSES,
  assembleWorkflowSummaries,
  payloadBytes,
  slowRunningOf,
  storageDay,
  type WorkflowSlowRunning,
  type WorkflowStorageBucket,
  type WorkflowSummary,
  type WorkflowSummaryParts,
} from '@pikku/core/workflow'

const WRITTEN_FIELD = 'w:'
const SLOW_RUN_COMPLETED_SAMPLE = Math.min(100, SLOW_RUN_MEDIAN_SAMPLE)

/**
 * The indexes a Redis workflow store keeps beside its runs, so a summary is a
 * handful of sorted-set reads instead of a `SCAN` of every run:
 *
 * - `<prefix>:summary:workflows` — the workflows that have indexed runs
 * - `<prefix>:summary:<workflow>:status:<status>` — run ids scored by start
 * - `<prefix>:summary:<workflow>:failed-steps` — step names failed runs stopped at
 * - `<prefix>:summary:<workflow>:failed-step:<step>` — those runs, scored by start
 * - `<prefix>:summary:<workflow>:failed-latest` — step name → latest failure, ms
 * - `<prefix>:storage:<workflow>` — `bytes`, `runs`, `since` (or `baseline`)
 *   and a `w:<day>` field of bytes written per day
 *
 * Each run hash also keeps `storedBytes`, so a delete knows what to take off,
 * and `failedStep`, the last step that failed in it. Runs written before the
 * indexes existed are not in them until `recount` rebuilds them.
 */
export class RedisWorkflowIndex {
  constructor(
    private redis: Redis,
    private keyPrefix: string
  ) {}

  private runKey(runId: string) {
    return `${this.keyPrefix}:run:${runId}`
  }
  private workflowsKey() {
    return `${this.keyPrefix}:summary:workflows`
  }
  private statusKey(workflow: string, status: string) {
    return `${this.keyPrefix}:summary:${workflow}:status:${status}`
  }
  private failedStepsKey(workflow: string) {
    return `${this.keyPrefix}:summary:${workflow}:failed-steps`
  }
  private failedStepKey(workflow: string, stepName: string) {
    return `${this.keyPrefix}:summary:${workflow}:failed-step:${stepName}`
  }
  private failedLatestKey(workflow: string) {
    return `${this.keyPrefix}:summary:${workflow}:failed-latest`
  }
  private storageKey(workflow: string) {
    return `${this.keyPrefix}:storage:${workflow}`
  }

  /** A new run: indexed as running, and its input counted. */
  async created(
    runId: string,
    workflow: string,
    createdAt: number,
    inputBytes: number
  ): Promise<void> {
    const storage = this.storageKey(workflow)
    await this.redis
      .multi()
      .sadd(this.workflowsKey(), workflow)
      .zadd(this.statusKey(workflow, 'running'), createdAt, runId)
      .hincrby(this.runKey(runId), 'storedBytes', inputBytes)
      .hsetnx(storage, 'since', storageDay())
      .hincrby(storage, 'bytes', inputBytes)
      .hincrby(storage, 'runs', 1)
      .hincrby(storage, `${WRITTEN_FIELD}${storageDay()}`, inputBytes)
      .exec()
  }

  /** Bytes written to an existing run or one of its steps. */
  async addToRun(runId: string, bytes: number): Promise<void> {
    if (bytes === 0) return
    const workflow = await this.redis.hget(this.runKey(runId), 'workflow')
    if (!workflow) return
    const storage = this.storageKey(workflow)
    await this.redis
      .multi()
      .hincrby(this.runKey(runId), 'storedBytes', bytes)
      .hsetnx(storage, 'since', storageDay())
      .hincrby(storage, 'bytes', bytes)
      .hincrby(storage, `${WRITTEN_FIELD}${storageDay()}`, bytes)
      .exec()
  }

  /** A step failed: the run remembers it, should the run fail on it. */
  async stepFailed(runId: string, stepName: string): Promise<void> {
    await this.redis.hset(this.runKey(runId), 'failedStep', stepName)
  }

  /**
   * Move a run between status indexes. Called with the run's fields as they
   * were before the status was written.
   */
  async statusChanged(
    runId: string,
    previous: {
      workflow?: string | null
      status?: string | null
      createdAt?: string | null
      failedStep?: string | null
    },
    status: string
  ): Promise<void> {
    const { workflow, failedStep } = previous
    if (!workflow || previous.status === status) return
    const createdAt = Number(previous.createdAt) || Date.now()
    const multi = this.redis.multi()
    if (previous.status) {
      multi.zrem(this.statusKey(workflow, previous.status), runId)
    }
    multi.zadd(this.statusKey(workflow, status), createdAt, runId)
    if (failedStep) {
      if (status === 'failed') {
        multi
          .sadd(this.failedStepsKey(workflow), failedStep)
          .zadd(this.failedStepKey(workflow, failedStep), createdAt, runId)
          .hset(this.failedLatestKey(workflow), failedStep, Date.now())
      } else if (previous.status === 'failed') {
        multi.zrem(this.failedStepKey(workflow, failedStep), runId)
      }
    }
    await multi.exec()
  }

  /** Take a deleted run out of the indexes and off the counters. */
  async deleted(run: {
    id: string
    workflow?: string | null
    status?: string | null
    failedStep?: string | null
    storedBytes?: string | null
  }): Promise<void> {
    if (!run.workflow) return
    const multi = this.redis.multi()
    if (run.status) multi.zrem(this.statusKey(run.workflow, run.status), run.id)
    if (run.failedStep) {
      multi.zrem(this.failedStepKey(run.workflow, run.failedStep), run.id)
    }
    // A run with no `storedBytes` was never counted, so there is nothing to take off.
    if (run.storedBytes != null) {
      const storage = this.storageKey(run.workflow)
      multi
        .hincrby(storage, 'bytes', -Number(run.storedBytes))
        .hincrby(storage, 'runs', -1)
    }
    await multi.exec()
  }

  /** Indexed runs of one workflow in `statuses`, started before `before`. */
  async runsBefore(
    workflow: string,
    statuses: string[],
    before: Date
  ): Promise<string[]> {
    const ids: string[] = []
    for (const status of statuses) {
      ids.push(
        ...(await this.redis.zrangebyscore(
          this.statusKey(workflow, status),
          '-inf',
          `(${before.getTime()}`
        ))
      )
    }
    return ids
  }

  async summary(since: Date): Promise<WorkflowSummary[]> {
    const now = new Date()
    const workflows = await this.redis.smembers(this.workflowsKey())
    const parts: WorkflowSummaryParts = {
      counts: [],
      runningNow: [],
      lastStartedAt: [],
      failedSteps: [],
      slowRunning: [],
      storage: [],
      now,
    }
    const sinceMs = since.getTime()

    for (const workflow of workflows) {
      const reads = this.redis.pipeline()
      for (const status of WORKFLOW_STATUSES) {
        reads.zcount(this.statusKey(workflow, status), sinceMs, '+inf')
      }
      for (const status of WORKFLOW_STATUSES) {
        reads.zrevrange(this.statusKey(workflow, status), 0, 0, 'WITHSCORES')
      }
      reads.zrange(this.statusKey(workflow, 'running'), 0, -1, 'WITHSCORES')
      reads.smembers(this.failedStepsKey(workflow))
      reads.hgetall(this.failedLatestKey(workflow))
      reads.hgetall(this.storageKey(workflow))
      const results = ((await reads.exec()) ?? []).map(([, value]) => value)
      const n = WORKFLOW_STATUSES.length

      WORKFLOW_STATUSES.forEach((status, i) => {
        const count = Number(results[i])
        if (count > 0) parts.counts.push({ workflow, status, count })
      })
      const latest = Math.max(
        0,
        ...results
          .slice(n, 2 * n)
          .map((value) => Number((value as string[])[1] ?? 0))
      )
      parts.lastStartedAt.push({
        workflow,
        at: latest > 0 ? new Date(latest) : null,
      })

      const runningPairs = results[2 * n] as string[]
      const running: Array<{ id: string; startedAt: Date }> = []
      for (let i = 0; i < runningPairs.length; i += 2) {
        running.push({
          id: runningPairs[i]!,
          startedAt: new Date(Number(runningPairs[i + 1])),
        })
      }
      if (running.length > 0) {
        parts.runningNow.push({ workflow, count: running.length })
        const slow = await this.slowRunning(workflow, running, now)
        if (slow) parts.slowRunning.push({ workflow, slow })
      }

      const failedSteps = results[2 * n + 1] as string[]
      const latestFailed = results[2 * n + 2] as Record<string, string>
      if (failedSteps.length > 0) {
        const counts = this.redis.pipeline()
        for (const stepName of failedSteps) {
          counts.zcount(this.failedStepKey(workflow, stepName), sinceMs, '+inf')
        }
        const stepCounts = (await counts.exec()) ?? []
        failedSteps.forEach((stepName, i) => {
          const count = Number(stepCounts[i]?.[1] ?? 0)
          if (count > 0) {
            parts.failedSteps.push({
              workflow,
              stepName,
              count,
              latestAt: new Date(Number(latestFailed[stepName] ?? 0)),
            })
          }
        })
      }

      parts.storage.push(
        ...storageBuckets(
          workflow,
          results[2 * n + 3] as Record<string, string>
        )
      )
    }

    // Listed only when there is something to say since `since`, in flight or stored.
    const active = new Set([
      ...parts.counts.map((row) => row.workflow),
      ...parts.runningNow.map((row) => row.workflow),
      ...parts.storage.map((row) => row.workflow),
    ])
    return assembleWorkflowSummaries(parts).filter((summary) =>
      active.has(summary.workflow)
    )
  }

  private async slowRunning(
    workflow: string,
    running: Array<{ id: string; startedAt: Date }>,
    now: Date
  ): Promise<WorkflowSlowRunning | undefined> {
    const completed = await this.redis.zrevrange(
      this.statusKey(workflow, 'completed'),
      0,
      SLOW_RUN_COMPLETED_SAMPLE - 1
    )
    if (completed.length === 0) return undefined
    const reads = this.redis.pipeline()
    for (const runId of completed) {
      reads.hmget(this.runKey(runId), 'createdAt', 'updatedAt')
    }
    const durations = ((await reads.exec()) ?? []).flatMap(([, value]) => {
      const [createdAt, updatedAt] = (value as Array<string | null>) ?? []
      return createdAt && updatedAt
        ? [Number(updatedAt) - Number(createdAt)]
        : []
    })
    return slowRunningOf(durations, running, now)
  }

  /**
   * Rebuild the indexes and counters from every stored run (of one workflow,
   * or all): one `SCAN` over the runs and one over the steps. Explicit, and
   * as costly as that sounds.
   */
  async recount(workflowName?: string): Promise<{ workflows: number }> {
    const stepBytes = new Map<string, number>()
    const stepPrefix = `${this.keyPrefix}:step:`
    for (const key of await this.scan(`${stepPrefix}*`)) {
      const runId = key.slice(stepPrefix.length).split(':')[0]!
      const step = await this.redis.hgetall(key)
      let bytes = payloadBytes(step.data, step.result, step.error)
      if (step.stepId) {
        for (const entry of await this.redis.zrange(
          `${this.keyPrefix}:step-history:${step.stepId}`,
          0,
          -1
        )) {
          const parsed = JSON.parse(entry)
          bytes += payloadBytes(parsed.result, parsed.error)
        }
      }
      stepBytes.set(runId, (stepBytes.get(runId) ?? 0) + bytes)
    }

    const totals = new Map<string, { bytes: number; runs: number }>()
    const runPrefix = `${this.keyPrefix}:run:`
    for (const key of await this.scan(`${runPrefix}*`)) {
      const run = await this.redis.hgetall(key)
      if (!run.id || !run.workflow) continue
      if (workflowName && run.workflow !== workflowName) continue
      const bytes =
        payloadBytes(run.input, run.output, run.error) +
        (stepBytes.get(run.id) ?? 0)
      const total = totals.get(run.workflow) ?? { bytes: 0, runs: 0 }
      total.bytes += bytes
      total.runs++
      totals.set(run.workflow, total)

      const createdAt = Number(run.createdAt) || Date.now()
      const multi = this.redis
        .multi()
        .hset(key, 'storedBytes', bytes)
        .sadd(this.workflowsKey(), run.workflow)
        .zadd(this.statusKey(run.workflow, run.status!), createdAt, run.id)
      if (run.status === 'failed' && run.failedStep) {
        multi
          .sadd(this.failedStepsKey(run.workflow), run.failedStep)
          .zadd(
            this.failedStepKey(run.workflow, run.failedStep),
            createdAt,
            run.id
          )
      }
      await multi.exec()
    }

    const workflows = workflowName
      ? [workflowName]
      : await this.redis.smembers(this.workflowsKey())
    for (const workflow of workflows) {
      const total = totals.get(workflow) ?? { bytes: 0, runs: 0 }
      await this.redis
        .multi()
        .hset(this.storageKey(workflow), {
          bytes: total.bytes,
          runs: total.runs,
          baseline: STORAGE_BASELINE_DAY,
        })
        .hdel(this.storageKey(workflow), 'since')
        .exec()
    }
    return { workflows: totals.size }
  }

  private async scan(pattern: string): Promise<string[]> {
    const keys: string[] = []
    let cursor = '0'
    do {
      const [next, found] = await this.redis.scan(
        cursor,
        'MATCH',
        pattern,
        'COUNT',
        500
      )
      cursor = next
      keys.push(...found)
    } while (cursor !== '0')
    return keys
  }
}

/** A storage hash as the buckets {@link assembleWorkflowSummaries} reads. */
const storageBuckets = (
  workflow: string,
  hash: Record<string, string>
): WorkflowStorageBucket[] => {
  if (!hash || Object.keys(hash).length === 0) return []
  const buckets: WorkflowStorageBucket[] = [
    {
      workflow,
      day: hash.baseline ? STORAGE_BASELINE_DAY : (hash.since ?? storageDay()),
      bytes: Number(hash.bytes ?? 0),
      runs: Number(hash.runs ?? 0),
      bytesWritten: 0,
    },
  ]
  for (const [field, value] of Object.entries(hash)) {
    if (!field.startsWith(WRITTEN_FIELD)) continue
    buckets.push({
      workflow,
      day: field.slice(WRITTEN_FIELD.length),
      bytes: 0,
      runs: 0,
      bytesWritten: Number(value),
    })
  }
  return buckets
}
