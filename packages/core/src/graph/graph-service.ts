/** The full namespace of one directed relationship. IDs are local to it. */
export type GraphRelationKey = {
  readonly graph: string
  readonly scope: string
  readonly relation: string
  readonly from: string
  readonly to: string
}

/**
 * Storage contract for a graph provider. Treat names, scopes and IDs as opaque
 * values. Each mutation atomically updates both directions of the same edge.
 */
export interface GraphService {
  /** Return true only if a new edge was added. */
  connect(key: GraphRelationKey, from: string, to: string): Promise<boolean>
  /** Return true only if an existing edge was removed. */
  disconnect(key: GraphRelationKey, from: string, to: string): Promise<boolean>
  /** Whether this exact directed edge exists. */
  has(key: GraphRelationKey, from: string, to: string): Promise<boolean>
  /**
   * Distinct endpoints reachable in one through depth hops, in any order.
   * Cycles do not add the starting node unless there is a direct self-edge.
   * Depth is one for relations between different types.
   */
  related(
    key: GraphRelationKey,
    direction: 'outgoing' | 'incoming',
    id: string,
    depth: number
  ): Promise<string[]>
}
