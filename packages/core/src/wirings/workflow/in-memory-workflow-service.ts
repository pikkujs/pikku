import { PikkuWorkflowService } from './pikku-workflow-service.js'
import { isRunningStepHeld } from './workflow-constants.js'
import {
  serializeStepError,
  WorkflowStepSupersededError,
} from './workflow-errors.js'
import { getSingletonServices } from '../../pikku-state.js'
import {
  SLOW_RUN_MEDIAN_SAMPLE,
  STORAGE_BASELINE_DAY,
  assembleWorkflowSummaries,
  clearableWorkflowStatuses,
  isClearableNow,
  payloadBytes,
  slowRunningOf,
  storageDay,
  type WorkflowStorageBucket,
} from './workflow-summary.js'
import {
  decodeRunCursor,
  runPageOf,
  runPageSize,
  runPageSort,
  runRow,
  runStoppedAt,
} from './workflow-run-page.js'
import type { PikkuRPC } from '../rpc/rpc-types.js'
import type { SerializedError } from '../../errors/serialized-error.js'
import type {
  WorkflowPlannedStep,
  WorkflowQueueOptions,
  WorkflowRunMirror,
  WorkflowRun,
  WorkflowRunService,
  WorkflowRunWire,
  StepState,
  StepStatus,
  WorkflowStatus,
  WorkflowVersionStatus,
  WorkflowStepOptions,
  WorkflowSummary,
  WorkflowRunPage,
  WorkflowRunPageOptions,
} from './workflow.types.js'

interface InternalStepData {
  runId: string
  rpcName: string | null
  data: any
  stepName: string
}

/** JSON for byte accounting only: a value JSON cannot hold (a BigInt, a cycle) counts as nothing rather than failing the write. */
const safeJson = (value: unknown): string | undefined => {
  try {
    return JSON.stringify(value)
  } catch {
    return undefined
  }
}

// knowledge: decisions/internals/the-in-memory-workflow-service-is-inline-only-and-single-process.md
/**
 * A workflow service that keeps runs, steps and state in memory and runs every
 * step inline. For tests and local development: nothing survives a restart, and
 * it does not wire workflow queues or coordinate with another process.
 */

export class InMemoryWorkflowService
  extends PikkuWorkflowService
  implements WorkflowRunService
{
  constructor(
    options: WorkflowQueueOptions & { mirror?: WorkflowRunMirror } = {}
  ) {
    super({ ...options, wireQueues: false })
  }

  private sleepTimers = new Set<ReturnType<typeof setTimeout>>()
  private runRpc = new Map<string, PikkuRPC>()

  override async startWorkflow<I>(
    ...[name, input, wire, rpcService, options]: Parameters<
      PikkuWorkflowService['startWorkflow']
    >
  ): Promise<{ runId: string }> {
    return super.startWorkflow<I>(name, input as I, wire, rpcService, {
      ...options,
      onRunCreated: (runId) => {
        this.runRpc.set(runId, rpcService)
        options?.onRunCreated?.(runId)
      },
    })
  }

  /**
   * With no queue there is nobody to hand the run to, so a sleep's or an
   * approval's wake-up continues the run here, with the RPC it started with.
   */
  override async resumeWorkflow(
    runId: string,
    workflowName?: string
  ): Promise<void> {
    const rpcService = this.runRpc.get(runId)
    if (getSingletonServices()?.queueService || !rpcService) {
      return super.resumeWorkflow(runId, workflowName)
    }
    await this.orchestrateWorkflow(runId, rpcService)
  }
  private runs = new Map<string, WorkflowRun>()
  private steps = new Map<string, StepState>() // keyed by `${runId}:${stepName}`
  private stepData = new Map<string, InternalStepData>() // keyed by stepId
  private stepHistory = new Map<
    string,
    Array<StepState & { stepName: string }>
  >() // keyed by runId
  private runState = new Map<string, Record<string, unknown>>() // keyed by runId
  private branchKeys = new Map<string, string>() // keyed by stepId
  private workflowVersions = new Map<
    string,
    { graph: any; source: string; status: WorkflowVersionStatus }
  >() // keyed by `${name}:${graphHash}`
  private storageBuckets = new Map<string, WorkflowStorageBucket>() // keyed by `${workflow}:${day}`
  private runBytes = new Map<string, number>() // keyed by runId

  private countStorage(
    workflow: string,
    delta: { bytes: number; runs?: number; written?: number },
    day: string = storageDay()
  ): void {
    const key = `${workflow}:${day}`
    const bucket = this.storageBuckets.get(key) ?? {
      workflow,
      day,
      bytes: 0,
      runs: 0,
      bytesWritten: 0,
    }
    bucket.bytes += delta.bytes
    bucket.runs += delta.runs ?? 0
    bucket.bytesWritten += delta.written ?? 0
    this.storageBuckets.set(key, bucket)
  }

  /** The steps of exactly this run: `order` never owns `order:123`'s steps. */
  private *stepsOf(
    runId: string
  ): Generator<[stepName: string, step: StepState]> {
    const prefix = `${runId}:`
    for (const [key, step] of this.steps) {
      if (!key.startsWith(prefix)) continue
      if (this.stepData.get(step.stepId)?.runId !== runId) continue
      yield [key.slice(prefix.length), step]
    }
  }

  private countRunBytes(runId: string | undefined, bytes: number): void {
    if (runId === undefined || bytes === 0) return
    const run = this.runs.get(runId)
    if (!run) return
    this.runBytes.set(runId, (this.runBytes.get(runId) ?? 0) + bytes)
    this.countStorage(run.workflow, { bytes, written: bytes })
  }

  private runIdOfStep(stepId: string): string | undefined {
    return this.stepData.get(stepId)?.runId
  }

  private forgetRunBytes(run: WorkflowRun): void {
    const bytes = this.runBytes.get(run.id) ?? 0
    this.runBytes.delete(run.id)
    this.countStorage(run.workflow, { bytes: -bytes, runs: -1 })
  }

  protected async createRunImpl(
    workflowName: string,
    input: any,
    inline: boolean,
    graphHash: string,
    wire: WorkflowRunWire,
    options?: {
      deterministic?: boolean
      plannedSteps?: WorkflowPlannedStep[]
      runId?: string
      onExistingRun?: (run: WorkflowRun) => void
    }
  ): Promise<string> {
    const runId = options?.runId ?? globalThis.crypto.randomUUID()
    const existing = this.runs.get(runId)
    if (existing) {
      options?.onExistingRun?.(existing)
      return runId
    }
    const now = new Date()

    const run: WorkflowRun = {
      id: runId,
      workflow: workflowName,
      status: 'running',
      input,
      inline,
      graphHash,
      deterministic: options?.deterministic,
      plannedSteps: options?.plannedSteps,
      wire,
      createdAt: now,
      updatedAt: now,
    }

    this.runs.set(runId, run)
    const inputBytes = payloadBytes(safeJson(input ?? null))
    this.runBytes.set(runId, inputBytes)
    this.countStorage(workflowName, {
      bytes: inputBytes,
      runs: 1,
      written: inputBytes,
    })
    this.stepHistory.set(runId, [])
    this.runState.set(runId, {})

    if (inline) {
      this.registerInlineRun(runId)
    }

    return runId
  }

  protected override async scheduleSleep(
    runId: string,
    stepId: string,
    duration: number
  ): Promise<boolean> {
    const resume = async () => {
      this.sleepTimers.delete(timer)
      try {
        await this.executeWorkflowSleepCompleted(runId, stepId)
      } catch (error: any) {
        this.logger?.error(
          `Failed to resume workflow sleep for runId ${runId}: ${error?.message ?? error}`
        )
      }
    }
    // Fire-and-forget timer callback: resume catches and logs every error.
    const timer = setTimeout(() => void resume(), duration)
    this.sleepTimers.add(timer)
    return true
  }

  async getRun(id: string): Promise<WorkflowRun | null> {
    return this.runs.get(id) || null
  }

  async getRunHistory(
    runId: string
  ): Promise<Array<StepState & { stepName: string }>> {
    return this.stepHistory.get(runId) || []
  }

  protected async updateRunStatusImpl(
    id: string,
    status: WorkflowStatus,
    output?: any,
    error?: SerializedError
  ): Promise<void> {
    const run = this.runs.get(id)
    if (run) {
      run.status = status
      run.updatedAt = new Date()
      if (output !== undefined) run.output = output
      if (error !== undefined) run.error = error
      this.countRunBytes(
        id,
        payloadBytes(
          output !== undefined ? safeJson(output) : undefined,
          error !== undefined ? safeJson(error) : undefined
        )
      )
    }
  }

  protected async insertStepStateImpl(
    runId: string,
    stepName: string,
    rpcName: string | null,
    data: any,
    stepOptions?: WorkflowStepOptions,
    fromStepName?: string
  ): Promise<StepState> {
    const stepId = globalThis.crypto.randomUUID()
    const now = new Date()

    const step: StepState & { stepName: string } = {
      stepId,
      status: 'pending',
      rpcName,
      attemptCount: 1,
      retries: stepOptions?.retries,
      retryDelay: stepOptions?.retryDelay,
      fromStepName,
      createdAt: now,
      updatedAt: now,
      stepName,
    }

    const key = `${runId}:${stepName}`
    this.steps.set(key, step)
    this.stepData.set(stepId, { runId, rpcName, data, stepName })
    this.countRunBytes(
      runId,
      payloadBytes(data != null ? safeJson(data) : undefined)
    )

    // knowledge: decisions/internals/in-memory-workflow-history-aliases-the-live-step-object.md
    const history = this.stepHistory.get(runId) || []
    history.push(step)
    this.stepHistory.set(runId, history)

    return step
  }

  async getStepState(runId: string, stepName: string): Promise<StepState> {
    const key = `${runId}:${stepName}`
    const step = this.steps.get(key)
    if (!step) {
      throw new Error(
        `Step not found: runId=${runId}, stepName=${stepName}. Use insertStepState to create it.`
      )
    }
    return step
  }

  protected async setStepRunningImpl(stepId: string): Promise<void> {
    for (const step of this.steps.values()) {
      if (step.stepId === stepId) {
        step.status = 'running'
        step.runningAt = new Date()
        step.updatedAt = new Date()
        break
      }
    }
  }

  public override async refreshStepLease(
    stepId: string,
    leaseMs: number | null,
    attempt?: number
  ): Promise<boolean> {
    for (const step of this.steps.values()) {
      if (step.stepId === stepId) {
        if (attempt !== undefined && step.attemptCount !== attempt) {
          return false
        }
        step.leaseExpiresAt =
          leaseMs === null ? undefined : new Date(Date.now() + leaseMs)
        return true
      }
    }
    return false
  }

  protected async setStepScheduledImpl(stepId: string): Promise<void> {
    for (const step of this.steps.values()) {
      if (step.stepId === stepId) {
        if (step.status !== 'pending') return
        step.status = 'scheduled'
        step.scheduledAt = new Date()
        step.updatedAt = new Date()
        break
      }
    }
  }

  /**
   * The live step `stepId` names, when `attempt` still owns it. A retry is a
   * new step with its own id, so a superseded attempt's id no longer names a
   * live step at all.
   */
  private ownedStep(stepId: string, attempt?: number): StepState | undefined {
    let live: StepState | undefined
    for (const step of this.steps.values()) {
      if (step.stepId === stepId) {
        live = step
        break
      }
    }
    if (attempt !== undefined && live?.attemptCount !== attempt) {
      throw new WorkflowStepSupersededError(stepId, attempt)
    }
    return live
  }

  protected async setStepResultImpl(
    stepId: string,
    result: any,
    attempt?: number
  ): Promise<void> {
    const step = this.ownedStep(stepId, attempt)
    if (!step) return
    step.status = 'succeeded'
    step.result = result
    step.succeededAt = new Date()
    step.updatedAt = new Date()
    this.countRunBytes(
      this.runIdOfStep(stepId),
      payloadBytes(safeJson(result ?? null))
    )
  }

  protected async setStepErrorImpl(
    stepId: string,
    error: Error,
    attempt?: number
  ): Promise<void> {
    const step = this.ownedStep(stepId, attempt)
    if (!step) return
    step.status = 'failed'
    step.error = serializeStepError(error)
    step.failedAt = new Date()
    step.updatedAt = new Date()
    this.countRunBytes(
      this.runIdOfStep(stepId),
      payloadBytes(safeJson(step.error))
    )
  }

  protected async setStepChildRunIdImpl(
    stepId: string,
    childRunId: string
  ): Promise<void> {
    for (const step of this.steps.values()) {
      if (step.stepId === stepId) {
        step.childRunId = childRunId
        step.updatedAt = new Date()
        break
      }
    }
  }

  protected async createRetryAttemptImpl(
    failedStepId: string,
    status: 'pending' | 'running',
    retryBudget?: number
  ): Promise<StepState> {
    let failedStep: StepState | undefined
    let runId: string | undefined
    let stepName: string | undefined

    for (const [key, step] of this.steps.entries()) {
      if (step.stepId === failedStepId) {
        failedStep = step
        const parts = key.split(':')
        runId = parts[0]
        stepName = parts.slice(1).join(':')
        break
      }
    }

    if (!failedStep || !runId || !stepName) {
      throw new Error(`Step not found: ${failedStepId}`)
    }

    const failedStepData = this.stepData.get(failedStepId)
    const newStepId = globalThis.crypto.randomUUID()
    const now = new Date()

    const newStep: StepState & { stepName: string } = {
      stepId: newStepId,
      status,
      rpcName: failedStep.rpcName,
      attemptCount: failedStep.attemptCount + 1,
      retries: retryBudget ?? failedStep.retries,
      retryDelay: failedStep.retryDelay,
      fromStepName: failedStep.fromStepName,
      createdAt: now,
      updatedAt: now,
      stepName: stepName,
    }

    if (status === 'running') {
      newStep.runningAt = now
    }

    const key = `${runId}:${stepName}`
    this.steps.set(key, newStep)

    if (failedStepData) {
      this.stepData.set(newStepId, { ...failedStepData })
    }

    // knowledge: decisions/internals/in-memory-workflow-history-aliases-the-live-step-object.md
    const history = this.stepHistory.get(runId) || []
    history.push(newStep)
    this.stepHistory.set(runId, history)

    return newStep
  }

  /**
   * Safe to opt in despite the pass-through `withStepLock`: this service wires
   * no queues and runs every step inline in one process, so the relay's
   * redundant dispatch has no second holder to race with. See
   * knowledge: decisions/internals/the-in-memory-workflow-service-is-inline-only-and-single-process.md
   */
  protected async findUndispatchedSteps(
    before: Date,
    limit: number
  ): Promise<Array<{ runId: string; stepId: string }>> {
    const undispatched: Array<{ runId: string; stepId: string }> = []
    for (const [runId, run] of this.runs) {
      if (run.status !== 'running') continue
      for (const step of this.stepHistory.get(runId) ?? []) {
        if (step.status !== 'pending') continue
        if (step.updatedAt >= before) continue
        undispatched.push({ runId, stepId: step.stepId })
        if (undispatched.length >= limit) return undispatched
      }
    }
    return undispatched
  }

  protected async findStalledRunIds(
    before: Date,
    limit: number
  ): Promise<string[]> {
    const stalled: string[] = []
    for (const [runId, run] of this.runs) {
      if (run.status !== 'running') continue
      const steps = this.stepHistory.get(runId) ?? []
      if (
        steps.some(
          (step) =>
            step.status === 'scheduled' ||
            step.status === 'suspended' ||
            (step.status === 'running' && isRunningStepHeld(step))
        )
      ) {
        continue
      }
      const lastActivity = steps.reduce(
        (latest, step) => (step.updatedAt > latest ? step.updatedAt : latest),
        run.updatedAt
      )
      if (lastActivity >= before) continue
      stalled.push(runId)
      if (stalled.length >= limit) break
    }
    return stalled
  }

  async listRuns(options?: {
    workflowName?: string
    status?: string
    limit?: number
    offset?: number
  }): Promise<WorkflowRun[]> {
    let runs = Array.from(this.runs.values())
    if (options?.workflowName) {
      runs = runs.filter((r) => r.workflow === options.workflowName)
    }
    if (options?.status) {
      runs = runs.filter((r) => r.status === options.status)
    }
    runs.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    const offset = options?.offset ?? 0
    const limit = options?.limit ?? runs.length
    return runs.slice(offset, offset + limit)
  }

  async getRunSteps(
    runId: string
  ): Promise<
    Array<StepState & { stepName: string; rpcName?: string; data?: any }>
  > {
    const history = this.stepHistory.get(runId) || []
    return history.map((step) => {
      const stepDataEntry = this.stepData.get(step.stepId)
      return {
        ...step,
        rpcName: stepDataEntry?.rpcName ?? undefined,
        data: stepDataEntry?.data,
      }
    })
  }

  async getDistinctWorkflowNames(): Promise<string[]> {
    const names = new Set<string>()
    for (const run of this.runs.values()) {
      names.add(run.workflow)
    }
    return Array.from(names)
  }

  /**
   * Nothing here is indexed, so the summary walks the runs in memory. The
   * storage figure still comes from the counters kept as runs are written.
   */
  async getWorkflowSummary(options: {
    since: Date
  }): Promise<WorkflowSummary[]> {
    const now = new Date()
    const since = options.since.getTime()
    const counts = new Map<
      string,
      { workflow: string; status: string; count: number }
    >()
    const runningNow = new Map<string, number>()
    const lastStarted = new Map<string, Date>()
    const running = new Map<string, Array<{ id: string; startedAt: Date }>>()
    const byWorkflow = new Map<string, WorkflowRun[]>()
    const failedSteps = new Map<
      string,
      { workflow: string; stepName: string; count: number; latestAt: Date }
    >()

    for (const run of this.runs.values()) {
      const latest = lastStarted.get(run.workflow)
      if (!latest || run.createdAt > latest) {
        lastStarted.set(run.workflow, run.createdAt)
      }
      const runs = byWorkflow.get(run.workflow) ?? []
      runs.push(run)
      byWorkflow.set(run.workflow, runs)
      if (run.status === 'running') {
        runningNow.set(run.workflow, (runningNow.get(run.workflow) ?? 0) + 1)
        const list = running.get(run.workflow) ?? []
        list.push({ id: run.id, startedAt: run.createdAt })
        running.set(run.workflow, list)
      }
      if (run.createdAt.getTime() < since) continue
      const key = `${run.workflow}:${run.status}`
      const row = counts.get(key) ?? {
        workflow: run.workflow,
        status: run.status,
        count: 0,
      }
      row.count++
      counts.set(key, row)
      if (run.status !== 'failed') continue
      const failedHere = new Set<string>()
      for (const [stepName, step] of this.stepsOf(run.id)) {
        if (step.status !== 'failed') continue
        if (failedHere.has(stepName)) continue
        failedHere.add(stepName)
        const failedKey = JSON.stringify([run.workflow, stepName])
        const entry = failedSteps.get(failedKey) ?? {
          workflow: run.workflow,
          stepName,
          count: 0,
          latestAt: step.updatedAt,
        }
        entry.count++
        if (step.updatedAt > entry.latestAt) entry.latestAt = step.updatedAt
        failedSteps.set(failedKey, entry)
      }
    }

    const slowRunning = [...running].flatMap(([workflow, list]) => {
      const durations = (byWorkflow.get(workflow) ?? [])
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, SLOW_RUN_MEDIAN_SAMPLE)
        .filter((run) => run.status === 'completed')
        .map((run) => run.updatedAt.getTime() - run.createdAt.getTime())
      const slow = slowRunningOf(durations, list, now)
      return slow ? [{ workflow, slow }] : []
    })

    return assembleWorkflowSummaries({
      counts: [...counts.values()],
      runningNow: [...runningNow].map(([workflow, count]) => ({
        workflow,
        count,
      })),
      lastStartedAt: [...lastStarted].map(([workflow, at]) => ({
        workflow,
        at,
      })),
      failedSteps: [...failedSteps.values()],
      slowRunning,
      storage: [...this.storageBuckets.values()],
      now,
    })
  }

  /** Nothing here is indexed: the page is sorted from the workflow's runs in memory. */
  async listRunPage(options: WorkflowRunPageOptions): Promise<WorkflowRunPage> {
    const sort = runPageSort(options.sort)
    const cursor = decodeRunCursor(options.cursor, sort)
    const pageSize = runPageSize(options.limit)
    // An explicit empty list selects nothing; only an absent one is unrestricted.
    const statuses = options.statuses
      ? new Set<string>(options.statuses)
      : undefined
    const keyOf = (run: WorkflowRun): Array<string | number> => {
      const created = run.createdAt.getTime()
      const updated = run.updatedAt.getTime()
      switch (sort.column) {
        case 'updatedAt':
          return [updated, run.id]
        case 'status':
          return [run.status, created, run.id]
        case 'duration':
          return [updated - created, run.id]
        default:
          return [created, run.id]
      }
    }
    const compare = (
      a: Array<string | number | null>,
      b: Array<string | number | null>
    ) => {
      for (let i = 0; i < a.length; i++) {
        const x = a[i]!
        const y = b[i]!
        if (x === y) continue
        const order = x < y ? -1 : 1
        return sort.direction === 'asc' ? order : -order
      }
      return 0
    }

    const matching = [...this.runs.values()].filter(
      (run) =>
        run.workflow === options.workflowName &&
        (!statuses || statuses.has(run.status)) &&
        (!options.since || run.createdAt >= options.since) &&
        (!options.until || run.createdAt < options.until) &&
        (options.runId === undefined || run.id === options.runId)
    )
    const sorted = matching
      .map((run) => ({ run, key: keyOf(run) }))
      .sort((a, b) => compare(a.key, b.key))
    const after = cursor
      ? sorted.filter(({ key }) => compare(key, cursor.key) > 0)
      : sorted
    const now = new Date()
    const { items, nextCursor } = runPageOf(
      after.slice(0, pageSize + 1),
      pageSize,
      ({ key }) => ({ column: sort.column, direction: sort.direction, key })
    )
    return {
      rows: items.map(({ run }) => {
        const steps = [...this.stepsOf(run.id)].map(([stepName, step]) => ({
          stepName,
          status: step.status,
          at: step.updatedAt.getTime(),
        }))
        return runRow(run, runStoppedAt(run.status, steps), now)
      }),
      nextCursor,
      ...(cursor ? {} : { totalCount: matching.length }),
    }
  }

  async clearRuns(options: {
    workflowName: string
    olderThan: Date
    keepFailed?: boolean
  }): Promise<number> {
    const statuses = new Set<string>(
      clearableWorkflowStatuses(options.keepFailed)
    )
    let deleted = 0
    for (const run of [...this.runs.values()]) {
      if (
        // The snapshot can be stale across awaits: judge the run now in the map.
        this.runs.get(run.id) === run &&
        run.workflow === options.workflowName &&
        statuses.has(run.status) &&
        run.createdAt < options.olderThan &&
        isClearableNow(run.status, run.updatedAt) &&
        (await this.deleteRun(run.id))
      ) {
        deleted++
      }
    }
    return deleted
  }

  /** In memory every run was counted as it was written; this re-measures them anyway. */
  async recountStorage(options?: {
    workflowName?: string
  }): Promise<{ workflows: number }> {
    const totals = new Map<string, { bytes: number; runs: number }>()
    for (const run of this.runs.values()) {
      if (options?.workflowName && run.workflow !== options.workflowName) {
        continue
      }
      let bytes = payloadBytes(
        safeJson(run.input ?? null),
        run.output !== undefined ? safeJson(run.output) : undefined,
        run.error !== undefined ? safeJson(run.error) : undefined
      )
      for (const [, step] of this.stepsOf(run.id)) {
        const data = this.stepData.get(step.stepId)?.data
        bytes += payloadBytes(
          data != null ? safeJson(data) : undefined,
          step.result !== undefined ? safeJson(step.result) : undefined,
          step.error !== undefined ? safeJson(step.error) : undefined
        )
      }
      // Earlier attempts survive only in the history; the live attempt is in both.
      for (const attempt of this.stepHistory.get(run.id) ?? []) {
        if (this.steps.get(`${run.id}:${attempt.stepName}`) === attempt)
          continue
        bytes += payloadBytes(
          undefined,
          attempt.result !== undefined ? safeJson(attempt.result) : undefined,
          attempt.error !== undefined ? safeJson(attempt.error) : undefined
        )
      }
      this.runBytes.set(run.id, bytes)
      const total = totals.get(run.workflow) ?? { bytes: 0, runs: 0 }
      total.bytes += bytes
      total.runs++
      totals.set(run.workflow, total)
    }
    for (const bucket of this.storageBuckets.values()) {
      if (options?.workflowName && bucket.workflow !== options.workflowName) {
        continue
      }
      bucket.bytes = 0
      bucket.runs = 0
    }
    for (const [workflow, total] of totals) {
      this.storageBuckets.set(`${workflow}:${STORAGE_BASELINE_DAY}`, {
        workflow,
        day: STORAGE_BASELINE_DAY,
        bytes: total.bytes,
        runs: total.runs,
        bytesWritten: 0,
      })
    }
    return { workflows: totals.size }
  }

  async deleteRun(id: string): Promise<boolean> {
    const existed = this.runs.has(id)
    const run = this.runs.get(id)
    if (run) this.forgetRunBytes(run)
    this.runs.delete(id)
    this.stepHistory.delete(id)
    this.runState.delete(id)
    for (const [stepName] of [...this.stepsOf(id)]) {
      this.steps.delete(`${id}:${stepName}`)
    }
    // Superseded retry attempts keep their own entries; drop every one this run owns.
    for (const [stepId, data] of this.stepData) {
      if (data.runId !== id) continue
      this.stepData.delete(stepId)
      this.branchKeys.delete(stepId)
    }
    return existed
  }

  async withRunLease<T>(_id: string, fn: () => Promise<T>): Promise<T> {
    // knowledge: decisions/internals/the-in-memory-workflow-service-is-inline-only-and-single-process.md
    return fn()
  }

  async withStepLock<T>(
    _runId: string,
    _stepName: string,
    fn: () => Promise<T>
  ): Promise<T> {
    return fn()
  }

  async close(): Promise<void> {
    for (const timer of this.sleepTimers) {
      clearTimeout(timer)
    }
    this.sleepTimers.clear()
    this.runs.clear()
    this.steps.clear()
    this.stepData.clear()
    this.stepHistory.clear()
    this.runState.clear()
    this.branchKeys.clear()
    this.workflowVersions.clear()
    this.storageBuckets.clear()
    this.runBytes.clear()
  }

  async getCompletedGraphState(runId: string): Promise<{
    completedNodeIds: string[]
    failedNodeIds: string[]
    branchKeys: Record<string, string>
  }> {
    const completedNodeIds: string[] = []
    const failedNodeIds: string[] = []
    const prefix = `${runId}:`
    for (const [key, step] of this.steps.entries()) {
      if (!key.startsWith(prefix)) continue
      const nodeId = key.substring(prefix.length)
      if (step.status === 'succeeded') {
        completedNodeIds.push(nodeId)
      } else if (step.status === 'failed') {
        const maxAttempts = (step.retries ?? 0) + 1
        if (step.attemptCount >= maxAttempts) {
          failedNodeIds.push(nodeId)
        }
      }
    }

    const branchKeys: Record<string, string> = {}
    for (const [stepId, branchKey] of this.branchKeys.entries()) {
      const stepData = this.stepData.get(stepId)
      if (stepData) {
        branchKeys[stepData.stepName] = branchKey
      }
    }

    return { completedNodeIds, failedNodeIds, branchKeys }
  }

  protected override async listStepStates(
    runId: string
  ): Promise<Array<StepState & { stepName: string }>> {
    const prefix = `${runId}:`
    const steps: Array<StepState & { stepName: string }> = []
    for (const [key, step] of this.steps.entries()) {
      if (!key.startsWith(prefix)) continue
      steps.push({ ...step, stepName: key.substring(prefix.length) })
    }
    return steps
  }

  async getStepInstances(runId: string): Promise<
    Array<{
      stepName: string
      status: StepStatus
      fromStepName?: string
      leaseExpiresAt?: Date
    }>
  > {
    const prefix = `${runId}:`
    const instances: Array<{
      stepName: string
      status: StepStatus
      fromStepName?: string
      leaseExpiresAt?: Date
    }> = []
    for (const [key, step] of this.steps.entries()) {
      if (!key.startsWith(prefix)) continue
      instances.push({
        stepName: key.substring(prefix.length),
        status: step.status,
        fromStepName: step.fromStepName,
        leaseExpiresAt: step.leaseExpiresAt,
      })
    }
    return instances
  }

  async getNodeResults(
    runId: string,
    nodeIds: string[]
  ): Promise<Record<string, any>> {
    const results: Record<string, any> = {}
    for (const nodeId of nodeIds) {
      const key = `${runId}:${nodeId}`
      const step = this.steps.get(key)
      if (step?.result !== undefined) {
        results[nodeId] = step.result
      }
    }
    return results
  }

  async setBranchKey(
    runId: string,
    nodeId: string,
    branchKey: string
  ): Promise<void> {
    const key = `${runId}:${nodeId}`
    const step = this.steps.get(key)
    if (step) {
      this.branchKeys.set(step.stepId, branchKey)
    }
  }

  protected async setBranchTakenImpl(
    stepId: string,
    branchKey: string
  ): Promise<void> {
    this.branchKeys.set(stepId, branchKey)
  }

  protected async updateRunStateImpl(
    runId: string,
    name: string,
    value: unknown
  ): Promise<void> {
    const state = this.runState.get(runId) || {}
    state[name] = value
    this.runState.set(runId, state)
  }

  async getRunState(runId: string): Promise<Record<string, unknown>> {
    return this.runState.get(runId) || {}
  }

  protected async upsertWorkflowVersionImpl(
    name: string,
    graphHash: string,
    graph: any,
    source: string,
    status?: WorkflowVersionStatus
  ): Promise<void> {
    this.workflowVersions.set(`${name}:${graphHash}`, {
      graph: structuredClone(graph),
      source,
      status: status ?? 'active',
    })
  }

  protected async updateWorkflowVersionStatusImpl(
    name: string,
    graphHash: string,
    status: WorkflowVersionStatus
  ): Promise<void> {
    const key = `${name}:${graphHash}`
    const version = this.workflowVersions.get(key)
    if (version) {
      version.status = status
    }
  }

  async getWorkflowVersion(
    name: string,
    graphHash: string
  ): Promise<{ graph: any; source: string } | null> {
    const version = this.workflowVersions.get(`${name}:${graphHash}`)
    if (!version) return null
    return { graph: structuredClone(version.graph), source: version.source }
  }
}
