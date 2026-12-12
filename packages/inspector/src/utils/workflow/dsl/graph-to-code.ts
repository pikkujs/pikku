import type { SerializedWorkflowGraph } from '../graph/workflow-graph.types.js'
import { deserializeGraphWorkflow } from './deserialize-dsl-workflow.js'
import {
  GraphNotStructuredError,
  graphToDslWorkflow,
  type GraphToDslOptions,
} from './graph-to-dsl.js'

export interface GraphToCodeOptions extends GraphToDslOptions {
  /** Module `pikkuWorkflowGraph` imports from, for the graph form. */
  graphImportPath?: string
}

export interface GraphToCodeResult {
  code: string
  /** `dsl` is a `pikkuWorkflowFunc` or `pikkuScenario`, `graph` a `pikkuWorkflowGraph`. */
  form: 'dsl' | 'graph'
  /** Why the graph form was used instead of the DSL. */
  reason?: string
}

/**
 * Writes a compiled graph back as source: the DSL when the graph has the shape
 * a DSL workflow compiles to, the graph form for a hand-built graph, an n8n
 * import or anything with a join, a back-edge or more than one entry. A node
 * the DSL cannot hold throws rather than being approximated.
 */
export function graphToWorkflowCode(
  graph: SerializedWorkflowGraph,
  options: GraphToCodeOptions = {}
): GraphToCodeResult {
  try {
    return { code: graphToDslWorkflow(graph, options), form: 'dsl' }
  } catch (e) {
    if (!(e instanceof GraphNotStructuredError)) throw e
    return {
      code: deserializeGraphWorkflow(graph, {
        pikkuImportPath: options.graphImportPath,
      }),
      form: 'graph',
      reason: e.message,
    }
  }
}
