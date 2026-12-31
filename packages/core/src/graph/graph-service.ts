/** The full namespace of one directed relationship. IDs are local to it. */
export type GraphRelationKey = {
  readonly graph: string
  readonly scope: string
  readonly relation: string
  readonly from: string
  readonly to: string
}

/** Every node of one type in one scope of a graph, whatever its relations. */
export type GraphNodeKey = {
  readonly graph: string
  readonly scope: string
  readonly type: string
}

/** An instant to read history at. Every time is in epoch milliseconds. */
export type GraphMoment = {
  /** When the edge was in effect. Omitted means now, on the provider's clock. */
  readonly validAt?: number
  /** Ignore records appended after this. Omitted means every record. */
  readonly knownAt?: number
}

/** One edge, from its source to its target. */
export type GraphEdge = {
  readonly from: string
  readonly to: string
}

/** An edge of a temporal graph that is in effect at the moment asked about. */
export type TemporalGraphEdge = GraphEdge & {
  /** The `validAt` of the record that says so. */
  readonly since: number
}

/** A page of a listing, in one fixed order the provider chooses. */
export type GraphPage<Key> = {
  /** The last item of the page before. */
  readonly after?: Key
  readonly limit: number
}

/**
 * What a provider holds, for tools that look after an app's data. It crosses
 * every scope, so only hand its answers to someone allowed to see them all.
 */
export interface GraphCatalog {
  /**
   * Every relation and scope with an edge, whether or not a definition still
   * names it. Relations of one graph and scope stay together.
   */
  relations(page: GraphPage<GraphRelationKey>): Promise<GraphRelationKey[]>
  /** The edges of one relation. */
  edges(key: GraphRelationKey, page: GraphPage<GraphEdge>): Promise<GraphEdge[]>
}

/** As {@link GraphCatalog}, over history. */
export interface TemporalGraphCatalog {
  /** Every relation and scope with a record, also when all its edges ended. */
  relations(page: GraphPage<GraphRelationKey>): Promise<GraphRelationKey[]>
  /** The edges in effect at the moment. */
  edges(
    key: GraphRelationKey,
    page: GraphPage<GraphEdge>,
    moment: GraphMoment
  ): Promise<TemporalGraphEdge[]>
}

/**
 * History of directed edges, appended to by every write. A record says that from
 * `validAt` the edge is connected or not, and when that was recorded. The state
 * at a moment is the record with the greatest `validAt` at or before it, among those recorded
 * by `knownAt`. Records sharing a `validAt` are ordered by their record time.
 * Writes never change or remove a record. Only `anonymise` and `erase` do.
 *
 * With no `validAt` the moment is now, on the provider's clock: a record counts
 * if `validAt` is at or before the clock, or had already come by the clock that
 * wrote it, which the provider stores with the record. A clock that steps back
 * or lags another writer's therefore hides nothing written as current or past.
 *
 * The provider owns the clock: callers cannot choose a record time, and record
 * times rise strictly for each edge. A write with `at` appends unless the last
 * record at that instant already says the same. A write without `at` appends
 * only if it changes the state now, and takes effect at the clock's time or at
 * the `validAt` of the record it changes, whichever is later. Each returns true
 * only when it appended a record, also when identical writes race.
 */
export interface TemporalGraphStore {
  /** Absent when the provider cannot say what it holds. */
  readonly catalog?: TemporalGraphCatalog
  connect(
    key: GraphRelationKey,
    from: string,
    to: string,
    at?: number
  ): Promise<boolean>
  disconnect(
    key: GraphRelationKey,
    from: string,
    to: string,
    at?: number
  ): Promise<boolean>
  /** Whether the edge was in effect at the moment. */
  has(
    key: GraphRelationKey,
    from: string,
    to: string,
    moment: GraphMoment
  ): Promise<boolean>
  /**
   * As {@link GraphService.related}, following only edges in effect at the
   * moment. Every hop is judged at that same moment over the same records.
   */
  related(
    key: GraphRelationKey,
    direction: 'outgoing' | 'incoming',
    id: string,
    depth: number,
    moment: GraphMoment
  ): Promise<string[]>
  /**
   * Replace the node's ID with one new random ID in every record to or from it,
   * whatever the relation, and change nothing else. Applies completely or not
   * at all. Returns whether any record was found, never the new ID.
   */
  anonymise(key: GraphNodeKey, id: string): Promise<boolean>
  /**
   * Delete every record to or from the node, whatever the relation. Applies
   * completely or not at all. Returns whether any record was found.
   */
  erase(key: GraphNodeKey, id: string): Promise<boolean>
}

/**
 * Storage contract for a graph provider. Treat names, scopes and IDs as opaque
 * values. Each mutation atomically updates both directions of the same edge.
 */
export interface GraphService {
  /**
   * History for graphs declared `temporal`, stored apart from the edges below.
   * A provider without it refuses to bind such a graph.
   */
  readonly temporal?: TemporalGraphStore
  /** Absent when the provider cannot say what it holds. */
  readonly catalog?: GraphCatalog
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
