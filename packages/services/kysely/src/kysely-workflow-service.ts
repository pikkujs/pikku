import type { SerializedError } from '@pikku/core/errors'
import {
  PikkuWorkflowService,
  WorkflowStepFunctionMismatchError,
  STEP_SOURCES,
  DRIVEN_RUN_STATUSES,
} from '@pikku/core/workflow'
import type {
  WorkflowPlannedStep,
  WorkflowServiceOptions,
  ScheduledStep,
  WorkflowRun,
  WorkflowRunWire,
  StepState,
  StepStatus,
  WorkflowStatus,
  WorkflowVersionStatus,
  WorkflowRpcStepOptions,
} from '@pikku/core/workflow'
import {
  sql,
  type ExpressionBuilder,
  type Kysely,
  type Selection,
} from 'kysely'
import { appNowMs, leaseUntil } from './kysely-lease-clock.js'
import type { KyselyPikkuDB } from './kysely-tables.js'
import { KyselyWorkflowRunService } from './kysely-workflow-run-service.js'
import { parseJson } from './kysely-json.js'
import { requirePikkuSchema } from './schema/index.js'
import { insertOrIgnore, isMysql } from './kysely-upsert.js'
import { workflowSchema } from './schema/workflow.schema.js'

/** A step whose function has not ended, which a lease may hold. */
const isStepExecuting = (status: StepStatus): boolean =>
  (STEP_SOURCES.inFlight as readonly StepStatus[]).includes(status)

/**
 * What a step read returns, one list for the single read and the whole-run
 * read alike, so the replay snapshot cannot drift from `getStepState`.
 */
/** Statuses of a run that recovery moves on once nothing in it is in flight. */
const ADVANCING_RUN_STATUSES: WorkflowStatus[] = [
  'running',
  'cancelling',
  'compensating',
]

const SETTLED_RUN_STATUSES: WorkflowStatus[] = [
  'completed',
  'failed',
  'cancelled',
  'compensated',
  'compensation_failed',
]

/**
 * A step whose job may be sent again: any step of a `running` run, but only the
 * compensations of a `compensating` one, whose forward steps must not start.
 */
const isDispatchable = (
  eb: ExpressionBuilder<
    KyselyPikkuDB & {
      s: KyselyPikkuDB['workflowStep']
      r: KyselyPikkuDB['workflowRuns']
    },
    's' | 'r'
  >
) =>
  eb.or([
    eb('r.status', '=', 'running'),
    eb.and([
      eb('r.status', '=', 'compensating'),
      eb('s.stepName', 'like', '%:compensate'),
    ]),
  ])

const STEP_STATE_COLUMNS = [
  'workflowStepId',
  'status',
  'rpcName',
  'result',
  'error',
  'retries',
  'retryDelay',
  'timeout',
  'fromStepName',
  // `current_attempt` is bumped alongside every history insert, so it is
  // already the count this used to aggregate — and reading it keeps the
  // engine's hottest query off a table that grows for the life of the run.
  'currentAttempt',
  'leaseExpiresAt',
  'childRunId',
  'createdAt',
  'updatedAt',
] as const

type StepStateRow = Selection<
  KyselyPikkuDB,
  'workflowStep',
  (typeof STEP_STATE_COLUMNS)[number]
>

const toStepState = (row: StepStateRow): StepState => ({
  stepId: row.workflowStepId,
  status: row.status as StepState['status'],
  rpcName: row.rpcName ?? null,
  result: parseJson(row.result),
  error: parseJson(row.error),
  attemptCount: Number(row.currentAttempt ?? 1),
  retries: row.retries != null ? Number(row.retries) : undefined,
  retryDelay: row.retryDelay ?? undefined,
  timeout: row.timeout ?? undefined,
  fromStepName: row.fromStepName ?? undefined,
  childRunId: row.childRunId ?? undefined,
  leaseExpiresAt:
    row.leaseExpiresAt != null
      ? new Date(Number(row.leaseExpiresAt))
      : undefined,
  createdAt: new Date(row.createdAt),
  updatedAt: new Date(row.updatedAt),
})

export class KyselyWorkflowService extends PikkuWorkflowService {
  private initialized = false
  private runService: KyselyWorkflowRunService

  constructor(
    protected db: Kysely<KyselyPikkuDB>,
    options: WorkflowServiceOptions
  ) {
    super(options)
    this.runService = new KyselyWorkflowRunService(db)
  }

  public async init(): Promise<void> {
    if (this.initialized) return
    await requirePikkuSchema(this.db, workflowSchema)
    this.initialized = true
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
    }
  ): Promise<string> {
    const id = crypto.randomUUID()
    await this.db
      .insertInto('workflowRuns')
      .values({
        workflowRunId: id,
        workflow: workflowName,
        status: 'running',
        input: JSON.stringify(input),
        inline,
        graphHash: graphHash ?? null,
        deterministic: options?.deterministic ?? false,
        plannedSteps: options?.plannedSteps
          ? JSON.stringify(options.plannedSteps)
          : null,
        wire: wire ? JSON.stringify(wire) : null,
      })
      .execute()

    return id
  }

  async getRun(id: string): Promise<WorkflowRun | null> {
    return this.runService.getRun(id)
  }

  protected async transitionRunStatusImpl(
    id: string,
    from: readonly WorkflowStatus[],
    status: WorkflowStatus,
    output?: any,
    error?: SerializedError
  ): Promise<boolean> {
    const moved = await this.db
      .updateTable('workflowRuns')
      .set({
        status,
        output: output !== undefined ? JSON.stringify(output) : null,
        error: error ? JSON.stringify(error) : null,
        updatedAt: new Date(),
      })
      .where('workflowRunId', '=', id)
      .where('status', 'in', from)
      .executeTakeFirst()
    return Number(moved?.numUpdatedRows ?? 0n) > 0
  }

  protected async insertStepStateImpl(
    runId: string,
    stepName: string,
    rpcName: string | null,
    data: any,
    stepOptions?: WorkflowRpcStepOptions,
    fromStepName?: string
  ): Promise<StepState> {
    const stepId = crypto.randomUUID()
    const now = new Date()

    await this.db
      .insertInto('workflowStep')
      .values({
        workflowStepId: stepId,
        workflowRunId: runId,
        stepName: stepName,
        rpcName: rpcName,
        data: data != null ? JSON.stringify(data) : null,
        status: 'pending',
        retries: stepOptions?.retries ?? null,
        retryDelay: stepOptions?.retryDelay?.toString() ?? null,
        timeout: stepOptions?.timeout?.toString() ?? null,
        fromStepName: fromStepName ?? null,
        currentAttempt: 1,
        createdAt: now,
        updatedAt: now,
      })
      .execute()

    await this.insertHistoryRecord(stepId, 'pending', 1)

    return {
      stepId,
      status: 'pending',
      rpcName,
      result: undefined,
      error: undefined,
      attemptCount: 1,
      retries: stepOptions?.retries,
      retryDelay: stepOptions?.retryDelay?.toString(),
      timeout: stepOptions?.timeout?.toString(),
      fromStepName,
      createdAt: now,
      updatedAt: now,
    }
  }

  async getStepState(runId: string, stepName: string): Promise<StepState> {
    const row = await this.db
      .selectFrom('workflowStep')
      .select(STEP_STATE_COLUMNS)
      .where('workflowRunId', '=', runId)
      .where('stepName', '=', stepName)
      .executeTakeFirst()

    if (!row) {
      throw new Error(
        `Step not found: runId=${runId}, stepName=${stepName}. Use insertStepState to create it.`
      )
    }

    return toStepState(row)
  }

  protected override async listStepStates(
    runId: string
  ): Promise<Array<StepState & { stepName: string }>> {
    const rows = await this.db
      .selectFrom('workflowStep')
      .select([...STEP_STATE_COLUMNS, 'stepName'])
      .where('workflowRunId', '=', runId)
      .execute()

    return rows.map((row) => ({ ...toStepState(row), stepName: row.stepName }))
  }

  async getRunSteps(
    runId: string
  ): Promise<
    Array<StepState & { stepName: string; rpcName?: string; data?: any }>
  > {
    return this.runService.getRunSteps(runId)
  }

  async getRunHistory(
    runId: string
  ): Promise<Array<StepState & { stepName: string }>> {
    return this.runService.getRunHistory(runId)
  }

  protected async setStepRunningImpl(
    stepId: string,
    from: readonly StepStatus[],
    attempt?: number
  ): Promise<boolean> {
    return this.writeStepTransition(
      stepId,
      'running',
      { runningAt: new Date() },
      from,
      attempt
    )
  }

  protected async setStepCancellingImpl(
    stepId: string,
    from: readonly StepStatus[],
    attempt: number
  ): Promise<boolean> {
    return this.writeStepTransition(stepId, 'cancelling', {}, from, attempt)
  }

  protected async setStepCancelledImpl(
    stepId: string,
    from: readonly StepStatus[],
    attempt?: number
  ): Promise<boolean> {
    return this.writeStepTransition(
      stepId,
      'cancelled',
      { cancelledAt: new Date() },
      from,
      attempt
    )
  }

  public override async refreshStepLease(
    stepId: string,
    leaseMs: number | null,
    attempt?: number
  ): Promise<boolean> {
    let query = this.db
      .updateTable('workflowStep')
      .set({
        leaseExpiresAt:
          leaseMs === null ? null : leaseUntil(this.nowMs(), leaseMs),
        updatedAt: new Date(),
      })
      .where('workflowStepId', '=', stepId)
      .where('status', 'in', STEP_SOURCES.inFlight)
    if (attempt !== undefined) {
      query = query.where(sql`coalesce(current_attempt, 1)`, '=', attempt)
    }
    const renewed = await query.executeTakeFirst()
    return Number(renewed?.numUpdatedRows ?? 0n) > 0
  }

  /** Now, in epoch milliseconds, on the clock step leases are judged by. */
  protected nowMs() {
    return appNowMs()
  }

  protected async setStepScheduledImpl(
    stepId: string,
    from: readonly StepStatus[]
  ): Promise<boolean> {
    return this.writeStepIfIn(stepId, from, { status: 'scheduled' })
  }

  /** Update a step only while it is in one of `from`. */
  private async writeStepIfIn(
    stepId: string,
    from: readonly StepStatus[],
    values: Record<string, unknown>
  ): Promise<boolean> {
    const moved = await this.db
      .updateTable('workflowStep')
      .set({ ...values, updatedAt: new Date() } as any)
      .where('workflowStepId', '=', stepId)
      .where('status', 'in', from)
      .executeTakeFirst()
    return Number(moved?.numUpdatedRows ?? 0n) > 0
  }

  /**
   * Move a step and its current history attempt to the same status in one
   * transaction.
   *
   * Both halves matter: a crash between them used to leave the step row saying
   * `succeeded` while its history row still said `running`, which silently
   * corrupts `getRunHistory` and every timeline reconstruction built on it.
   * The history row is targeted by its `attempt` rather than by a `LIMIT 1`
   * over `created_at`, so a retry that lands in the same millisecond as the
   * attempt it replaces still resolves the newer row.
   */
  private async writeStepTransition(
    stepId: string,
    status: StepStatus,
    historyValues: Record<string, unknown>,
    from: readonly StepStatus[],
    attempt?: number
  ): Promise<boolean> {
    const now = new Date()
    const stepValues: Record<string, unknown> = { status, updatedAt: now }
    if ('result' in historyValues) stepValues.result = historyValues.result
    if ('error' in historyValues) stepValues.error = historyValues.error
    // A step carries only its latest outcome, so the other half is cleared.
    if (status === 'succeeded') stepValues.error = null
    if (status === 'failed') stepValues.result = null

    return this.db.transaction().execute(async (trx) => {
      let step = trx
        .updateTable('workflowStep')
        .set({
          ...stepValues,
          // A step that somehow reaches a transition without a live attempt
          // addresses no history row at all, so give it one here. Written as an
          // expression over the row's own column rather than a subquery, which
          // MySQL would reject against the table being updated.
          currentAttempt: sql`coalesce(current_attempt, 1)`,
        } as any)
        .where('workflowStepId', '=', stepId)
        .where('status', 'in', from)
      // Fenced to the attempt that made the write, so a dispatch whose step
      // was claimed again after its lease lapsed cannot record over the newer
      // attempt.
      if (attempt !== undefined) {
        step = step.where(sql`coalesce(current_attempt, 1)`, '=', attempt)
      }
      const moved = await step.executeTakeFirst()
      if (Number(moved?.numUpdatedRows ?? 0n) === 0) return false

      const written = await trx
        .updateTable('workflowStepHistory')
        .set({ status, ...historyValues } as any)
        .where('workflowStepId', '=', stepId)
        // Correlate through the step row rather than a MAX() over this table:
        // MySQL rejects a subquery that reads the table being updated, and a
        // primary-key lookup is cheaper than an aggregate anyway.
        .where('attempt', '=', (eb) =>
          eb
            .selectFrom('workflowStep')
            .select('currentAttempt')
            .where('workflowStepId', '=', stepId)
        )
        .executeTakeFirst()

      // Matching nothing means the attempt has no history row to move, which
      // would commit the step's new status with no record of it — precisely
      // the divergence this transaction exists to prevent. Write the missing
      // row instead of letting the pair drift apart.
      if (Number(written?.numUpdatedRows ?? 0n) === 0) {
        const step = await trx
          .selectFrom('workflowStep')
          .select('currentAttempt')
          .where('workflowStepId', '=', stepId)
          .executeTakeFirst()
        await trx
          .insertInto('workflowStepHistory')
          .values({
            historyId: crypto.randomUUID(),
            workflowStepId: stepId,
            status,
            attempt: step?.currentAttempt ?? 1,
            createdAt: now,
            ...historyValues,
          } as any)
          .execute()
      }
      return true
    })
  }

  private async insertHistoryRecord(
    stepId: string,
    status: string,
    attempt: number,
    result?: any,
    error?: SerializedError,
    db: Kysely<KyselyPikkuDB> = this.db
  ): Promise<void> {
    const now = new Date()
    const values: Record<string, any> = {
      historyId: crypto.randomUUID(),
      workflowStepId: stepId,
      status,
      attempt,
      result: result != null ? JSON.stringify(result) : null,
      error: error != null ? JSON.stringify(error) : null,
      createdAt: now,
    }

    const timestampField = this.getTimestampFieldForStatus(status)
    if (timestampField !== 'createdAt') {
      values[timestampField] = now
    }

    await db
      .insertInto('workflowStepHistory')
      .values(values as any)
      .execute()
  }

  private getTimestampFieldForStatus(status: string): string {
    switch (status) {
      case 'running':
        return 'runningAt'
      case 'scheduled':
        return 'scheduledAt'
      case 'succeeded':
        return 'succeededAt'
      case 'failed':
        return 'failedAt'
      default:
        return 'createdAt'
    }
  }

  protected async setStepChildRunIdImpl(
    stepId: string,
    childRunId: string,
    from: readonly StepStatus[]
  ): Promise<boolean> {
    return this.writeStepIfIn(stepId, from, { childRunId })
  }

  protected async setStepResultImpl(
    stepId: string,
    result: any,
    attempt: number | undefined,
    from: readonly StepStatus[]
  ): Promise<boolean> {
    return this.writeStepTransition(
      stepId,
      'succeeded',
      {
        result: JSON.stringify(result),
        succeededAt: new Date(),
      },
      from,
      attempt
    )
  }

  protected async setStepErrorImpl(
    stepId: string,
    error: Error,
    attempt: number | undefined,
    from: readonly StepStatus[]
  ): Promise<boolean> {
    const serializedError: SerializedError = {
      message: error.message,
      stack: error.stack,
      code: (error as any).code,
    }
    return this.writeStepTransition(
      stepId,
      'failed',
      {
        error: JSON.stringify(serializedError),
        failedAt: new Date(),
      },
      from,
      attempt
    )
  }

  protected async createRetryAttemptImpl(
    stepId: string,
    status: 'pending' | 'running',
    from: readonly StepStatus[],
    expected?: number
  ): Promise<StepState | null> {
    const previous = await this.db
      .selectFrom('workflowStep')
      .select('currentAttempt')
      .where('workflowStepId', '=', stepId)
      .executeTakeFirst()
    const current = expected ?? previous?.currentAttempt ?? 1
    const attempt = current + 1

    const created = await this.db.transaction().execute(async (trx) => {
      // The attempt is part of the guard, so of two retries of it one applies.
      const moved = await trx
        .updateTable('workflowStep')
        .set({
          status,
          result: null,
          error: null,
          childRunId: null,
          currentAttempt: attempt,
          updatedAt: new Date(),
        })
        .where('workflowStepId', '=', stepId)
        .where('status', 'in', from)
        .where(sql`coalesce(current_attempt, 1)`, '=', current)
        .executeTakeFirst()
      if (Number(moved?.numUpdatedRows ?? 0n) === 0) return false
      await this.insertHistoryRecord(
        stepId,
        status,
        attempt,
        undefined,
        undefined,
        trx
      )
      return true
    })

    return created ? this.readStepAttempt(stepId) : null
  }

  private async readStepAttempt(stepId: string): Promise<StepState> {
    const row = await this.db
      .selectFrom('workflowStep')
      .select([
        'workflowStepId',
        'status',
        'rpcName',
        'result',
        'error',
        'retries',
        'retryDelay',
        'timeout',
        'fromStepName',
        'currentAttempt',
        'createdAt',
        'updatedAt',
      ])
      .where('workflowStepId', '=', stepId)
      .executeTakeFirstOrThrow()

    return {
      stepId: row.workflowStepId,
      status: row.status as StepState['status'],
      rpcName: row.rpcName ?? null,
      result: parseJson(row.result),
      error: parseJson(row.error),
      attemptCount: Number(row.currentAttempt ?? 1),
      retries: row.retries != null ? Number(row.retries) : undefined,
      retryDelay: row.retryDelay ?? undefined,
      timeout: row.timeout ?? undefined,
      fromStepName: row.fromStepName ?? undefined,
      createdAt: new Date(row.createdAt),
      updatedAt: new Date(row.updatedAt),
    }
  }

  /**
   * Claim the step with a status-guarded `UPDATE` and read the affected-row
   * count: the database decides the winner in one statement, so two dispatches
   * racing for the same step cannot both proceed.
   *
   * This replaces the read-then-write the base engine does under `withStepLock`,
   * which is only as exclusive as that lock — and every dialect but Postgres and
   * MySQL inherits a pass-through. A conditional update needs no advisory-lock
   * primitive, so every SQL dialect gets the same guarantee.
   *
   * The winner then goes through the ordinary transition methods, so history
   * rows and the mirror see exactly what they saw before.
   *
   * A `running` step is taken back only once its lease has lapsed, and the
   * lease is part of the same guarded `UPDATE` — checking it here and writing
   * it afterwards would let two dispatches read one lapsed lease and both
   * proceed. Whether it has lapsed is the database's call, on its own clock:
   * a live lease simply matches no row.
   */
  protected override async claimStepForExecution(
    runId: string,
    stepName: string,
    rpcName: string,
    leaseMs: number
  ): Promise<StepState | null> {
    const stepState = await this.getStepState(runId, stepName)

    // knowledge: decisions/security/a-step-runs-the-function-the-workflow-dispatched-it-with.md
    if (
      stepState.rpcName !== undefined &&
      stepState.rpcName !== (rpcName ?? null)
    ) {
      throw new WorkflowStepFunctionMismatchError(runId, stepName)
    }

    const { status } = stepState
    if (await this.settleUnclaimableStep(runId, stepName, stepState, leaseMs)) {
      return null
    }

    if (stepState.status === 'failed' || stepState.status === 'running') {
      const attempt = stepState.attemptCount + 1
      const reclaimed = await this.mirrored(
        () => this.reclaimStepAttempt(stepState, attempt, leaseMs),
        async (mirror, newStep) => {
          if (newStep) {
            await mirror.createRetryAttempt(stepState.stepId, {
              ...newStep,
              stepName,
            })
          }
        }
      )
      // A `failed` step threw, and this is its ordinary retry.
      if (!reclaimed || status !== 'running') return reclaimed
      await this.logStepRerun(runId, stepName, reclaimed.attemptCount)
      return { ...reclaimed, lapsedAttempt: stepState.attemptCount }
    }

    // `pending` or `scheduled`: the claimable statuses left.
    if (
      !(await this.claimStepStatus(stepState, STEP_SOURCES.unclaimed, leaseMs))
    ) {
      return null
    }
    await this.setStepRunning(stepState.stepId, stepState.attemptCount)
    return { ...stepState, status: 'running' }
  }

  /**
   * Take back a failed or lapsed step as a new attempt. The attempt number is
   * advanced by the same guarded `UPDATE` that grants the lease, so the worker
   * it is taken from is fenced out of its step at once — deferring that to
   * `createRetryAttempt` would leave a window in which its result still lands,
   * only to be cleared and the step run again.
   */
  private async reclaimStepAttempt(
    stepState: StepState,
    attempt: number,
    leaseMs: number
  ): Promise<StepState | null> {
    const now = this.nowMs()
    const claimed = await this.db.transaction().execute(async (trx) => {
      let query = trx
        .updateTable('workflowStep')
        .set({
          status: 'running',
          result: null,
          error: null,
          childRunId: null,
          currentAttempt: attempt,
          leaseExpiresAt: leaseUntil(now, leaseMs),
          updatedAt: new Date(),
        })
        .where('workflowStepId', '=', stepState.stepId)
        .where('status', '=', stepState.status)
        .where(sql`coalesce(current_attempt, 1)`, '=', stepState.attemptCount)
      if (stepState.status === 'running') {
        query = query
          .where('leaseExpiresAt', '<', now)
          .where('childRunId', 'is', null)
      }
      const moved = await query.executeTakeFirst()
      if (Number(moved?.numUpdatedRows ?? 0n) === 0) return false
      await this.insertHistoryRecord(
        stepState.stepId,
        'running',
        attempt,
        undefined,
        undefined,
        trx
      )
      return true
    })
    return claimed ? this.readStepAttempt(stepState.stepId) : null
  }

  /**
   * A claim never mixes the executing statuses with other sources, so asking for
   * one also requires the lease to have lapsed and no child run: a step parked on
   * a child is the child's to finish, even one saved after the step was read.
   */
  protected async claimStepStatus(
    seen: StepState,
    from: readonly StepStatus[],
    leaseMs: number
  ): Promise<boolean> {
    const now = this.nowMs()
    let query = this.db
      .updateTable('workflowStep')
      .set({
        status: 'running',
        leaseExpiresAt: leaseUntil(now, leaseMs),
        updatedAt: new Date(),
      })
      .where('workflowStepId', '=', seen.stepId)
      .where(sql`coalesce(current_attempt, 1)`, '=', seen.attemptCount)
      .where('status', 'in', from)

    if (from.some(isStepExecuting)) {
      query = query
        .where('leaseExpiresAt', '<', now)
        .where('childRunId', 'is', null)
    }

    const claimed = await query.executeTakeFirst()

    return Number(claimed?.numUpdatedRows ?? 0n) > 0
  }

  async getCompletedGraphState(runId: string): Promise<{
    completedNodeIds: string[]
    failedNodeIds: string[]
    branchKeys: Record<string, string>
  }> {
    const results = await this.db
      .selectFrom('workflowStep as ws')
      .select(['ws.stepName', 'ws.status', 'ws.branchTaken', 'ws.retries'])
      .select((eb) =>
        eb
          .selectFrom('workflowStepHistory as h')
          .select(eb.fn.countAll<number>().as('cnt'))
          .whereRef('h.workflowStepId', '=', 'ws.workflowStepId')
          .as('attemptCount')
      )
      .where('ws.workflowRunId', '=', runId)
      .where('ws.status', 'in', ['succeeded', 'failed'])
      .execute()

    const completedNodeIds: string[] = []
    const failedNodeIds: string[] = []
    const branchKeys: Record<string, string> = {}

    for (const row of results) {
      const nodeId = row.stepName

      if (row.status === 'succeeded') {
        completedNodeIds.push(nodeId)
        if (row.branchTaken) {
          branchKeys[nodeId] = row.branchTaken
        }
      } else if (row.status === 'failed') {
        const maxAttempts = (row.retries ?? 0) + 1
        if (Number(row.attemptCount) >= maxAttempts) {
          failedNodeIds.push(nodeId)
        }
      }
    }

    return { completedNodeIds, failedNodeIds, branchKeys }
  }

  async getStepInstances(runId: string): Promise<
    Array<{
      stepName: string
      status: StepStatus
      fromStepName?: string
      leaseExpiresAt?: Date
    }>
  > {
    const rows = await this.db
      .selectFrom('workflowStep')
      .select(['stepName', 'status', 'fromStepName', 'leaseExpiresAt'])
      .where('workflowRunId', '=', runId)
      .execute()
    return rows.map((r) => ({
      stepName: r.stepName,
      status: r.status as StepStatus,
      fromStepName: r.fromStepName ?? undefined,
      leaseExpiresAt:
        r.leaseExpiresAt != null
          ? new Date(Number(r.leaseExpiresAt))
          : undefined,
    }))
  }

  async getNodeResults(
    runId: string,
    nodeIds: string[]
  ): Promise<Record<string, any>> {
    if (nodeIds.length === 0) return {}

    const result = await this.db
      .selectFrom('workflowStep')
      .select(['stepName', 'result'])
      .where('workflowRunId', '=', runId)
      .where('stepName', 'in', nodeIds)
      .where('status', '=', 'succeeded')
      .execute()

    const results: Record<string, any> = {}
    for (const row of result) {
      results[row.stepName] = parseJson(row.result)
    }
    return results
  }

  protected async setBranchTakenImpl(
    stepId: string,
    branchKey: string,
    from: readonly StepStatus[]
  ): Promise<boolean> {
    return this.writeStepIfIn(stepId, from, { branchTaken: branchKey })
  }

  /**
   * Merge one key into the run's JSON state, as a single expression evaluated
   * by the database.
   *
   * The SQL is dialect-specific, so subclasses override this rather than the
   * caller. The default is the SQLite form; MySQL and Postgres differ in how
   * they cast a JSON literal.
   *
   * @param path - JSON path to the key, already quoted (`$."key"`)
   * @param json - The value as JSON text
   */
  protected jsonSetState(path: string, json: string) {
    if (isMysql(this.db)) {
      return sql<string>`JSON_SET(COALESCE(state, '{}'), ${path}, CAST(${json} AS JSON))`
    }
    return sql<string>`json_set(coalesce(state, '{}'), ${path}, json(${json}))`
  }

  /**
   * A JSON path for an arbitrary key. State keys are user-supplied (a graph's
   * `setState` name, an approval's hex-encoded reason), so the key is quoted
   * rather than interpolated bare — an unquoted `$.a.b` would silently address
   * a nested path instead of the key literally called `a.b`.
   */
  private jsonPathFor(name: string): string {
    return `$.${JSON.stringify(name)}`
  }

  protected async updateRunStateImpl(
    runId: string,
    name: string,
    value: unknown
  ): Promise<void> {
    // Merged by the database, not read-modify-written in JS: two graph nodes
    // calling setState concurrently used to race, and the later write silently
    // dropped whichever key the earlier one had added.
    await this.db
      .updateTable('workflowRuns')
      .set({
        state: this.jsonSetState(
          this.jsonPathFor(name),
          JSON.stringify(value ?? null)
        ),
        updatedAt: new Date(),
      })
      .where('workflowRunId', '=', runId)
      .execute()
  }

  /**
   * The undispatched-step query, shared by every dialect.
   *
   * It used to be deliberately NOT an override, because this class's
   * `withStepLock` was a pass-through: a subclass inheriting it (kysely-sqlite)
   * had no atomic claim, so the relay's redundant dispatches would have become
   * double executions, and only `kysely-postgres` and `kysely-mysql` opted in
   * on the strength of their real locks. `claimStepForExecution` no longer
   * needs that lock — the claim is a status-guarded `UPDATE`, atomic in every
   * dialect — so the relay is safe here for all of them and the override lives
   * in the base.
   */
  protected override async findUndispatchedSteps(
    before: Date,
    limit: number
  ): Promise<Array<{ runId: string; stepId: string }>> {
    const rows = await this.db
      .selectFrom('workflowStep as s')
      .innerJoin('workflowRuns as r', 'r.workflowRunId', 's.workflowRunId')
      .select(['s.workflowStepId', 's.workflowRunId'])
      .where('s.status', '=', 'pending')
      .where('s.updatedAt', '<', before)
      // Leftover `pending` steps on a settled run are not work; only a live run
      // still has anything to dispatch.
      .where(isDispatchable)
      .orderBy('s.updatedAt', 'asc')
      .limit(limit)
      .execute()

    return rows.map((row) => ({
      runId: row.workflowRunId,
      stepId: row.workflowStepId,
    }))
  }

  protected override async findChildRunIds(
    parentStepId: string,
    workflowName: string
  ): Promise<string[]> {
    const rows = await this.db
      .selectFrom('workflowRuns')
      .select(['workflowRunId', 'wire'])
      .where('workflow', '=', workflowName)
      .where('wire', 'like', `%${JSON.stringify(parentStepId)}%`)
      .orderBy('createdAt', 'desc')
      .execute()
    // The match is only a narrowing: the id may sit anywhere in the wire.
    return rows
      .filter((row) => parseJson(row.wire)?.parentStepId === parentStepId)
      .map((row) => row.workflowRunId)
  }

  protected override async findRunsAwaitingDriver(
    before: Date,
    limit: number,
    offset: number
  ): Promise<string[]> {
    const rows = await this.db
      .selectFrom('workflowRuns')
      .select('workflowRunId')
      .where('status', 'in', DRIVEN_RUN_STATUSES)
      .where('updatedAt', '<', before)
      .orderBy('updatedAt', 'asc')
      .orderBy('workflowRunId', 'asc')
      .limit(limit)
      .offset(offset)
      .execute()
    return rows.map((row) => row.workflowRunId)
  }

  protected async findStalledRunIds(
    before: Date,
    limit: number
  ): Promise<string[]> {
    const rows = await this.db
      .selectFrom('workflowRuns as r')
      .select('r.workflowRunId')
      .where('r.status', 'in', ADVANCING_RUN_STATUSES)
      .where(({ not, exists, selectFrom }) =>
        not(
          exists(
            selectFrom('workflowStep as s')
              .select('s.workflowStepId')
              .whereRef('s.workflowRunId', '=', 'r.workflowRunId')
              .where((eb) =>
                eb.or([
                  eb('s.status', 'in', ['scheduled', 'suspended']),
                  // An executing step counts as in flight only while someone
                  // still holds it. A lapsed lease is a dispatch that died, and
                  // a null one with no child run is a step worked inside a pass,
                  // which the run's lease answers for, not this query.
                  eb.and([
                    eb('s.status', 'in', STEP_SOURCES.inFlight),
                    eb.or([
                      eb('s.leaseExpiresAt', '>', this.nowMs()),
                      eb.and([
                        eb('s.childRunId', 'is not', null),
                        eb.not(
                          eb.exists(
                            eb
                              .selectFrom('workflowRuns as c')
                              .select('c.workflowRunId')
                              .whereRef('c.workflowRunId', '=', 's.childRunId')
                              .where('c.status', 'in', SETTLED_RUN_STATUSES)
                          )
                        ),
                      ]),
                    ]),
                  ]),
                ])
              )
          )
        )
      )
      // The run row only moves on a status change, so idleness has to hold for
      // the steps too — expressed as "no step touched since `before`" rather
      // than max(updated_at) so it stays one index-friendly NOT EXISTS.
      .where('r.updatedAt', '<', before)
      .where(({ not, exists, selectFrom }) =>
        not(
          exists(
            selectFrom('workflowStep as s')
              .select('s.workflowStepId')
              .whereRef('s.workflowRunId', '=', 'r.workflowRunId')
              .where('s.updatedAt', '>=', before)
          )
        )
      )
      .orderBy('r.updatedAt', 'asc')
      .limit(limit)
      .execute()

    return rows.map((row) => row.workflowRunId)
  }

  protected override async findPendingApprovals(
    before: Date,
    limit: number,
    offset: number
  ): Promise<Array<{ runId: string; stepName: string }>> {
    const rows = await this.db
      .selectFrom('workflowStep as s')
      .innerJoin('workflowRuns as r', 'r.workflowRunId', 's.workflowRunId')
      .select(['s.workflowRunId', 's.stepName'])
      .where('r.status', '=', 'suspended')
      .where('r.updatedAt', '<', before)
      .where('s.status', '=', 'running')
      .where('s.rpcName', '=', 'pikkuWorkflowApproval')
      .where('s.updatedAt', '<', before)
      .orderBy('s.updatedAt', 'asc')
      .orderBy('s.workflowStepId', 'asc')
      .limit(limit)
      .offset(offset)
      .execute()

    return rows.map((row) => ({
      runId: row.workflowRunId,
      stepName: row.stepName,
    }))
  }

  protected override async findScheduledSteps(
    limit: number,
    offset: number
  ): Promise<ScheduledStep[]> {
    const rows = await this.db
      .selectFrom('workflowStep as s')
      .innerJoin('workflowRuns as r', 'r.workflowRunId', 's.workflowRunId')
      .select([
        's.workflowRunId',
        's.workflowStepId',
        's.stepName',
        's.rpcName',
        's.data',
        's.fromStepName',
        's.retries',
        's.retryDelay',
        's.updatedAt',
      ])
      .where('s.status', '=', 'scheduled')
      .where(isDispatchable)
      .orderBy('s.updatedAt', 'asc')
      .orderBy('s.workflowStepId', 'asc')
      .limit(limit)
      .offset(offset)
      .execute()

    return rows.map((row) => ({
      runId: row.workflowRunId,
      stepId: row.workflowStepId,
      stepName: row.stepName,
      rpcName: row.rpcName ?? null,
      data: parseJson(row.data),
      fromStepName: row.fromStepName ?? undefined,
      retries: row.retries != null ? Number(row.retries) : undefined,
      retryDelay: row.retryDelay ?? undefined,
      scheduledAt: new Date(row.updatedAt),
    }))
  }

  async getRunState(runId: string): Promise<Record<string, unknown>> {
    const row = await this.db
      .selectFrom('workflowRuns')
      .select('state')
      .where('workflowRunId', '=', runId)
      .executeTakeFirst()

    if (!row) return {}
    return parseJson(row.state) ?? {}
  }

  protected async upsertWorkflowVersionImpl(
    name: string,
    graphHash: string,
    graph: any,
    source: string,
    status?: WorkflowVersionStatus
  ): Promise<void> {
    await this.db
      .insertInto('workflowVersions')
      .values({
        workflowName: name,
        graphHash: graphHash,
        graph: JSON.stringify(graph),
        source,
        status: status ?? 'active',
      })
      .$call((q) => insertOrIgnore(this.db, q, ['workflowName', 'graphHash']))
      .execute()
  }

  protected async updateWorkflowVersionStatusImpl(
    name: string,
    graphHash: string,
    status: WorkflowVersionStatus
  ): Promise<void> {
    await this.db
      .updateTable('workflowVersions')
      .set({ status })
      .where('workflowName', '=', name)
      .where('graphHash', '=', graphHash)
      .execute()
  }

  async getWorkflowVersion(
    name: string,
    graphHash: string
  ): Promise<{ graph: any; source: string } | null> {
    return this.runService.getWorkflowVersion(name, graphHash)
  }

  async close(): Promise<void> {}
}
