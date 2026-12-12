import {
  addWorkflow,
  type PikkuWorkflowService,
  type WorkflowRunExtension,
} from '@pikku/core/workflow'
import { pikkuState } from '@pikku/core/state'

/**
 * The runtime runs only compiled graphs, so a conformance suite cannot hand it
 * a TypeScript body. This gives it the nearest thing: a one-node graph whose
 * node is a `wireCall` to `runBody`, a wire method the service's run extension
 * adds, and which runs the body against the run's own workflow wire. Steps are
 * recorded, replayed and retried exactly as the engine does for any graph.
 */
export type Body = (workflow: any, input: any, wire: any) => Promise<any>

const bodies = new Map<string, Body>()
/** The wire each run's function was started on, by run id. */
const runWires = new Map<string, any>()
const INSTALLED = Symbol('bodyRunnerInstalled')

const nothing = async () => {}

/** Gives every workflow wire of the service a `runBody` method, beside any extension it already has. */
const installBodyRunner = (service: PikkuWorkflowService): void => {
  const existing = service.getRunExtension() as any
  if (existing?.[INSTALLED]) return
  service.setRunExtension(() => {
    const extension = {
      [INSTALLED]: true,
      attachRunContext: (...args: any[]) =>
        existing?.attachRunContext(...args) ?? nothing(),
      detachRunContext: (...args: any[]) => existing?.detachRunContext(...args),
      decorateRunWire: (wire: any, context: any) => {
        existing?.decorateRunWire(wire, context)
        runWires.set(context.runId, wire)
      },
      decorateWorkflowWire: (workflowWire: any, context: any) => {
        const inherited = existing?.decorateWorkflowWire(workflowWire, context)
        workflowWire.runBody = async () => {
          const run = await workflowWire.getRun()
          return bodies.get(context.name)!(
            workflowWire,
            run.input,
            runWires.get(context.runId)
          )
        }
        return {
          ...inherited,
          methods: [...(inherited?.methods ?? []), 'runBody'],
        }
      },
      onBeforeRunFunc: (...args: any[]) =>
        existing?.onBeforeRunFunc(...args) ?? nothing(),
      onAfterRunFunc: (...args: any[]) =>
        existing?.onAfterRunFunc(...args) ?? nothing(),
    }
    return extension as unknown as WorkflowRunExtension
  })
}

/** Registers a workflow whose body is TypeScript the suite controls. */
export const defineBodyWorkflow = (
  service: PikkuWorkflowService,
  name: string,
  body: Body,
  options: { source?: 'dsl' | 'scenario'; config?: object } = {}
): void => {
  installBodyRunner(service)
  bodies.set(name, body)
  pikkuState(null, 'workflows', 'meta')[name] = {
    name,
    pikkuFuncId: name,
    source: options.source ?? 'dsl',
    graphHash: `${name}-hash`,
    wireMethods: ['runBody'],
    entryNodeIds: ['run'],
    nodes: {
      run: {
        nodeId: 'run',
        flow: 'wireCall',
        method: 'runBody',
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
  addWorkflow(name, { func: async () => undefined, ...options.config } as never)
}
