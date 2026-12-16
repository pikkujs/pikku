import { pikkuState } from '../../../pikku-state.js'
import { addFunction } from '../../../function/function-runner.js'
import { declareWorkflowOrchestratorQueue } from '../workflow-queue-routing.js'

/** Options for {@link addWorkflow}. */
export type AddWorkflowOptions = {
  /**
   * Route the workflow's orchestrator through its own `wf-orchestrator-<name>`
   * queue instead of the shared one. Needed for a workflow registered at run
   * time, whose meta was not generated with a queue of its own. Only applies to
   * the root package.
   */
  dedicatedQueue?: boolean
}

/**
 * Registers a workflow under its generated name. Called by generated code; an
 * app declares workflows with `pikkuWorkflowFunc` and its relatives instead.
 * Skipped with a warning when no metadata was generated for the name.
 *
 * @internal
 */
export const addWorkflow = (
  workflowName: string,
  workflowFunc: any,
  packageName: string | null = null,
  options: AddWorkflowOptions = {}
) => {
  const meta = pikkuState(packageName, 'workflows', 'meta')
  const workflowMeta = meta[workflowName]
  if (!workflowMeta) {
    console.warn(
      `[pikku] Skipping workflow '${workflowName}' — metadata not found. Consider moving this wiring to its own file.`
    )
    return
  }

  const registrations = pikkuState(packageName, 'workflows', 'registrations')
  registrations.set(workflowName, {
    name: workflowName,
    func: workflowFunc,
  })

  addFunction(workflowMeta.pikkuFuncId, workflowFunc, packageName)

  if (options.dedicatedQueue && packageName === null) {
    declareWorkflowOrchestratorQueue(workflowName)
  }
}
