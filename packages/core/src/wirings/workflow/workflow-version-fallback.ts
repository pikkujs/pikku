import type { PikkuRPC } from '../rpc/rpc-types.js'
import { runFromMeta } from './graph/graph-runner.js'
import { throwIfLeaseLost } from './workflow-lost-lease.js'
import type { PikkuWorkflowService } from './pikku-workflow-service.js'
import type { WorkflowRun } from './workflow.types.js'

/**
 * Resume a run whose workflow changed since it started. A graph workflow
 * resumes from the version it started on; a complex one, whose inline steps
 * cannot be replayed against a different definition, fails.
 */
export const runVersionMismatchFallback = async (
  service: PikkuWorkflowService,
  run: WorkflowRun,
  currentMeta: { source: string },
  rpcService: PikkuRPC,
  leaseLost?: AbortSignal
): Promise<void> => {
  // What can be resumed depends on the version the run started on, not on what
  // the workflow has since become. The current source only stands in when that
  // version was never stored.
  const version = await service.getWorkflowVersion(run.workflow, run.graphHash!)
  const source = version?.source ?? currentMeta.source

  throwIfLeaseLost(leaseLost)

  const fail = (code: string, message: string) =>
    service.failOrUnwind(
      run,
      Object.assign(new Error(message), { stack: '', code }),
      rpcService,
      true,
      leaseLost
    )

  if (source === 'complex') {
    await fail(
      'VERSION_CONFLICT',
      `Workflow '${run.workflow}' definition changed. Complex workflows with inline steps cannot be migrated.`
    )
    return
  }

  if (!version) {
    await fail(
      'VERSION_NOT_FOUND',
      `Workflow '${run.workflow}' version '${run.graphHash}' not found. Cannot resume with changed definition.`
    )
    return
  }

  await runFromMeta(service, run.id, version.graph, rpcService, leaseLost)
}
