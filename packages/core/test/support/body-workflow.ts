import { pikkuState } from '../../src/pikku-state.js'
import { addWorkflow } from '../../src/wirings/workflow/dsl/workflow-runner.js'
import { PikkuWorkflowService } from '../../src/wirings/workflow/pikku-workflow-service.js'
import {
  declareWireExtension,
  getWireExtension,
} from '../../src/wirings/workflow/workflow-wire-extension.js'

/**
 * The runtime runs only compiled graphs, so an engine test cannot hand it a
 * TypeScript body. This gives it the nearest thing: a one-node graph whose
 * node is a `wireCall` to `runBody`, a wire method every workflow wire built
 * by a service gains while this module is loaded, and which runs the body
 * against that same wire. Steps are recorded, replayed and retried exactly as
 * the engine does for any graph.
 */
export type Body = (workflow: any, input: any) => Promise<any>

const bodies = new Map<string, Body>()

const proto = PikkuWorkflowService.prototype as any
if (!proto.__bodyRunner) {
  proto.__bodyRunner = true
  const createWorkflowWire = proto.createWorkflowWire
  proto.createWorkflowWire = function (
    this: any,
    name: string,
    ...rest: any[]
  ) {
    const wire = createWorkflowWire.call(this, name, ...rest)
    wire.runBody = async () => {
      const body = bodies.get(name) ?? bodies.get(name.split(':').pop()!)
      if (!body) return undefined
      return body(wire, (await wire.getRun()).input)
    }
    const declared = getWireExtension(wire)
    declareWireExtension(wire, {
      ...declared,
      methods: [...(declared?.methods ?? []), 'runBody'],
    })
    return wire
  }
}

/** The meta of a workflow whose whole graph is one `runBody` call. */
export const bodyWorkflowMeta = (name: string, extra: object = {}) =>
  ({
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
    ...extra,
  }) as never

/** Registers a workflow whose body is TypeScript the test controls. */
export const defineBodyWorkflow = (
  name: string,
  body: Body,
  options: { packageName?: string | null; meta?: object } = {}
): void => {
  const packageName = options.packageName ?? null
  bodies.set(name, body)
  pikkuState(packageName, 'workflows', 'meta')[name] = bodyWorkflowMeta(
    name,
    options.meta
  )
  const functionMeta = pikkuState(packageName, 'function', 'meta')
  functionMeta[name] ??= {
    name,
    pikkuFuncId: name,
    sessionless: true,
    permissions: [],
    inputSchemaName: null,
    outputSchemaName: null,
  } as never
  addWorkflow(name, { func: async () => undefined } as never, packageName)
}
