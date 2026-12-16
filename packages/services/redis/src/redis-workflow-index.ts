import type { Redis } from 'ioredis'
import { BadRequestError } from '@pikku/core/errors'
import {
  SLOW_RUN_MEDIAN_SAMPLE,
  STORAGE_BASELINE_DAY,
  WORKFLOW_STATUSES,
  assembleWorkflowSummaries,
  decodeRunCursor,
  runPageOf,
  runPageSize,
  runPageSort,
  runRow,
  runStoppedAt,
  type WorkflowRunPage,
  type WorkflowRunPageOptions,
  type WorkflowStatus,
  payloadBytes,
  slowRunningOf,
  storageDay,
  type WorkflowSlowRunning,
  type WorkflowStorageBucket,
  type WorkflowSummary,
  type WorkflowSummaryParts,
} from '@pikku/core/workflow'

const WRITTEN_FIELD = 'w:'
type SortedBy = 'created' | 'updated' | 'duration'
const SORTED_BY: readonly SortedBy[] = ['created', 'updated', 'duration']
const SLOW_RUN_COMPLETED_SAMPLE = Math.min(100, SLOW_RUN_MEDIAN_SAMPLE)

/**
 * The indexes a Redis workflow store keeps beside its runs, so a summary is a
 * handful of sorted-set reads instead of a `SCAN` of every run:
 *
 * - `<prefix>:summary:workflows` — the workflows that have indexed runs
 * - `<prefix>:summary:<workflow>:status:<status>` — run ids scored by start,
 *   `…:updated` by last status change and `…:duration` by the time to it
 * - `<prefix>:summary:<workflow>:failed-steps` — step names failed runs stopped at
 * - `<prefix>:summary:<workflow>:failed-step:<step>` — those runs, scored by start
 * - `<prefix>:summary:<workflow>:failed-latest` — step name → latest failure, ms
 * - `<prefix>:storage:<workflow>` — `bytes`, `runs`, `since` (or `baseline`)
 *   and a `w:<day>` field of bytes written per day
 *
 * Each run hash also keeps `storedBytes`, so a delete knows what to take off,
 * `failedStep`, the last step that failed in it, and `currentStep`, the last
 * step it started. Runs written before the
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
  /** The same runs scored by last status change, or by duration to it. */
  private sortedKey(workflow: string, status: string, by: SortedBy) {
    return by === 'created'
      ? this.statusKey(workflow, status)
      : `${this.statusKey(workflow, status)}:${by}`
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
      .zadd(this.sortedKey(workflow, 'running', 'updated'), createdAt, runId)
      .zadd(this.sortedKey(workflow, 'running', 'duration'), 0, runId)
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

  /** A step started: the run's current step, for a listing. */
  async stepStarted(runId: string, stepName: string): Promise<void> {
    await this.redis.hset(this.runKey(runId), 'currentStep', stepName)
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
    const now = Date.now()
    const createdAt = Number(previous.createdAt) || now
    const multi = this.redis.multi()
    if (previous.status) {
      for (const by of SORTED_BY) {
        multi.zrem(this.sortedKey(workflow, previous.status, by), runId)
      }
    }
    multi
      .zadd(this.statusKey(workflow, status), createdAt, runId)
      .zadd(this.sortedKey(workflow, status, 'updated'), now, runId)
      .zadd(
        this.sortedKey(workflow, status, 'duration'),
        now - createdAt,
        runId
      )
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
    if (run.status) {
      for (const by of SORTED_BY) {
        multi.zrem(this.sortedKey(run.workflow, run.status, by), run.id)
      }
    }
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
    const failedByRun = new Map<string, string>()
    const stepPrefix = `${this.keyPrefix}:step:`
    for (const key of await this.scan(`${stepPrefix}*`)) {
      const step = await this.redis.hgetall(key)
      // Steps written since the run id was stored on them are exact; older
      // ones can only be told apart by the first segment of the key.
      const runId = step.runId ?? key.slice(stepPrefix.length).split(':')[0]!
      if (step.status === 'failed') {
        failedByRun.set(runId, key.slice(stepPrefix.length + runId.length + 1))
      }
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
      const updatedAt = Number(run.updatedAt) || createdAt
      const multi = this.redis
        .multi()
        .hset(key, 'storedBytes', bytes)
        .sadd(this.workflowsKey(), run.workflow)
        .zadd(this.statusKey(run.workflow, run.status!), createdAt, run.id)
        .zadd(
          this.sortedKey(run.workflow, run.status!, 'updated'),
          updatedAt,
          run.id
        )
        .zadd(
          this.sortedKey(run.workflow, run.status!, 'duration'),
          updatedAt - createdAt,
          run.id
        )
      const failedStep = run.failedStep || failedByRun.get(run.id)
      if (run.status === 'failed' && failedStep) {
        multi
          .sadd(this.failedStepsKey(run.workflow), failedStep)
          .zadd(this.failedStepKey(run.workflow, failedStep), createdAt, run.id)
          .hsetnx(this.failedLatestKey(run.workflow), failedStep, updatedAt)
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

  /**
   * One page of a workflow's runs from the sorted sets: per status, the
   * entries past the cursor's `(score, id)`, merged. A page reads at most
   * `limit + 1` entries (plus any that tie the cursor's score) from each
   * status set, never the ones before the cursor.
   */
  async listRunPage(options: WorkflowRunPageOptions): Promise<WorkflowRunPage> {
    const sort = runPageSort(options.sort)
    const cursor = decodeRunCursor(options.cursor, sort)
    const pageSize = runPageSize(options.limit)
    const by: SortedBy =
      sort.column === 'updatedAt'
        ? 'updated'
        : sort.column === 'duration'
          ? 'duration'
          : 'created'
    if (by !== 'created' && (options.since || options.until)) {
      throw new BadRequestError(
        'on Redis, since and until filter runs only when sorted by createdAt or status'
      )
    }
    const statuses = [
      ...(options.statuses?.length ? options.statuses : WORKFLOW_STATUSES),
    ]
    const desc = sort.direction === 'desc'
    const min = options.since ? String(options.since.getTime()) : '-inf'
    const max = options.until ? `(${options.until.getTime()}` : '+inf'
    const workflow = options.workflowName

    let entries: Array<{ status: string; score: number; id: string }>
    if (options.runId) {
      entries = await this.oneRun(
        options.runId,
        workflow,
        statuses,
        by,
        options
      )
    } else if (sort.column === 'status') {
      entries = []
      const ordered = [...statuses].sort()
      if (desc) ordered.reverse()
      const [cursorStatus, cursorScore, cursorId] = cursor?.key ?? []
      for (const status of ordered) {
        if (entries.length > pageSize) break
        if (
          cursor &&
          (desc ? status > cursorStatus! : status < cursorStatus!)
        ) {
          continue
        }
        const after =
          cursor && status === cursorStatus
            ? { score: Number(cursorScore), id: String(cursorId) }
            : undefined
        entries.push(
          ...(await this.range(
            workflow,
            status,
            by,
            desc,
            min,
            max,
            after,
            pageSize + 1 - entries.length
          ))
        )
      }
    } else {
      const after = cursor
        ? { score: Number(cursor.key[0]), id: String(cursor.key[1]) }
        : undefined
      entries = (
        await Promise.all(
          statuses.map((status) =>
            this.range(
              workflow,
              status,
              by,
              desc,
              min,
              max,
              after,
              pageSize + 1
            )
          )
        )
      ).flat()
      entries.sort((a, b) => {
        const order =
          a.score - b.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
        return desc ? -order : order
      })
    }

    const { items, nextCursor } = runPageOf(
      entries.slice(0, pageSize + 1),
      pageSize,
      (last) => ({
        column: sort.column,
        direction: sort.direction,
        key:
          sort.column === 'status'
            ? [last.status, last.score, last.id]
            : [last.score, last.id],
      })
    )

    let totalCount: number | undefined
    if (!cursor && !options.runId) {
      const counts = this.redis.pipeline()
      for (const status of statuses) {
        counts.zcount(this.statusKey(workflow, status), min, max)
      }
      totalCount = ((await counts.exec()) ?? []).reduce(
        (sum, [, count]) => sum + Number(count ?? 0),
        0
      )
    } else if (options.runId) {
      totalCount = entries.length
    }

    const reads = this.redis.pipeline()
    for (const entry of items) {
      reads.hmget(
        this.runKey(entry.id),
        'status',
        'createdAt',
        'updatedAt',
        'error',
        'failedStep',
        'currentStep'
      )
    }
    const now = new Date()
    const rows = ((await reads.exec()) ?? []).map(([, value], i) => {
      const [status, createdAt, updatedAt, error, failedStep, currentStep] =
        (value as Array<string | null>) ?? []
      const runStatus = (status ?? items[i]!.status) as WorkflowStatus
      const steps = [
        ...(failedStep
          ? [{ stepName: failedStep, status: 'failed', at: 1 }]
          : []),
        ...(currentStep
          ? [{ stepName: currentStep, status: 'running', at: 2 }]
          : []),
      ]
      return runRow(
        {
          id: items[i]!.id,
          status: runStatus,
          createdAt: new Date(Number(createdAt)),
          updatedAt: new Date(Number(updatedAt ?? createdAt)),
          error,
        },
        runStoppedAt(runStatus, steps),
        now
      )
    })
    return {
      rows,
      nextCursor,
      ...(totalCount === undefined ? {} : { totalCount }),
    }
  }

  /** The entries of one status set past `after`, in the listing's order. */
  private async range(
    workflow: string,
    status: string,
    by: SortedBy,
    desc: boolean,
    min: string,
    max: string,
    after: { score: number; id: string } | undefined,
    count: number
  ): Promise<Array<{ status: string; score: number; id: string }>> {
    if (count <= 0) return []
    const key = this.sortedKey(workflow, status, by)
    let low = min
    let high = max
    let ties = 0
    if (after) {
      // Members that share the cursor's score come back too and are skipped.
      ties = await this.redis.zcount(key, after.score, after.score)
      if (desc) high = String(after.score)
      else low = String(after.score)
    }
    const pairs = desc
      ? await this.redis.zrevrangebyscore(
          key,
          high,
          low,
          'WITHSCORES',
          'LIMIT',
          0,
          count + ties
        )
      : await this.redis.zrangebyscore(
          key,
          low,
          high,
          'WITHSCORES',
          'LIMIT',
          0,
          count + ties
        )
    const entries: Array<{ status: string; score: number; id: string }> = []
    for (let i = 0; i < pairs.length; i += 2) {
      const id = pairs[i]!
      const score = Number(pairs[i + 1])
      if (
        after &&
        score === after.score &&
        (desc ? id >= after.id : id <= after.id)
      ) {
        continue
      }
      entries.push({ status, score, id })
    }
    return entries.slice(0, count)
  }

  private async oneRun(
    runId: string,
    workflow: string,
    statuses: string[],
    by: SortedBy,
    options: WorkflowRunPageOptions
  ): Promise<Array<{ status: string; score: number; id: string }>> {
    const [runWorkflow, status, createdAt] = await this.redis.hmget(
      this.runKey(runId),
      'workflow',
      'status',
      'createdAt'
    )
    const started = Number(createdAt)
    if (
      runWorkflow !== workflow ||
      !status ||
      !statuses.includes(status as WorkflowStatus) ||
      (options.since && started < options.since.getTime()) ||
      (options.until && started >= options.until.getTime())
    ) {
      return []
    }
    const score = await this.redis.zscore(
      this.sortedKey(workflow, status, by),
      runId
    )
    return [{ status, score: Number(score ?? started), id: runId }]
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
    // SCAN may return a key more than once; recount adds up what it is given.
    return [...new Set(keys)]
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
