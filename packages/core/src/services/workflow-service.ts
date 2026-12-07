import type { WorkflowOrchestrationOptions } from '../wirings/workflow/workflow-queue-workers.js'
import type { CoreUserSession } from '../types/core.types.js'
import type { SerializedError } from '../errors/serialized-error.js'
import type {
  WorkflowRun,
  WorkflowPlannedStep,
  WorkflowRunWire,
  WorkflowRunStatus,
  StepState,
  WorkflowRecoveryOptions,
  WorkflowStatus,
  WorkflowVersionStatus,
} from '../wirings/workflow/workflow.types.js'
import type {
  RunTimeline,
  ReconstructedRunState,
} from '../wirings/workflow/run-timeline.js'

/**
 * Stores and drives workflow runs, provided as the `workflowService` singleton
 * service (implementations ship in `@pikku/kysely`, `@pikku/redis` and others,
 * and an in-memory one in core). It records every step so a run can resume
 * after a crash or a wait, and serialises work on one run through a lease.
 */
export interface WorkflowService {
  wireQueueWorkers?(): void
  /** Sweep for work a dead process left behind, now and on an interval. */
  startRecovery?(options?: WorkflowRecoveryOptions | false): void
  stopRecovery?(): void
  createRun(
    workflowName: string,
    input: any,
    inline: boolean,
    graphHash: string,
    wire: WorkflowRunWire,
    options?: {
      deterministic?: boolean
      plannedSteps?: WorkflowPlannedStep[]
    }
  ): Promise<string>
  getRun(id: string): Promise<WorkflowRun | null>
  getRunStatus(id: string): Promise<WorkflowRunStatus | null>
  getRunHistory(runId: string): Promise<Array<StepState & { stepName: string }>>
  getRunTimeline(id: string): Promise<RunTimeline | null>
  reconstructRunStateAt(
    id: string,
    at?: number | Date
  ): Promise<ReconstructedRunState | null>
  /** Resolves `false`, changing nothing, when the run cannot move to `status`. */
  updateRunStatus(
    id: string,
    status: WorkflowStatus,
    output?: any,
    error?: SerializedError
  ): Promise<boolean>
  withRunLease<T>(
    id: string,
    fn: (lost?: AbortSignal) => Promise<T>
  ): Promise<T>
  close(): Promise<void>

  resumeWorkflow(runId: string): Promise<void>
  /**
   * The payload is stored as given and validated on replay inside the workflow
   * body, so an invalid one re-closes the gate rather than failing the run.
   *
   * A no is a decision like a yes: the workflow reads it from `decision.data`
   * and branches, so there is no separate decline call. `reason` is the exact
   * string given to `workflow.approval`. The session is judged against the
   * gate's `approvers` and `approverScope`. The `owner` and `not-initiator`
   * policies compare it with the recorded run owner; there is no other owner
   * check outside the gate's policy. Application code may call this with no
   * session; a generated route never does.
   *
   */
  approveStep(
    runId: string,
    reason: string,
    decision: unknown,
    session?: CoreUserSession
  ): Promise<void>
  startWorkflow<I>(
    name: string,
    input: I,
    wire: WorkflowRunWire,
    rpcService: any,
    options?: { inline?: boolean; startNode?: string }
  ): Promise<{ runId: string }>
  /** `pollIntervalMs` is a CEILING on the wait between reads, not a cadence. */
  runToCompletion<I>(
    name: string,
    input: I,
    rpcService: any,
    options?: { pollIntervalMs?: number; wire?: WorkflowRunWire }
  ): Promise<unknown>
  runWorkflowJob(runId: string, rpcService: any): Promise<void>
  orchestrateWorkflow(
    runId: string,
    rpcService: any,
    options?: WorkflowOrchestrationOptions
  ): Promise<void>
  executeWorkflowSleepCompleted(runId: string, stepId: string): Promise<void>

  insertStepState(
    runId: string,
    stepName: string,
    rpcName: string,
    data: any,
    stepOptions?: { retries?: number; retryDelay?: string | number }
  ): Promise<StepState>
  getStepState(runId: string, stepName: string): Promise<StepState>
  setStepRunning(stepId: string): Promise<void>
  setStepScheduled(stepId: string): Promise<void>
  setStepResult(stepId: string, result: any): Promise<void>
  /** Resolves `false` when the step is no longer in flight. */
  setStepChildRunId(stepId: string, childRunId: string): Promise<boolean>
  setStepError(stepId: string, error: Error): Promise<void>
  createRetryAttempt(
    stepId: string,
    status: 'pending' | 'running'
  ): Promise<StepState>

  executeWorkflowStep(
    runId: string,
    stepName: string,
    rpcName: string | null,
    data: any,
    rpcService: any
  ): Promise<void>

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
  getWorkflowVersion(
    name: string,
    graphHash: string
  ): Promise<{ graph: any; source: string } | null>
}
