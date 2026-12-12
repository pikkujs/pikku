import { pikkuState } from '@pikku/core/state'
import {
  addWorkflow,
  type PikkuWorkflowService,
  type WorkflowRunExtension,
} from '@pikku/core/workflow'
import type { HarnessWorkflowWire } from '../../src/engine/engine.js'
import {
  harnessRunExtension,
  type HarnessRunRequest,
  type HarnessRunSetup,
} from '../../src/engine/host.js'

/**
 * A harness run is a workflow whose graph is one `wireCall` to `runHarness`, a
 * wire method a run extension provides. The extension hands it a wire whose
 * `do` takes a closure and records it as an inline step of the run: the one
 * thing a workflow's own wire no longer does. This is that host, for tests.
 */
type Body = (workflow: HarnessWorkflowWire, input: any) => Promise<any>

const bodies = new Map<string, Body>()
const nothing = async () => {}
const hosted = new WeakSet<PikkuWorkflowService>()

/** Gives every workflow wire of the service a `runBody` method, running the registered harness body. */
const hostHarnessRuns = (service: PikkuWorkflowService) => {
  if (hosted.has(service)) return
  hosted.add(service)
  service.addRunExtension((engine) => {
    const extension = {
      attachRunContext: nothing,
      detachRunContext: () => {},
      decorateRunWire: () => {},
      decorateWorkflowWire: (workflowWire: any, context: any) => {
        workflowWire.runBody = async () => {
          const run = await workflowWire.getRun()
          const harnessWire: HarnessWorkflowWire = {
            getRun: workflowWire.getRun,
            approval: workflowWire.approval,
            do: async (stepName, fn, options) => {
              engine.verifyStepName(stepName)
              return engine.inlineStep(context.runId, stepName, fn, options)
            },
          }
          return bodies.get(context.name)!(harnessWire, run.input)
        }
        return { methods: ['runBody'] }
      },
      onBeforeRunFunc: nothing,
      onAfterRunFunc: nothing,
    }
    return extension as unknown as WorkflowRunExtension
  })
}

/** Registers a workflow whose one node runs `body` against a harness wire. */
export const defineHarnessWorkflow = (
  service: PikkuWorkflowService,
  name: string,
  body: Body
): void => {
  hostHarnessRuns(service)
  bodies.set(name, body)
  pikkuState(null, 'workflows', 'meta')[name] = {
    name,
    pikkuFuncId: name,
    source: 'dsl',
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
  pikkuState(null, 'function', 'meta')[name] = {
    name,
    sessionless: true,
    permissions: [],
  } as never
  addWorkflow(name, { func: async () => undefined } as never)
}

/**
 * A workflow as the compiler writes a `pikkuHarnessWorkflowFunc`: one `wireCall`
 * to `runHarness`, run through the real run extension, which takes what each run
 * needs from `setup`.
 */
export const defineHarnessRunWorkflow = (
  service: PikkuWorkflowService,
  name: string,
  harness: string,
  setup: (request: HarnessRunRequest) => HarnessRunSetup
): void => {
  service.addRunExtension(harnessRunExtension(setup))
  registerHarnessWorkflow(name, harness)
}

/** The graph and registration the compiler gives a `pikkuHarnessWorkflowFunc`, without a host. */
export const registerHarnessWorkflow = (
  name: string,
  harness: string
): void => {
  pikkuState(null, 'workflows', 'meta')[name] = {
    name,
    pikkuFuncId: name,
    source: 'dsl',
    auth: false,
    wireMethods: ['runHarness'],
    nodes: {
      'Run the harness': {
        nodeId: 'Run the harness',
        flow: 'wireCall',
        method: 'runHarness',
        stepName: 'Run the harness',
        args: [harness, ['data']],
        returns: true,
      },
    },
    entryNodeIds: ['Run the harness'],
    graphHash: `${name}-hash`,
  } as never
  pikkuState(null, 'function', 'meta')[name] = {
    name,
    sessionless: true,
    permissions: [],
  } as never
  addWorkflow(name, { func: async () => undefined } as never)
}
