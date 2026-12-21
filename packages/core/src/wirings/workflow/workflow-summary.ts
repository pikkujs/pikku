import type {
  WorkflowFailedStep,
  WorkflowSlowRunning,
  WorkflowStatus,
  WorkflowStatusCounts,
  WorkflowStorageSummary,
  WorkflowSummary,
} from './workflow.types.js'

/** Every {@link WorkflowStatus}, in the order a summary lists them. */
export const WORKFLOW_STATUSES: readonly WorkflowStatus[] = [
  'running',
  'suspended',
  'completed',
  'failed',
  'cancelled',
  'compensating',
  'compensated',
  'compensation_failed',
]

/**
 * The day key of the storage counter `recountStorage` writes. It sorts before
 * every real day, so it is never inside the growth window.
 */
export const STORAGE_BASELINE_DAY = '0000-00-00'

/**
 * How many of a workflow's latest runs the slow-run median is taken from. The
 * completed runs among them are the sample; bounding the window, rather than
 * the sample, keeps the query an index range however few runs complete.
 */
export const SLOW_RUN_MEDIAN_SAMPLE = 500

const SLOW_RUN_FACTOR = 3
const SLOW_RUN_IDS = 5
const FAILED_STEPS_TOP = 3
const GROWTH_DAYS = 7
const DAY_MS = 24 * 60 * 60 * 1000

/** A count of zero for every status. */
export const emptyWorkflowStatusCounts = (): WorkflowStatusCounts =>
  Object.fromEntries(
    WORKFLOW_STATUSES.map((status) => [status, 0])
  ) as WorkflowStatusCounts

/**
 * How long a `cancelled` run is kept out of `clearRuns` after its last update.
 * Cancelling stores `cancelled` before compensation starts; until the unwind
 * moves the run to `compensating`, the run only looks settled. Cleanup leaves
 * it alone for this long, which protects an unwind that starts within this
 * window. It is a time bound, not a guarantee: an unwind delayed longer than
 * this (for example by a slow run mirror) is not protected, and its run can
 * be deleted first. Closing that needs a stored unwind-pending state.
 */
export const CANCELLED_CLEANUP_GRACE_MS = 5 * 60 * 1000

/**
 * Whether `clearRuns` may delete a run in this status, last updated at
 * `updatedAt`: a `cancelled` run only once {@link CANCELLED_CLEANUP_GRACE_MS}
 * has passed.
 */
export const isClearableNow = (
  status: string,
  updatedAt: Date,
  now: Date = new Date()
): boolean =>
  status !== 'cancelled' ||
  now.getTime() - updatedAt.getTime() >= CANCELLED_CLEANUP_GRACE_MS

/**
 * The statuses `clearRuns` may delete: finished runs only. `running`,
 * `suspended` and `compensating` runs still have work ahead of them.
 */
export const clearableWorkflowStatuses = (
  keepFailed?: boolean
): WorkflowStatus[] =>
  keepFailed
    ? ['completed', 'cancelled', 'compensated']
    : ['completed', 'failed', 'cancelled', 'compensated', 'compensation_failed']

/**
 * The UTF-8 length of serialized payloads, without encoding them. `null` and
 * `undefined` count as nothing.
 */
export const payloadBytes = (
  ...values: Array<string | null | undefined>
): number => {
  let bytes = 0
  for (const value of values) {
    if (!value) continue
    for (let i = 0; i < value.length; i++) {
      const code = value.charCodeAt(i)
      if (code < 0x80) bytes += 1
      else if (code < 0x800) bytes += 2
      else if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length) {
        // A surrogate pair is one 4-byte code point.
        bytes += 4
        i++
      } else bytes += 3
    }
  }
  return bytes
}

/** The UTC day a storage counter bucket is keyed by: `YYYY-MM-DD`. */
export const storageDay = (at: Date = new Date()): string =>
  at.toISOString().slice(0, 10)

/** One per-day storage counter row of one workflow. */
export interface WorkflowStorageBucket {
  workflow: string
  /** `YYYY-MM-DD`, or {@link STORAGE_BASELINE_DAY}. */
  day: string
  /** Net bytes: written minus deleted on this day. */
  bytes: number
  /** Net runs: created minus deleted on this day. */
  runs: number
  /** Bytes written on this day, deletes aside: what growth is read from. */
  bytesWritten: number
}

/**
 * Fold one workflow's counter buckets into its storage figure. Net totals can
 * dip below zero when runs written before counting started are deleted, so
 * they are floored at zero.
 */
export const summarizeStorage = (
  buckets: WorkflowStorageBucket[],
  now: Date = new Date()
): WorkflowStorageSummary | undefined => {
  if (buckets.length === 0) return undefined
  let bytes = 0
  let runs = 0
  let baseline = false
  let firstDay: string | undefined
  let recent = 0
  const windowStart = storageDay(
    new Date(now.getTime() - (GROWTH_DAYS - 1) * DAY_MS)
  )
  for (const bucket of buckets) {
    bytes += Number(bucket.bytes) || 0
    runs += Number(bucket.runs) || 0
    if (bucket.day === STORAGE_BASELINE_DAY) {
      baseline = true
      continue
    }
    if (!firstDay || bucket.day < firstDay) firstDay = bucket.day
    if (bucket.day >= windowStart) recent += Number(bucket.bytesWritten) || 0
  }
  const summary: WorkflowStorageSummary = {
    bytes: Math.max(0, bytes),
    runs: Math.max(0, runs),
  }
  if (firstDay || baseline) {
    // Counting that began inside the window has fewer days to divide by.
    const counted =
      !baseline && firstDay && firstDay > windowStart
        ? Math.round(
            (Date.parse(storageDay(now)) - Date.parse(firstDay)) / DAY_MS
          ) + 1
        : GROWTH_DAYS
    summary.growthBytesPerDay = Math.round(recent / Math.max(1, counted))
  }
  if (!baseline && firstDay) summary.countedSince = firstDay
  return summary
}

const median = (values: number[]): number | undefined => {
  if (values.length === 0) return undefined
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2
}

/**
 * Which running runs are slow: started more than three times the median
 * completed duration ago. `undefined` while there is no completed run to take
 * a median from.
 */
export const slowRunningOf = (
  completedDurationsMs: number[],
  running: Array<{ id: string; startedAt: Date }>,
  now: Date = new Date()
): WorkflowSlowRunning | undefined => {
  const medianDurationMs = median(
    completedDurationsMs.filter((ms) => Number.isFinite(ms) && ms >= 0)
  )
  if (medianDurationMs === undefined) return undefined
  const thresholdMs = medianDurationMs * SLOW_RUN_FACTOR
  const slow = running
    .filter((run) => now.getTime() - run.startedAt.getTime() > thresholdMs)
    .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime())
  return {
    count: slow.length,
    medianDurationMs: Math.round(medianDurationMs),
    thresholdMs: Math.round(thresholdMs),
    runIds: slow.slice(0, SLOW_RUN_IDS).map((run) => run.id),
  }
}

/** The steps most failed runs stopped at: most first, then most recent. */
export const topFailedSteps = (
  rows: Array<{ stepName: string; count: number; latestAt: Date | string }>
): WorkflowFailedStep[] =>
  rows
    .map((row) => ({
      stepName: row.stepName,
      count: Number(row.count),
      latestAt: new Date(row.latestAt).toISOString(),
    }))
    .sort(
      (a, b) =>
        b.count - a.count ||
        b.latestAt.localeCompare(a.latestAt) ||
        a.stepName.localeCompare(b.stepName)
    )
    .slice(0, FAILED_STEPS_TOP)

/** What a store gathers for {@link assembleWorkflowSummaries}. */
export interface WorkflowSummaryParts {
  /** Runs started since `since`, by workflow and status. */
  counts: Array<{ workflow: string; status: string; count: number }>
  /** Runs `running` now, by workflow. */
  runningNow: Array<{ workflow: string; count: number }>
  /** When each workflow's latest run started. */
  lastStartedAt: Array<{ workflow: string; at: Date | null }>
  /** Failed runs since `since`, by workflow and the step that failed. */
  failedSteps: Array<{
    workflow: string
    stepName: string
    count: number
    latestAt: Date | string
  }>
  /** Slow running runs, for the workflows a median could be taken for. */
  slowRunning: Array<{ workflow: string; slow: WorkflowSlowRunning }>
  /** Every storage counter bucket. */
  storage: WorkflowStorageBucket[]
  now?: Date
}

/**
 * One summary per workflow that has runs since `since`, runs in flight or a
 * storage counter, sorted by name.
 */
export const assembleWorkflowSummaries = (
  parts: WorkflowSummaryParts
): WorkflowSummary[] => {
  const byName = new Map<string, WorkflowSummary>()
  const entry = (workflow: string): WorkflowSummary => {
    let summary = byName.get(workflow)
    if (!summary) {
      summary = {
        workflow,
        counts: emptyWorkflowStatusCounts(),
        total: 0,
        runningNow: 0,
        lastStartedAt: null,
        failedSteps: [],
      }
      byName.set(workflow, summary)
    }
    return summary
  }

  for (const row of parts.counts) {
    const summary = entry(row.workflow)
    const count = Number(row.count) || 0
    if (row.status in summary.counts) {
      summary.counts[row.status as WorkflowStatus] += count
    }
    summary.total += count
  }
  for (const row of parts.runningNow) {
    entry(row.workflow).runningNow = Number(row.count) || 0
  }

  const failed = new Map<string, WorkflowSummaryParts['failedSteps']>()
  for (const row of parts.failedSteps) {
    const rows = failed.get(row.workflow) ?? []
    rows.push(row)
    failed.set(row.workflow, rows)
  }
  for (const [workflow, rows] of failed) {
    entry(workflow).failedSteps = topFailedSteps(rows)
  }

  for (const { workflow, slow } of parts.slowRunning) {
    entry(workflow).slowRunning = slow
  }

  const buckets = new Map<string, WorkflowStorageBucket[]>()
  for (const bucket of parts.storage) {
    const rows = buckets.get(bucket.workflow) ?? []
    rows.push(bucket)
    buckets.set(bucket.workflow, rows)
  }
  for (const [workflow, rows] of buckets) {
    const storage = summarizeStorage(rows, parts.now)
    if (storage) entry(workflow).storage = storage
  }

  // Only for workflows already listed: a latest start alone lists nothing.
  for (const { workflow, at } of parts.lastStartedAt) {
    const summary = byName.get(workflow)
    if (summary && at) summary.lastStartedAt = new Date(at).toISOString()
  }

  return [...byName.values()].sort((a, b) =>
    a.workflow.localeCompare(b.workflow)
  )
}
