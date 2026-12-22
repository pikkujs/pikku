import { getSingletonServices } from '../../pikku-state.js'
import type { PikkuRPC } from '../rpc/rpc-types.js'
import { QueueJobDiscardedError } from '../queue/queue-runner.js'
import { isRunSettled } from './workflow-constants.js'

/** The job the workflow step-worker queue carries: one step of one run. */
export interface WorkflowStepInput {
  runId: string
  stepName: string
  rpcName: string
  data: unknown
  fromStepName?: string
}

/** The job the workflow orchestrator queue carries: a run to advance. */
export interface PikkuWorkflowOrchestratorInput {
  runId: string
  /** Set on the requeue after a lost run lease, so it is never taken for a duplicate. */
  leaseRetry?: boolean
}

/** The job that wakes a run when a `sleep` step's duration has passed. */
export interface PikkuWorkflowSleeperInput {
  runId: string
  stepId: string
}

export async function pikkuWorkflowWorkerFunc(
  _services: Record<string, unknown>,
  { runId, stepName, rpcName, data }: WorkflowStepInput,
  { rpc }: { rpc: PikkuRPC }
): Promise<void> {
  const services = getSingletonServices()
  if (!services?.workflowService) {
    throw new Error(
      `Workflow service not initialized: cannot execute workflow step for runId ${runId}, stepName ${stepName}`
    )
  }
  await services.workflowService.executeWorkflowStep(
    runId,
    stepName,
    rpcName,
    data,
    rpc
  )
}

export async function pikkuWorkflowOrchestratorFunc(
  _services: Record<string, unknown>,
  { runId, leaseRetry }: PikkuWorkflowOrchestratorInput,
  { rpc }: { rpc: PikkuRPC }
): Promise<void> {
  const services = getSingletonServices()
  if (!services?.workflowService) {
    throw new Error(
      `Workflow service not initialized: cannot orchestrate workflow for runId ${runId}`
    )
  }
  try {
    await (leaseRetry
      ? services.workflowService.orchestrateWorkflow(runId, rpc, {
          leaseRetry: true,
        })
      : services.workflowService.orchestrateWorkflow(runId, rpc))
  } catch (error) {
    const status = (await services.workflowService.getRun(runId))?.status
    if (status && isRunSettled(status)) {
      // The failure is on the run and in the queue runner's log. A redelivery
      // would find the run settled and do nothing, so it must not be retried.
      throw new QueueJobDiscardedError(
        runId,
        `run ${runId} settled as ${status}: ${error instanceof Error ? error.message : String(error)}`
      )
    }
    throw error
  }
}

export async function pikkuWorkflowSleeperFunc(
  _services: Record<string, unknown>,
  { runId, stepId }: PikkuWorkflowSleeperInput
): Promise<void> {
  const services = getSingletonServices()
  if (!services?.workflowService) {
    throw new Error(
      `Workflow service not initialized: cannot execute workflow sleep completed for runId ${runId}, stepId ${stepId}`
    )
  }
  await services.workflowService.executeWorkflowSleepCompleted(runId, stepId)
}
