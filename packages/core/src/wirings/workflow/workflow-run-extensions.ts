import type { WorkflowRunExtension } from './workflow-run-engine.types.js'
import type { WireExtensionDeclaration } from './workflow-wire-extension.js'

/**
 * Several run extensions as one: a service hosts scenarios and harness runs
 * side by side, each extension deciding for itself which workflows it serves.
 * Every hook runs on each extension in the order they were added. The wire
 * methods their declarations name are united, and a method two extensions both
 * declare for one workflow is an error when its wire is built: a graph would
 * not know which to call.
 */
export const composeRunExtensions = (
  extensions: readonly WorkflowRunExtension[]
): WorkflowRunExtension => ({
  attachRunContext: async (runId, workflowMeta, options) => {
    for (const extension of extensions) {
      await extension.attachRunContext(runId, workflowMeta, options)
    }
  },
  detachRunContext: (runId) => {
    for (const extension of extensions) extension.detachRunContext(runId)
  },
  decorateRunWire: (wire, context) => {
    for (const extension of extensions) extension.decorateRunWire(wire, context)
  },
  decorateWorkflowWire: (workflowWire, context) => {
    const methods: string[] = []
    const readable: string[] = []
    let declared = false
    for (const extension of extensions) {
      const declaration = extension.decorateWorkflowWire(workflowWire, context)
      if (!declaration) continue
      declared = true
      for (const method of declaration.methods) {
        if (methods.includes(method)) {
          throw new Error(
            `Two run extensions both declare the wire method '${method}' for workflow '${context.name}'`
          )
        }
        methods.push(method)
      }
      for (const name of declaration.readable ?? []) {
        if (!readable.includes(name)) readable.push(name)
      }
    }
    if (!declared) return
    const merged: WireExtensionDeclaration = { methods }
    if (readable.length > 0) merged.readable = readable
    return merged
  },
  onBeforeRunFunc: async (context) => {
    for (const extension of extensions) await extension.onBeforeRunFunc(context)
  },
  onAfterRunFunc: async (context, outcome, failure) => {
    for (const extension of extensions) {
      await extension.onAfterRunFunc(context, outcome, failure)
    }
  },
})
