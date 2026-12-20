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
/** Ids read per round trip when selecting runs to clear. */
const DEFAULT_SELECT_BATCH = 1000

/**
 * Run a transaction and fail if any of its commands did. With ioredis an
 * `EXEC` resolves even when individual commands error, leaving them in the
 * result tuples, so a bare `await multi.exec()` would call a half-applied
 * index write a success.
 */
export const execChecked = async (
  multi: { exec(): Promise<Array<[Error | null, unknown]> | null> },
  what: string
): Promise<void> => {
  const results = await multi.exec()
  if (!results) throw new Error(`redis workflow index: ${what} was aborted`)
  const failed = results.filter(([err]) => err)
  if (failed.length > 0) {
    throw new Error(
      `redis workflow index: ${failed.length} of ${results.length} commands failed in ${what} (${failed[0]![0]!.message}); recountStorage rebuilds the index from the runs`
    )
  }
}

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
    private keyPrefix: string,
    /** Ids read per round trip when selecting runs to clear. */
    private selectBatch = DEFAULT_SELECT_BATCH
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
    await execChecked(
      this.redis
        .multi()
        .sadd(this.workflowsKey(), workflow)
        .zadd(this.statusKey(workflow, 'running'), createdAt, runId)
        .zadd(this.sortedKey(workflow, 'running', 'updated'), createdAt, runId)
        .zadd(this.sortedKey(workflow, 'running', 'duration'), 0, runId)
        .hincrby(this.runKey(runId), 'storedBytes', inputBytes)
        // The run is in the `runs` count; a delete takes it off only if so.
        .hset(this.runKey(runId), 'counted', '1')
        .hsetnx(storage, 'since', storageDay())
        .hincrby(storage, 'bytes', inputBytes)
        .hincrby(storage, 'runs', 1)
        .hincrby(storage, `${WRITTEN_FIELD}${storageDay()}`, inputBytes),
      'indexing a new run'
    )
  }

  /** Bytes written to an existing run or one of its steps. */
  async addToRun(runId: string, bytes: number): Promise<void> {
    if (bytes === 0) return
    const workflow = await this.redis.hget(this.runKey(runId), 'workflow')
    if (!workflow) return
    const storage = this.storageKey(workflow)
    await execChecked(
      this.redis
        .multi()
        .hincrby(this.runKey(runId), 'storedBytes', bytes)
        .hsetnx(storage, 'since', storageDay())
        .hincrby(storage, 'bytes', bytes)
        .hincrby(storage, `${WRITTEN_FIELD}${storageDay()}`, bytes),
      'counting stored bytes'
    )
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
   * A run's status was written at `now` (the `updatedAt` written to its
   * hash). Called with the run's fields as they were before the write. The
   * run moves between status indexes only when the status changed; its
   * updated and duration scores are refreshed either way.
   */
  async statusChanged(
    runId: string,
    previous: {
      workflow?: string | null
      status?: string | null
      createdAt?: string | null
      failedStep?: string | null
    },
    status: string,
    now: number = Date.now()
  ): Promise<void> {
    const { workflow, failedStep } = previous
    if (!workflow) return
    const createdAt = Number(previous.createdAt) || now
    const multi = this.redis.multi()
    if (previous.status === status) {
      // Only refresh a run that is in the index; never enrol one by a write.
      multi
        .zadd(this.sortedKey(workflow, status, 'updated'), 'XX', now, runId)
        .zadd(
          this.sortedKey(workflow, status, 'duration'),
          'XX',
          now - createdAt,
          runId
        )
      await execChecked(multi, 'refreshing a run')
      return
    }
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
          .hset(this.failedLatestKey(workflow), failedStep, now)
      } else if (previous.status === 'failed') {
        multi.zrem(this.failedStepKey(workflow, failedStep), runId)
      }
    }
    await execChecked(multi, 'moving a run between statuses')
  }

  /** A run's `updatedAt` was written without a status change (its state). */
  async touched(runId: string, now: number): Promise<void> {
    const [workflow, status, createdAt] = await this.redis.hmget(
      this.runKey(runId),
      'workflow',
      'status',
      'createdAt'
    )
    if (!workflow || !status) return
    await this.statusChanged(
      runId,
      { workflow, status, createdAt },
      status,
      now
    )
  }

  /**
   * Take a deleted run out of the indexes and off the counters. `run` is what
   * the delete itself read from the run hash as it removed it.
   */
  async deleted(run: {
    id: string
    workflow?: string | null
    status?: string | null
    failedStep?: string | null
    storedBytes?: string | null
    counted?: string | null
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
    const storage = this.storageKey(run.workflow)
    // Bytes are taken off whenever they were tracked; the run itself only if
    // it was counted (a run from before the indexes can gain tracked bytes
    // from a later write without ever having been in `runs`).
    if (run.storedBytes) {
      multi.hincrby(storage, 'bytes', -Number(run.storedBytes))
    }
    if (run.counted === '1') multi.hincrby(storage, 'runs', -1)
    await execChecked(multi, 'taking a deleted run off the index')
  }

  /**
   * Indexed runs of one workflow in `statuses`, started before `before`. Read
   * in bounded pages and appended one by one (spreading a large page into
   * `push` overflows the argument limit).
   */
  async runsBefore(
    workflow: string,
    statuses: string[],
    before: Date
  ): Promise<string[]> {
    const ids: string[] = []
    for (const status of new Set(statuses)) {
      for (let offset = 0; ; offset += this.selectBatch) {
        const page = await this.redis.zrangebyscore(
          this.statusKey(workflow, status),
          '-inf',
          `(${before.getTime()}`,
          'LIMIT',
          offset,
          this.selectBatch
        )
        for (const id of page) ids.push(id)
        if (page.length < this.selectBatch) break
      }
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
   * Rebuild the indexes and counters of one workflow (or all) from its stored
   * runs: one `SCAN` over the runs and one over the steps. The workflow's
   * status, sort and failed-step indexes are dropped and written again, so
   * entries for runs that are gone, or listed under a status they have left,
   * disappear too; other workflows' indexes are left alone. This is the
   * repair for an interrupted delete or a failed index write, and it is
   * explicit and as costly as that sounds. Run it while the workflow is quiet:
   * a write in flight can land in an index just before it is dropped.
   *
   * A failure to write part of an index is thrown once every run has been
   * tried; running it again repairs what the failure left.
   */
  async recount(workflowName?: string): Promise<{ workflows: number }> {
    const stepBytes = new Map<string, number>()
    const failedByRun = new Map<string, string>()
    const stepPrefix = `${this.keyPrefix}:step:`
    const runPrefix = `${this.keyPrefix}:run:`
    const runKeys = await this.scan(`${runPrefix}*`)
    const runIds = new Set(runKeys.map((key) => key.slice(runPrefix.length)))
    for (const key of await this.scan(`${stepPrefix}*`)) {
      const step = await this.redis.hgetall(key)
      // Steps written since the run id was stored on them are exact; older
      // ones go to the longest prefix of their key that is an existing run
      // (the first segment if none is), as a delete and a live write do.
      let runId = step.runId
      if (!runId) {
        const segments = key.slice(stepPrefix.length).split(':')
        runId = segments[0]!
        for (let i = segments.length - 1; i >= 1; i--) {
          const candidate = segments.slice(0, i).join(':')
          if (runIds.has(candidate)) {
            runId = candidate
            break
          }
        }
      }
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

    const failures: Error[] = []
    const attempt = async (write: () => Promise<void>) => {
      try {
        await write()
      } catch (error) {
        failures.push(error as Error)
      }
    }
    const totals = new Map<string, { bytes: number; runs: number }>()
    const reset = new Set<string>()
    const latestFailed = new Map<string, Map<string, number>>()
    for (const key of runKeys) {
      const run = await this.redis.hgetall(key)
      if (!run.id || !run.workflow || !run.status) continue
      if (workflowName && run.workflow !== workflowName) continue
      if (!reset.has(run.workflow)) {
        reset.add(run.workflow)
        await attempt(() => this.dropIndexes(run.workflow!))
      }
      const bytes =
        payloadBytes(run.input, run.output, run.error) +
        (stepBytes.get(run.id) ?? 0)
      const total = totals.get(run.workflow) ?? { bytes: 0, runs: 0 }
      total.bytes += bytes
      total.runs++
      totals.set(run.workflow, total)

      const createdAt = Number(run.createdAt) || Date.now()
      const updatedAt = Number(run.updatedAt) || createdAt
      const failedStep =
        run.status === 'failed'
          ? run.failedStep || failedByRun.get(run.id)
          : undefined
      const multi = this.redis
        .multi()
        .hset(key, 'storedBytes', bytes)
        .hset(key, 'counted', '1')
        .sadd(this.workflowsKey(), run.workflow)
        .zadd(this.statusKey(run.workflow, run.status), createdAt, run.id)
        .zadd(
          this.sortedKey(run.workflow, run.status, 'updated'),
          updatedAt,
          run.id
        )
        .zadd(
          this.sortedKey(run.workflow, run.status, 'duration'),
          updatedAt - createdAt,
          run.id
        )
      if (failedStep) {
        // Kept on the run, so a later delete or transition finds the membership.
        multi
          .hset(key, 'failedStep', failedStep)
          .sadd(this.failedStepsKey(run.workflow), failedStep)
          .zadd(this.failedStepKey(run.workflow, failedStep), createdAt, run.id)
        const latest = latestFailed.get(run.workflow) ?? new Map()
        latest.set(failedStep, Math.max(latest.get(failedStep) ?? 0, updatedAt))
        latestFailed.set(run.workflow, latest)
      }
      await attempt(() => execChecked(multi, `recounting run ${run.id}`))
    }

    const workflows = workflowName
      ? [workflowName]
      : [
          ...new Set([
            ...(await this.redis.smembers(this.workflowsKey())),
            ...reset,
          ]),
        ]
    for (const workflow of workflows) {
      if (!reset.has(workflow)) {
        // No run of it is left: nothing may stay indexed.
        await attempt(() => this.dropIndexes(workflow))
      }
      const total = totals.get(workflow) ?? { bytes: 0, runs: 0 }
      const multi = this.redis
        .multi()
        .hset(this.storageKey(workflow), {
          bytes: total.bytes,
          runs: total.runs,
          baseline: STORAGE_BASELINE_DAY,
        })
        .hdel(this.storageKey(workflow), 'since')
      for (const [step, at] of latestFailed.get(workflow) ?? []) {
        multi.hset(this.failedLatestKey(workflow), step, at)
      }
      if (!totals.has(workflow)) multi.srem(this.workflowsKey(), workflow)
      await attempt(() => execChecked(multi, `recounting ${workflow}`))
    }
    if (failures.length > 0) {
      throw new Error(
        `redis workflow index: recount left ${failures.length} writes undone (${failures[0]!.message}); run it again`
      )
    }
    return { workflows: totals.size }
  }

  /** Drop every status, sort and failed-step index of a workflow. */
  private async dropIndexes(workflow: string): Promise<void> {
    const failedSteps = await this.redis.smembers(this.failedStepsKey(workflow))
    const keys = [
      this.failedStepsKey(workflow),
      this.failedLatestKey(workflow),
      ...failedSteps.map((step) => this.failedStepKey(workflow, step)),
    ]
    for (const status of WORKFLOW_STATUSES) {
      for (const by of SORTED_BY)
        keys.push(this.sortedKey(workflow, status, by))
    }
    await execChecked(this.redis.multi().del(...keys), 'dropping the old index')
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
    // Absent means every status; an explicit empty list matches nothing.
    if (options.statuses && options.statuses.length === 0) {
      return { rows: [], nextCursor: null, totalCount: 0 }
    }
    const statuses = [...new Set(options.statuses ?? WORKFLOW_STATUSES)]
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

    // Counts index entries: one whose run is gone, or reused by another
    // workflow, is counted here though its row is dropped from the page.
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
        'currentStep',
        'workflow'
      )
    }
    const now = new Date()
    const rows = ((await reads.exec()) ?? []).flatMap(([, value], i) => {
      const [
        status,
        createdAt,
        updatedAt,
        error,
        failedStep,
        currentStep,
        runWorkflow,
      ] = (value as Array<string | null>) ?? []
      // An index entry can outlive its run, and the id be reused by another
      // workflow: the row is only the requested workflow's if its hash says so.
      if (runWorkflow !== workflow) return []
      const runStatus = (status ?? items[i]!.status) as WorkflowStatus
      const steps = [
        ...(failedStep
          ? [{ stepName: failedStep, status: 'failed', at: 1 }]
          : []),
        ...(currentStep
          ? [{ stepName: currentStep, status: 'running', at: 2 }]
          : []),
      ]
      return [
        runRow(
          {
            id: items[i]!.id,
            status: runStatus,
            createdAt: new Date(Number(createdAt)),
            updatedAt: new Date(Number(updatedAt ?? createdAt)),
            error,
          },
          runStoppedAt(runStatus, steps),
          now
        ),
      ]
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
      // Fast path: the cursor member is still in the set at the cursor's
      // score, so resume at its rank rather than reading every tied member.
      const read = this.redis.multi().zscore(key, after.id)
      if (desc) read.zrevrank(key, after.id)
      else read.zrank(key, after.id)
      const [[, score], [, rank]] = ((await read.exec()) ?? [
        [null, null],
        [null, null],
      ]) as [[Error | null, string | null], [Error | null, number | null]]
      if (rank !== null && score !== null && Number(score) === after.score) {
        const floor = min === '-inf' ? -Infinity : Number(min)
        const ceiling = max === '+inf' ? Infinity : Number(max.slice(1))
        const window = desc
          ? await this.redis.zrevrange(
              key,
              rank + 1,
              rank + count,
              'WITHSCORES'
            )
          : await this.redis.zrange(key, rank + 1, rank + count, 'WITHSCORES')
        const found: Array<{ status: string; score: number; id: string }> = []
        for (let i = 0; i < window.length; i += 2) {
          const at = Number(window[i + 1])
          if (at < floor || at >= ceiling) {
            // Past the filter in this order: nothing after it qualifies.
            if (desc ? at < floor : at >= ceiling) break
            continue
          }
          found.push({ status, score: at, id: window[i]! })
        }
        return found
      }
      // The cursor member is gone or moved: resume by score, as below.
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
