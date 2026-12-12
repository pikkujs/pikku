import { INTERPRETER_FLOWS } from './graph/workflow-interpreter.js'
import type { PikkuWorkflowService } from './pikku-workflow-service.js'
import type { WorkflowRun, WorkflowRuntimeMeta } from './workflow.types.js'

/**
 * The definition a run whose workflow changed since it started resumes on, or
 * undefined when the run was ended instead. A graph or DSL workflow resumes
 * from the version it started on. A run on a graph that calls wire methods or
 * has node kinds the interpreter does not run (a graph written by an older
 * compiler) fails: what those mean is not in the stored version. So does a run
 * whose stored version is of a kind that no longer exists (a complex workflow
 * from before they were removed).
 */
type Graph = { nodes?: Record<string, { flow?: string }> }

const callsWireMethods = (graph?: Graph) =>
  Object.values(graph?.nodes ?? {}).some((node) => node.flow === 'wireCall')

const hasUnknownNodeKinds = (graph?: Graph) =>
  Object.values(graph?.nodes ?? {}).some(
    (node) => node.flow !== undefined && !INTERPRETER_FLOWS.has(node.flow)
  )

export const resolveVersionFallback = async (
  service: PikkuWorkflowService,
  run: WorkflowRun,
  currentMeta: { source: string; nodes?: Graph['nodes'] }
): Promise<WorkflowRuntimeMeta | undefined> => {
  const version = await service.getWorkflowVersion(run.workflow, run.graphHash!)
  const source = version?.source ?? currentMeta.source
  const compiled = (version?.source ?? currentMeta.source) !== 'graph'

  if (source !== 'dsl' && source !== 'graph' && source !== 'scenario') {
    await service.updateRunStatus(run.id, 'failed', undefined, {
      message: `Workflow '${run.workflow}' definition changed, and the run started on a '${source}' version, a kind of workflow that no longer exists. It cannot be migrated.`,
      stack: '',
      code: 'VERSION_CONFLICT',
    })
    return undefined
  }

  if (
    source === 'scenario' ||
    currentMeta.source === 'scenario' ||
    callsWireMethods(currentMeta) ||
    callsWireMethods(version?.graph) ||
    (compiled && hasUnknownNodeKinds(version?.graph))
  ) {
    await service.updateRunStatus(run.id, 'failed', undefined, {
      message: `Workflow '${run.workflow}' definition changed. A run on a graph that calls wire methods, or whose node kinds this version does not run, cannot resume on another version of its definition.`,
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
