import type { PikkuWorkflowService } from './pikku-workflow-service.js'
import type { WorkflowRun, WorkflowRuntimeMeta } from './workflow.types.js'

/**
 * The definition a run whose workflow changed since it started resumes on, or
 * undefined when the run was ended instead. A graph or DSL workflow resumes
 * from the version it started on; a complex one, whose inline steps cannot be
 * replayed against a different definition, fails. So does one whose graph calls
 * wire methods: the pass that resumes a version has no run extension to provide
 * them.
 */
const callsWireMethods = (graph?: {
  nodes?: Record<string, { flow?: string }>
}) => Object.values(graph?.nodes ?? {}).some((node) => node.flow === 'wireCall')

export const resolveVersionFallback = async (
  service: PikkuWorkflowService,
  run: WorkflowRun,
  currentMeta: { source: string; nodes?: Record<string, { flow?: string }> }
): Promise<WorkflowRuntimeMeta | undefined> => {
  const version = await service.getWorkflowVersion(run.workflow, run.graphHash!)
  const source = version?.source ?? currentMeta.source

  if (callsWireMethods(currentMeta) || callsWireMethods(version?.graph)) {
    await service.updateRunStatus(run.id, 'failed', undefined, {
      message: `Workflow '${run.workflow}' definition changed. It calls wire methods its run extension provides, and a run cannot resume on another definition without it.`,
      stack: '',
      code: 'VERSION_CONFLICT',
    })
    return undefined
  }

  if (source === 'complex') {
    await service.updateRunStatus(run.id, 'failed', undefined, {
      message: `Workflow '${run.workflow}' definition changed. Complex workflows with inline steps cannot be migrated.`,
      stack: '',
      code: 'VERSION_CONFLICT',
    })
    return undefined
  }

  if (!version) {
    await service.updateRunStatus(run.id, 'failed', undefined, {
      message: `Workflow '${run.workflow}' version '${run.graphHash}' not found. Cannot resume with changed definition.`,
      stack: '',
      code: 'VERSION_NOT_FOUND',
    })
    return undefined
  }

  if (version.source === 'dsl' && !version.graph?.nodes) {
    await service.updateRunStatus(run.id, 'failed', undefined, {
      message: `Workflow '${run.workflow}' version '${run.graphHash}' has no compiled graph. A workflow that was not compiled cannot be resumed with changed definition.`,
      stack: '',
      code: 'VERSION_CONFLICT',
    })
    return undefined
  }

  return { ...version.graph, source: version.source }
}
