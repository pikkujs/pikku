import { resolveNamedInstance } from '../rpc/rpc-runner.js'
import { runPikkuFuncWithBody } from '../../function/function-runner.js'
import { PikkuMissingMetaError } from '../../errors/errors.js'
import { RUN_ENDED } from './graph/graph-walker.js'
import {
  type WireWorkflows,
  WORKFLOW_FIELDS,
  workflowForApp,
} from '../addon/addon-workflow.js'
import { runCompiledWorkflow } from './graph/workflow-interpreter.js'
import { runTraceWire } from './workflow-run-trace.js'
import { resolveRunSession } from './workflow-graph-session.js'
import {
  getCreateWireServices,
  getSingletonServices,
} from '../../pikku-state.js'
import type { SerializedError } from '../../errors/serialized-error.js'
import type { PikkuRawWire } from '../../types/core.types.js'
import type {
  RunLifecycleContext,
  WorkflowRunExtension,
} from './workflow-run-engine.types.js'
import {
  WorkflowAsyncException,
  WorkflowCancelledException,
  WorkflowDispatchException,
  WorkflowSuspendedException,
} from './workflow-errors.js'
import type {
  PikkuWorkflowWire,
  WorkflowRun,
  WorkflowRuntimeMeta,
  WorkflowStatus,
} from './workflow.types.js'

export interface RunPassDeps {
  workflowWire: (addonNamespace: string | null) => PikkuWorkflowWire
  extension: WorkflowRunExtension | undefined
  updateRunStatus: (
    status: WorkflowStatus,
    output?: unknown,
    error?: SerializedError
  ) => Promise<void>
  /** The run's status if something has ended it, finishing any unwind that waited on this pass. */
  settleIfStopped: () => Promise<WorkflowStatus | undefined>
  onChildCompleted: (result: unknown) => Promise<void>
  onChildFailed: (error: Error) => Promise<void>
  failOrUnwind: (error: Error) => Promise<'unwinding' | 'finished' | 'failed'>
}

const runsFromGraph = (workflowMeta: WorkflowRuntimeMeta) =>
  (workflowMeta?.source === 'dsl' || workflowMeta?.source === 'scenario') &&
  !!workflowMeta.nodes

/** What a pass runs once its wire is built: the workflow's body, or a graph's walker. */
export type PassBody = (wire: PikkuRawWire) => Promise<unknown>

/**
 * The body of a DSL workflow or scenario: its compiled graph, run by the
 * interpreter under the workflow function's own middleware and permissions. A
 * workflow with no compiled graph has nothing to run, and fails here.
 */
export const dslPassBody =
  (
    run: WorkflowRun,
    workflowMeta: WorkflowRuntimeMeta,
    pkgName: string | null
  ): PassBody =>
  async (wire) => {
    if (!runsFromGraph(workflowMeta)) {
      throw new PikkuMissingMetaError(
        `Workflow '${workflowMeta.name}' has no compiled graph, so it cannot run: a workflow runs only from its compiled graph. Regenerate it with \`pikku\`; if it is still declared with pikkuWorkflowComplexFunc, rewrite it (see docs/MIGRATION.md).`
      )
    }
    return runPikkuFuncWithBody(
      (_services, data, funcWire) =>
        runCompiledWorkflow(
          workflowMeta,
          data,
          workflowForApp(funcWire.workflow),
          pkgName
        ),
      'workflow',
      workflowMeta.name,
      workflowMeta.pikkuFuncId,
      {
        singletonServices: getSingletonServices()!,
        wire,
        createWireServices: getCreateWireServices(),
        data: () => run.input,
        packageName: pkgName ?? undefined,
        addonInstance: resolveNamedInstance(run.workflow),
      }
    )
  }

/**
 * One pass over a run: builds its wire, runs `body`, and settles how it ended.
 * A graph has no function behind it, so it passes no `workflow` and no
 * extension hooks run.
 */
export const runWorkflowPass = async (
  deps: RunPassDeps,
  run: WorkflowRun,
  workflowMeta: WorkflowRuntimeMeta,
  workflow: RunLifecycleContext['workflow'] | undefined,
  pkgName: string | null,
  body: PassBody
): Promise<void> => {
  const runId = run.id
  const addonNs = run.workflow.includes(':')
    ? run.workflow.substring(0, run.workflow.indexOf(':'))
    : null
  const workflowWire = deps.workflowWire(addonNs)
  workflowWire.pikkuUserId = run.wire?.pikkuUserId
  const wire: PikkuRawWire = {
    ...runTraceWire(run.wire?.traceparent),
    workflow: workflowWire,
    pikkuUserId: run.wire?.pikkuUserId,
  }
  const extension = workflow ? deps.extension : undefined
  extension?.decorateRunWire(wire, {
    runId,
    workflowMeta,
    workflowWire,
  })

  const lifecycle: RunLifecycleContext | undefined = workflow && {
    runId,
    run,
    workflowMeta,
    workflow,
    wire,
    packageName: pkgName,
  }

  let outcome: 'completed' | 'failed' | 'interrupted' = 'completed'
  let failure: any
  try {
    if (workflow && run.wire?.pikkuUserId) {
      const session = await resolveRunSession(run.wire, workflowMeta)
      if (session) wire.session = session
    }
    if (extension && lifecycle) await extension.onBeforeRunFunc(lifecycle)

    const result = await body(wire)
    if (result === RUN_ENDED) return

    // The run has been in the hands of its steps, and an inline one never went
    // back through the queue, so what it was told is only known by rereading.
    if (await deps.settleIfStopped()) {
      throw new WorkflowCancelledException(runId)
    }
    await deps.updateRunStatus('completed', result)
    await deps.onChildCompleted(result)
  } catch (error: any) {
    failure = error

    if (
      error instanceof WorkflowAsyncException ||
      error instanceof WorkflowDispatchException
    ) {
      outcome = 'interrupted'
      throw error
    }

    if (error instanceof WorkflowCancelledException) {
      outcome = 'failed'
      const stopped = await deps.settleIfStopped()
      if (!stopped) {
        await deps.updateRunStatus('cancelled', undefined, {
          message: error.message || 'Workflow cancelled',
          stack: '',
          code: 'WORKFLOW_CANCELLED',
        })
      }
      // An unwind tells the parent itself, when it finishes.
      if (!stopped || stopped === 'cancelled') await deps.onChildFailed(error)
      throw error
    }

    if (error instanceof WorkflowSuspendedException) {
      outcome = 'interrupted'
      if (!(await deps.settleIfStopped())) {
        await deps.updateRunStatus('suspended', undefined, {
          message: error.message || 'Workflow suspended',
          stack: '',
          code: error.code ?? 'WORKFLOW_SUSPENDED',
        })
      }
      throw error
    }

    outcome = 'failed'
    if (await deps.settleIfStopped()) throw error
    if ((await deps.failOrUnwind(error)) === 'unwinding') return
    throw error
  } finally {
    if (extension && lifecycle) {
      // The body may have left an addon's limited workflow on the run's wire.
      const hookWire: PikkuRawWire & WireWorkflows = Object.defineProperties(
        {},
        Object.getOwnPropertyDescriptors(wire)
      )
      for (const field of WORKFLOW_FIELDS) {
        const limited = hookWire[field]
        if (limited) hookWire[field] = workflowForApp(limited)
      }
      await extension.onAfterRunFunc(
        { ...lifecycle, wire: hookWire },
        outcome,
        failure
      )
    }
  }
}
