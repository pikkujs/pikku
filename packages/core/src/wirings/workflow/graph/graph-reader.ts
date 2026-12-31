import { fanoutInstanceKey } from './graph-plan.js'
import {
  IGNORED_REFS,
  forEachSource,
  resolveForEachItems,
  resolveSerializedInput,
  extractReferencedNodeIds,
} from './graph-input.js'

export interface GraphResultReader {
  /** Per-item source arrays, keyed by fanned node id, for every ready fanout. */
  fanoutItems: Record<string, unknown[]>
  fanoutWidths: Record<string, number>
  /** Reads node results, aggregating a fanned node into its ordered item array. */
  read: (nodeIds: string[]) => Promise<Record<string, any>>
}

export async function createGraphResultReader(
  fetchResults: (keys: string[]) => Promise<Record<string, any>>,
  graphName: string,
  nodes: Record<string, any>,
  triggerInput: any,
  instances: Array<{ stepName: string; status: string }>
): Promise<GraphResultReader> {
  const succeeded = new Set(
    instances.filter((i) => i.status === 'succeeded').map((i) => i.stepName)
  )
  const fanoutItems: Record<string, unknown[]> = {}
  const fanoutWidths: Record<string, number> = {}
  const resultCache = new Map<string, any>()
  const resolving = new Set<string>()

  const readResult = async (nodeId: string): Promise<any> => {
    if (nodeId === 'trigger') return triggerInput
    if (resultCache.has(nodeId)) return resultCache.get(nodeId)
    if (resolving.has(nodeId)) return undefined
    resolving.add(nodeId)
    try {
      let value: any
      if (nodes[nodeId]?.forEach) {
        const items = await readFanoutItems(nodeId)
        if (items === undefined) return undefined
        const keys = items.map((_, index) => fanoutInstanceKey(nodeId, index))
        if (keys.some((key) => !succeeded.has(key))) return undefined
        const fetched = keys.length ? await fetchResults(keys) : {}
        value = keys.map((key) => fetched[key])
      } else {
        if (!succeeded.has(nodeId)) return undefined
        const fetched = await fetchResults([nodeId])
        value = fetched[nodeId]
      }
      resultCache.set(nodeId, value)
      return value
    } finally {
      resolving.delete(nodeId)
    }
  }

  const readFanoutItems = async (
    nodeId: string
  ): Promise<unknown[] | undefined> => {
    if (fanoutItems[nodeId]) return fanoutItems[nodeId]
    const node = nodes[nodeId]
    const source = forEachSource(node)
    if (!source) return undefined
    const sourceValue = await readResult(source.$ref)
    if (sourceValue === undefined) return undefined
    const items = resolveForEachItems(graphName, nodeId, node, {
      [source.$ref]: sourceValue,
    })
    fanoutItems[nodeId] = items
    fanoutWidths[nodeId] = items.length
    return items
  }

  for (const nodeId of Object.keys(nodes)) {
    if (nodes[nodeId]?.forEach) await readFanoutItems(nodeId)
  }

  return {
    fanoutItems,
    fanoutWidths,
    read: async (nodeIds: string[]) => {
      const results: Record<string, any> = {}
      for (const nodeId of nodeIds) {
        const value = await readResult(nodeId)
        if (value !== undefined) results[nodeId] = value
      }
      return results
    },
  }
}

/** A node's input, from the results of the nodes it references and its `$item`. */
export const resolveGraphNodeInput = async (
  reader: GraphResultReader,
  node: { input?: Record<string, unknown> },
  logical: string,
  triggerInput: unknown,
  itemIndex?: number
): Promise<Record<string, any>> => {
  const referencedNodeIds = extractReferencedNodeIds(node.input).filter(
    (id) => !IGNORED_REFS.has(id)
  )
  const nodeResults: Record<string, any> = {
    trigger: triggerInput,
    ...(await reader.read(referencedNodeIds)),
  }
  if (itemIndex !== undefined) {
    nodeResults['$item'] = reader.fanoutItems[logical]?.[itemIndex]
  }
  return resolveSerializedInput(node.input, nodeResults)
}
