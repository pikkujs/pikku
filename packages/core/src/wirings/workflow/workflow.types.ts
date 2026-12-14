import type { CommonWireMeta } from '../../types/core.types.js'
import type { SerializedError } from '../../errors/serialized-error.js'
import type { CorePikkuFunctionConfig } from '../../function/functions.types.js'
import type {
  GroupConcurrencyConfig,
  PikkuWorkerConfig,
} from '../queue/queue.types.js'
import type { LeaseService } from '../../services/lease-service.js'

export type { WorkflowService } from '../../services/workflow-service.js'

export type {
  WorkflowStepOptions,
  WorkflowExpectEventuallyOptions,
  WorkflowExpectErrorOptions,
  WorkflowExpectScoreOptions,
  WorkflowExpectServiceOptions,
  WorkflowWireDoRPC,
  WorkflowApprovalOptions,
  ApprovalOutcome,
  InputSource,
  OutputBinding,
  RpcStepMeta,
  Condition,
  BranchStepMeta,
  ParallelGroupStepMeta,
  FanoutStepMeta,
  ReturnStepMeta,
  SleepStepMeta,
  CancelStepMeta,
  SuspendStepMeta,
  MilestoneStepMeta,
  ApprovalStepMeta,
  SetStepMeta,
  SwitchCaseMeta,
  SwitchStepMeta,
  FilterStepMeta,
  ArrayPredicateStepMeta,
  WorkflowStepMeta,
  WorkflowStepWire,
  PikkuWorkflowWire,
} from './dsl/workflow-dsl.types.js'

import type { WorkflowStepMeta } from './dsl/workflow-dsl.types.js'

/**
 * How a run was started: the wire type, the parent run and step for a child
 * workflow, and the user whose session started it — who becomes its owner.
 */
export interface WorkflowRunWire {
  type: string
  id?: string
  parentRunId?: string
  parentStepId?: string
  pikkuUserId?: string
  /** The W3C trace every hop of the run stays on. Set when the run is created. */
  traceparent?: string
}

/**
 * The resolved `workflow` section of the app config: default retries and the queue names the engine uses.
 */
export interface WorkflowServiceConfig {
  retries: number
  retryDelay: number
  orchestratorQueueName: string
  stepWorkerQueueName: string
  sleeperRPCName: string
  /**
   * How `pikku dev` and `pikku serve` sweep for work a dead process left
   * behind. They do by default; `false` turns it off.
   */
  recovery?: WorkflowRecoveryOptions | false
}

/** Tuning for `startRecovery`. */
export interface WorkflowRecoveryOptions {
  /** How often to sweep after the startup pass. Default 30s. */
  intervalMs?: number
  /** Idle time before a `running` run with nothing in flight is re-driven. Default 30s. */
  stalledAfterMs?: number
  /** Age at which a dispatched step's job is presumed lost. Default 30s. */
  undispatchedAfterMs?: number
}

/**
 * How a workflow service routes its jobs. `per-workflow` (the default) uses a
 * workflow's dedicated queue when one is declared; `shared-groups` sends every
 * job through the shared queues, grouped by workflow, with
 * `queueGroupConcurrency` (default 2) per group. `queueConcurrency` defaults
 * to 20.
 */
export interface WorkflowQueueOptions {
  queueStrategy?: 'per-workflow' | 'shared-groups'
  queueConcurrency?: number
  queueGroupConcurrency?: number | GroupConcurrencyConfig
}

/**
 * What a workflow service over a shared store is built with. Every process that
 * can reach the store may orchestrate the same run or claim the same step, so
 * the service serialises both on `leaseService` — the same one the app
 * registers, whatever store it is backed by.
 */
export interface WorkflowServiceOptions extends WorkflowQueueOptions {
  leaseService: LeaseService
}

/** A step a deterministic workflow is known to run, before it runs. */
export interface WorkflowPlannedStep {
  stepName: string
  displayName?: string
}

/**
 * Where a run stands. `compensating` and the two after it belong to a saga unwinding after a failure.
 */
export type WorkflowStatus =
  | 'running'
  | 'suspended'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'compensating'
  | 'compensated'
  | 'compensation_failed'

/** Whether a recorded version of a workflow's graph may be run. */
export type WorkflowVersionStatus = 'draft' | 'active' | 'declined'

/** Where one step attempt stands. */
export type StepStatus =
  'pending' | 'running' | 'scheduled' | 'succeeded' | 'failed' | 'suspended'

/** One stored workflow run. */
export interface WorkflowRun {
  id: string
  workflow: string
  status: WorkflowStatus
  input: any
  output?: any
  error?: SerializedError
  inline?: boolean
  graphHash?: string
  deterministic?: boolean
  plannedSteps?: WorkflowPlannedStep[]
  wire: WorkflowRunWire
  createdAt: Date
  updatedAt: Date
}

/** One stored attempt at a workflow step. */
export interface StepState {
  stepId: string
  status: StepStatus
  /**
   * The function the workflow dispatched this step with, recorded so a worker
   * can reject a queue message naming anything else. `null` is a step with no
   * function of its own (inline work); `undefined` is a store that never
   * recorded one, and cannot be compared against.
   */
  rpcName?: string | null
  result?: any
  error?: SerializedError
  attemptCount: number
  retries?: number
  retryDelay?: string | number
  fromStepName?: string
  createdAt: Date
  updatedAt: Date
  childRunId?: string
  /** True for the row that undoes `<stepName>` rather than running it. */
  compensating?: boolean
  /**
   * When the dispatch that claimed this step stops owning it. The holder pushes
   * it forward while it is still working, so a lapsed lease means the worker is
   * gone and the step may be claimed again. `undefined` is a store that keeps no
   * lease, where a `running` step is owned until it moves on its own.
   */
  leaseExpiresAt?: Date
  runningAt?: Date
  scheduledAt?: Date
  succeededAt?: Date
  failedAt?: Date
}

/** A run summarised for display: status, steps and outcome. */
export interface WorkflowRunStatus {
  id: string
  status: WorkflowStatus
  startedAt: Date
  completedAt?: Date
  deterministic?: boolean
  plannedSteps?: WorkflowPlannedStep[]
  steps: Array<{
    name: string
    status: StepStatus
    duration?: number
    attempts?: number
  }>
  output?: unknown
  error?: { message: string }
  restedAt?: string
  stuckSteps?: Array<{ stepName: string; error: string }>
}

/**
 * Read and delete access to stored workflow runs, for consoles and status
 * routes. It applies no ownership check of its own: callers that expose it to
 * users check with `assertWorkflowRunOwner` first.
 * Each step from `getRunSteps` has a `status`: `pending`, `running`, `scheduled`, `succeeded`, `failed`, `suspended`.
 *
 * @example snippet: workflowApprovalsWaiting
 */
export interface WorkflowRunService {
  /** Runs newest first, filtered by workflow and status. */
  listRuns(options?: {
    workflowName?: string
    status?: string
    limit?: number
    offset?: number
  }): Promise<WorkflowRun[]>
  /** One run, or `null` if it does not exist. */
  getRun(id: string): Promise<WorkflowRun | null>
  /** A run's steps, each with the function that ran it and its input. */
  getRunSteps(
    runId: string
  ): Promise<
    Array<StepState & { stepName: string; rpcName?: string; data?: any }>
  >
  /** Every attempt at every step of a run, retries included. */
  getRunHistory(runId: string): Promise<Array<StepState & { stepName: string }>>
  /** The names of the workflows that have stored runs. */
  getDistinctWorkflowNames(): Promise<string[]>
  /** The graph stored for one version of a workflow. */
  getWorkflowVersion(
    name: string,
    graphHash: string
  ): Promise<{ graph: any; source: string } | null>
  /** Deletes a run, reporting whether there was one. */
  deleteRun(id: string): Promise<boolean>
  /**
   * Per-workflow run counts since `since`, the runs in flight now, where the
   * failures happened and how much the runs store. Every figure comes from an
   * indexed query or a counter kept at write time; nothing scans every run.
   */
  getWorkflowSummary(options: { since: Date }): Promise<WorkflowSummary[]>
  /**
   * Deletes one workflow's finished runs started before `olderThan`, with their
   * steps and step history. Runs that are `running`, `suspended` or
   * `compensating` are never touched; `keepFailed` also keeps `failed` and
   * `compensation_failed`. Resolves to the number of runs deleted.
   */
  clearRuns(options: {
    workflowName: string
    olderThan: Date
    keepFailed?: boolean
  }): Promise<number>
  /**
   * Measures what the stored runs take up, once, and resets the storage
   * counters to it. The counters are kept at write time from then on; this is
   * the explicit backfill for runs written before they existed, and it does
   * read every run of the workflows it recounts.
   */
  recountStorage(options?: {
    workflowName?: string
  }): Promise<{ workflows: number }>
  /**
   * Every run of one workflow, a page at a time, newest first unless sorted
   * otherwise. Paged by a keyset over indexed columns, never by offset, so the
   * thousandth page costs what the first does.
   */
  listRunPage(options: WorkflowRunPageOptions): Promise<WorkflowRunPage>
}

/** What a run listing can be sorted by. `duration` is `updatedAt - createdAt` as stored. */
export type WorkflowRunSortColumn =
  'createdAt' | 'updatedAt' | 'status' | 'duration'

/** One request for a page of {@link WorkflowRunService.listRunPage}. */
export interface WorkflowRunPageOptions {
  workflowName: string
  /** Only runs in these statuses. */
  statuses?: WorkflowStatus[]
  /** Only runs started at or after this. */
  since?: Date
  /** Only runs started before this. */
  until?: Date
  /** A run id: the page holds that run, if it is this workflow's. */
  runId?: string
  sort?: { column: WorkflowRunSortColumn; direction?: 'asc' | 'desc' }
  /** Page size: 50 by default, at most 200. */
  limit?: number
  /** The previous page's `nextCursor`. */
  cursor?: string
}

/** One run as a listing shows it. */
export interface WorkflowRunRow {
  id: string
  status: WorkflowStatus
  /** ISO 8601. */
  createdAt: string
  /** ISO 8601. */
  updatedAt: string
  /** To the last update once the run has stopped; to now while it runs. */
  durationMs: number
  /** The step a failed run failed at, or a running or suspended run's current step. */
  stoppedAt: string | null
  /** The run's error message, at most 200 characters. */
  error: string | null
}

/** One page of runs. */
export interface WorkflowRunPage {
  rows: WorkflowRunRow[]
  /** `null` on the last page. */
  nextCursor: string | null
  /** Every run the filter matches. Only on the first page, and only where it is cheap. */
  totalCount?: number
}

/** Runs of one workflow by status, keyed by every {@link WorkflowStatus}. */
export type WorkflowStatusCounts = Record<WorkflowStatus, number>

/** One step that failed runs stopped at. */
export interface WorkflowFailedStep {
  stepName: string
  /** Failed runs, since the summary's `since`, with this step failed. */
  count: number
  /** ISO 8601: when the latest of them failed. */
  latestAt: string
}

/** Runs still `running` well past how long a completed run usually takes. */
export interface WorkflowSlowRunning {
  /** Running runs started more than `thresholdMs` ago. */
  count: number
  /**
   * Median duration of recently completed runs: the completed ones among the
   * workflow's latest 500 runs (on Redis, its latest 100 completed runs).
   */
  medianDurationMs: number
  /** Three times the median. */
  thresholdMs: number
  /** The oldest of them, oldest first, at most 5. */
  runIds: string[]
}

/**
 * What a workflow's runs take up in the store: the UTF-8 length of the
 * serialized run input, output and error, step input, result and error, and the
 * result and error each step attempt keeps in its history. Counted as they are
 * written and subtracted as runs are deleted, so it is approximate: an
 * overwritten value still counts until its run is deleted, and indexes and row
 * overhead are not counted at all.
 */
export interface WorkflowStorageSummary {
  bytes: number
  runs: number
  /** Bytes written per day over the last 7 days (or fewer, while counting is newer than that). */
  growthBytesPerDay?: number
  /**
   * The UTC day (YYYY-MM-DD) counting started on, while the counters cover
   * only runs written since then. Absent once `recountStorage` has measured
   * the runs written before.
   */
  countedSince?: string
}

/** One workflow's line in {@link WorkflowRunService.getWorkflowSummary}. */
export interface WorkflowSummary {
  workflow: string
  /** Runs started since `since`, by their status now. */
  counts: WorkflowStatusCounts
  /** The sum of `counts`. */
  total: number
  /** Runs `running` now, whenever they started. */
  runningNow: number
  /** ISO 8601: when the latest run started, or `null` if none is stored. */
  lastStartedAt: string | null
  /** Failed runs since `since`, by the step that failed: the top 3. */
  failedSteps: WorkflowFailedStep[]
  /** Absent while there is no completed run to take a median from. */
  slowRunning?: WorkflowSlowRunning
  /** Absent for a store or workflow that keeps no storage counter yet. */
  storage?: WorkflowStorageSummary
}

/**
 * A secondary store that receives a copy of every write a workflow service
 * makes — for reporting or a console database. A failed mirror write is logged
 * and ignored, and the engine never reads from it.
 */
export interface WorkflowRunMirror {
  createRun(
    runId: string,
    workflowName: string,
    input: any,
    inline: boolean,
    graphHash: string,
    wire: WorkflowRunWire,
    options?: {
      deterministic?: boolean
      plannedSteps?: WorkflowPlannedStep[]
    }
  ): Promise<void>

  updateRunStatus(
    id: string,
    status: WorkflowStatus,
    output?: any,
    error?: SerializedError
  ): Promise<void>

  insertStepState(
    runId: string,
    step: StepState & { stepName: string; rpcName: string | null; data: any }
  ): Promise<void>

  setStepRunning(stepId: string): Promise<void>
  setStepScheduled(stepId: string): Promise<void>
  setStepResult(stepId: string, result: any): Promise<void>
  setStepChildRunId(stepId: string, childRunId: string): Promise<void>
  setStepError(stepId: string, error: SerializedError): Promise<void>

  createRetryAttempt(
    failedStepId: string,
    newStep: StepState & { stepName: string }
  ): Promise<void>

  setBranchTaken(stepId: string, branchKey: string): Promise<void>

  updateRunState(runId: string, name: string, value: unknown): Promise<void>

  upsertWorkflowVersion(
    name: string,
    graphHash: string,
    graph: any,
    source: string,
    status?: WorkflowVersionStatus
  ): Promise<void>

  updateWorkflowVersionStatus(
    name: string,
    graphHash: string,
    status: WorkflowVersionStatus
  ): Promise<void>
}

/** A registered workflow: its name and the function that runs it. */
export type CoreWorkflow<
  PikkuFunctionConfig extends CorePikkuFunctionConfig<any, any, any> =
    CorePikkuFunctionConfig<any, any, any>,
> = {
  name: string
  func: PikkuFunctionConfig
  middleware?: PikkuFunctionConfig['middleware']
  tags?: string[]
}

/** Start, read and cancel runs of one workflow. */
export interface PikkuWorkflow {
  start: <I>(input: I) => Promise<{ runId: string }>
  getRun: (runId: string) => Promise<WorkflowRun>
  cancelRun: (runId: string) => Promise<void>
}

/** One declared workflow context variable: its type, default and description. */
export interface ContextVariable {
  type: 'string' | 'number' | 'boolean' | 'object' | 'array'
  default?: unknown
  description?: string
}

/** A workflow's declared context variables, keyed by name. */
export type WorkflowContext = Record<string, ContextVariable>

/** Generated metadata for every workflow, keyed by name. */
export type WorkflowsMeta = Record<
  string,
  CommonWireMeta & {
    name: string
    steps: WorkflowStepMeta[]
    context?: WorkflowContext
    expose?: boolean
    scenario?: boolean
    /**
     * The flow asserts through an expectation helper — `expectService`,
     * `expectError`, `expectEventually` — rather than a `then` step. Those are
     * inline steps and carry no phase, so without this PKU680 reads a scenario
     * whose only witness is a recorded service call as asserting nothing.
     */
    asserts?: boolean
    skip?: string
    virtualUsers?: string[]
  }
>

/** The slice of a workflow's generated metadata the engine needs at run time. */
/**
 * What a workflow may set on its own orchestrator queue (`wf-orchestrator-<workflow>`).
 * `batchSize` caps how many of its runs the orchestrator advances at once.
 */
export type WorkflowQueueConfig = Pick<
  PikkuWorkerConfig,
  | 'batchSize'
  | 'prefetch'
  | 'pollInterval'
  | 'visibilityTimeout'
  | 'lockDuration'
  | 'drainDelay'
>

export interface WorkflowRuntimeMeta {
  name: string
  pikkuFuncId: string
  source: 'dsl' | 'graph' | 'scenario'
  description?: string
  tags?: string[]
  virtualUsers?: string[]
  nodes?: Record<string, any>
  entryNodeIds?: string[]
  graphHash?: string
  deterministic?: boolean
  plannedSteps?: WorkflowPlannedStep[]
  /** Reachable through the generated workflow routes. Absent means it is not. */
  expose?: boolean
  /** `false` means no session is needed. Absent means one is, as for any function. */
  auth?: boolean
  /** The worker config its orchestrator queue declared. */
  queue?: WorkflowQueueConfig
}

/** Runtime workflow metadata, keyed by name. */
export type WorkflowsRuntimeMeta = Record<string, WorkflowRuntimeMeta>
