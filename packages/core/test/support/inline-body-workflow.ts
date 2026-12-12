import { pikkuState } from '../../src/pikku-state.js'
import { addWorkflow } from '../../src/wirings/workflow/dsl/workflow-runner.js'
import type { PikkuWorkflowService } from '../../src/wirings/workflow/pikku-workflow-service.js'
import type { WorkflowRunExtension } from '../../src/wirings/workflow/workflow-run-engine.types.js'
import type { WorkflowStepOptions } from '../../src/wirings/workflow/workflow.types.js'

/**
 * The engine's inline step still exists: a run extension is handed
 * `inlineStep`, and `workflow.milestone` and a harness run use it. A workflow's
 * own wire no longer takes a closure, so a test of the inline step gives its
 * body what a harness host gives `runHarness`: a wire whose `do` records a
 * closure as an inline step, run from a one-node graph that calls `runInlineBody`
 * on the run's wire. `wire` is the raw wire the run's function was started on.
 */
export type InlineWire = {
  do: <T>(
    stepName: string,
    fn: () => Promise<T> | T,
    options?: WorkflowStepOptions
  ) => Promise<T>
  getRun: () => Promise<any>
}
export type InlineBody = (
  workflow: InlineWire,
  input: any,
  wire: any
) => Promise<any>

const bodies = new Map<string, InlineBody>()
const installed = new WeakSet<PikkuWorkflowService>()
const nothing = async () => {}

const install = (service: PikkuWorkflowService): void => {
  if (installed.has(service)) return
  installed.add(service)
  const runWires = new Map<string, any>()
  service.addRunExtension((engine): WorkflowRunExtension => ({
    attachRunContext: nothing,
    detachRunContext: () => {},
    decorateRunWire: (wire, context) => {
      runWires.set(context.runId, wire)
    },
    decorateWorkflowWire: (workflowWire: any, context) => {
      if (!context.workflowMeta?.wireMethods?.includes('runInlineBody')) return
      workflowWire.runInlineBody = async () => {
        const run = await workflowWire.getRun()
        const inline: InlineWire = {
          getRun: workflowWire.getRun,
          do: (stepName, fn, options) => {
            engine.verifyStepName(stepName)
            return engine.inlineStep(context.runId, stepName, fn, options)
          },
        }
        return bodies.get(context.name)!(
          inline,
          run.input,
          runWires.get(context.runId)
        )
      }
      return { methods: ['runInlineBody'] }
    },
    onBeforeRunFunc: nothing,
    onAfterRunFunc: nothing,
  }))
}

/** Registers a workflow whose body takes inline steps, as a harness run does. */
export const defineInlineBodyWorkflow = (
  service: PikkuWorkflowService,
  name: string,
  body: InlineBody
): void => {
  install(service)
  bodies.set(name, body)
  pikkuState(null, 'workflows', 'meta')[name] = {
    name,
    pikkuFuncId: name,
    source: 'dsl',
    graphHash: `${name}-hash`,
    wireMethods: ['runInlineBody'],
    entryNodeIds: ['run'],
    nodes: {
      run: {
        nodeId: 'run',
        flow: 'wireCall',
        method: 'runInlineBody',
        args: [],
        outputVar: 'result',
        next: 'out',
      },
      out: { nodeId: 'out', flow: 'return', outputExpr: ['step', 'result'] },
    },
  } as never
  pikkuState(null, 'function', 'meta')[name] ??= {
    name,
    sessionless: true,
    permissions: [],
  } as never
  addWorkflow(name, { func: async () => undefined } as never)
}
