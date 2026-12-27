import type {
  GraphMoment,
  GraphRelationKey,
  GraphService,
  TemporalGraphStore,
} from './graph-service.js'

/** An identity in a graph. The application owns the referenced object. */
export type GraphNode<Type extends string = string> = {
  /** The endpoint type declared by a relationship. */
  readonly type: Type
  /** The application's identifier for this object in the current scope. */
  readonly id: string
}

export type GraphRelations = Record<
  string,
  { readonly from: string; readonly to: string }
>

type Traversal<From extends string, To extends string> = {
  /** Defaults to one hop. Only a relation within one node type can repeat. */
  depth?: [From, To] extends [To, From] ? number : 1
}

/** The reads of one relationship. */
export interface GraphView<From extends string, To extends string> {
  /** Tests for a direct edge, even if a longer path exists. */
  has(from: GraphNode<From>, to: GraphNode<To>): Promise<boolean>
  /** Distinct targets reachable from the source, in no guaranteed order. */
  outgoing(
    from: GraphNode<From>,
    options?: Traversal<From, To>
  ): Promise<GraphNode<To>[]>
  /** Distinct sources that reach the target, in no guaranteed order. */
  incoming(
    to: GraphNode<To>,
    options?: Traversal<From, To>
  ): Promise<GraphNode<From>[]>
}

export interface GraphRelation<
  From extends string,
  To extends string,
> extends GraphView<From, To> {
  /** Adds the directed edge. Returns false if it already existed. */
  connect(from: GraphNode<From>, to: GraphNode<To>): Promise<boolean>
  /** Removes the directed edge. Returns false if it was absent. */
  disconnect(from: GraphNode<From>, to: GraphNode<To>): Promise<boolean>
}

export type GraphWriteOptions = {
  /** When the change takes effect, in epoch milliseconds. Defaults to now. */
  at?: number
}

export type GraphReadOptions = {
  /** Answer with only what had been recorded by then, in epoch milliseconds. */
  knownAt?: number
}

/**
 * A relationship of a temporal graph. Its own reads answer "in effect now, with
 * everything known"; `at` reads another moment. History never authorizes
 * anything: check the caller's permission today, then read the past.
 */
export interface TemporalGraphRelation<
  From extends string,
  To extends string,
> extends GraphView<From, To> {
  /** Records the edge as in effect from `at`. Returns false if nothing was recorded. */
  connect(
    from: GraphNode<From>,
    to: GraphNode<To>,
    options?: GraphWriteOptions
  ): Promise<boolean>
  /** Records the edge as ended from `at`. Earlier history stays readable. */
  disconnect(
    from: GraphNode<From>,
    to: GraphNode<To>,
    options?: GraphWriteOptions
  ): Promise<boolean>
  /** A read-only view of the edges in effect at `validAt`, in epoch milliseconds. */
  at(validAt: number, options?: GraphReadOptions): GraphView<From, To>
}

export type Graph<
  R extends GraphRelations,
  Temporal extends boolean = false,
> = {
  readonly [K in keyof R]: [Temporal] extends [true]
    ? TemporalGraphRelation<R[K]['from'], R[K]['to']>
    : GraphRelation<R[K]['from'], R[K]['to']>
}

/**
 * Removing a node from the history of a temporal graph. It matches the node's
 * type and ID in every relation the scope has records of, also ones since
 * renamed or removed from the definition.
 */
export interface GraphNodeRemoval<Type extends string> {
  /**
   * For a person: replaces the ID with a new random one that is not returned,
   * keeping every record. The pattern of links stays and can still point to
   * them. Returns whether anything was found.
   */
  anonymise(scope: string, node: GraphNode<Type>): Promise<boolean>
  /**
   * For what should never have been there, such as test data or a bad import:
   * deletes every record to or from the node. Returns whether anything was
   * found.
   */
  erase(scope: string, node: GraphNode<Type>): Promise<boolean>
}

export type GraphDefinition<
  R extends GraphRelations,
  Temporal extends boolean = boolean,
> = {
  /** Stable namespace shared by all bindings of this graph. */
  readonly name: string
  /** What this graph represents for callers. */
  readonly description?: string
  /**
   * Keep the history of every edge, so it can be asked what was in effect, and
   * what was known, at a moment. History starts empty: it is stored apart from
   * the edges of a graph without this.
   */
  readonly temporal?: Temporal
  /** Each key names a directed relation with from and to node types. */
  readonly relations: R
}

const nonEmpty = (value: string, field: string) => {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError(`Graph ${field} must be a non-empty string`)
  }
  return value
}

const endpoint = (node: GraphNode, type: string) => {
  if (node?.type !== type)
    throw new TypeError(`Expected a '${type}' graph node`)
  return nonEmpty(node.id, 'node id')
}

const instant = (value: number, field: string) => {
  if (!Number.isSafeInteger(value)) {
    throw new TypeError(`Graph ${field} must be epoch milliseconds`)
  }
  return value
}

const reader = (
  key: GraphRelationKey,
  has: (from: string, to: string) => Promise<boolean>,
  walk: (
    direction: 'outgoing' | 'incoming',
    id: string,
    depth: number
  ) => Promise<string[]>
): GraphView<string, string> => {
  const related =
    (direction: 'outgoing' | 'incoming', start: string, end: string) =>
    async (node: GraphNode, { depth = 1 } = {}) => {
      const id = endpoint(node, start)
      if (
        !Number.isSafeInteger(depth) ||
        depth < 1 ||
        (depth > 1 && start !== end)
      ) {
        throw new RangeError(`Invalid traversal depth for '${key.relation}'`)
      }
      const ids = await walk(direction, id, depth)
      return ids.map((id) => ({ type: end, id }))
    }

  return {
    has: async (from, to) =>
      has(endpoint(from, key.from), endpoint(to, key.to)),
    outgoing: related('outgoing', key.from, key.to),
    incoming: related('incoming', key.to, key.from),
  }
}

const bindRelation = (
  service: GraphService,
  key: GraphRelationKey
): GraphRelation<string, string> => {
  const edge =
    (method: 'connect' | 'disconnect') =>
    async (from: GraphNode, to: GraphNode) =>
      service[method](key, endpoint(from, key.from), endpoint(to, key.to))

  return {
    connect: edge('connect'),
    disconnect: edge('disconnect'),
    ...reader(
      key,
      (from, to) => service.has(key, from, to),
      (direction, id, depth) => service.related(key, direction, id, depth)
    ),
  }
}

const bindTemporalRelation = (
  store: TemporalGraphStore,
  key: GraphRelationKey
): TemporalGraphRelation<string, string> => {
  const view = (moment: GraphMoment) =>
    reader(
      key,
      (from, to) => store.has(key, from, to, moment),
      (direction, id, depth) => store.related(key, direction, id, depth, moment)
    )

  const edge =
    (method: 'connect' | 'disconnect') =>
    async (from: GraphNode, to: GraphNode, { at }: GraphWriteOptions = {}) =>
      store[method](
        key,
        endpoint(from, key.from),
        endpoint(to, key.to),
        at === undefined ? undefined : instant(at, 'at')
      )

  return {
    connect: edge('connect'),
    disconnect: edge('disconnect'),
    ...view({}),
    at(validAt, { knownAt } = {}) {
      return view({
        validAt: instant(validAt, 'validAt'),
        ...(knownAt !== undefined && {
          knownAt: instant(knownAt, 'knownAt'),
        }),
      })
    },
  }
}

/**
 * Declare named, directed relationships once. Bind them to the injected graph
 * service and an authorized scope to read or change edges.
 *
 * @example snippet: graphRelations
 */
export const defineGraph = <
  const R extends GraphRelations,
  const Temporal extends boolean = false,
>(
  definition: GraphDefinition<R, Temporal>
) => {
  const name = nonEmpty(definition.name, 'name')
  const types = new Set<string>()
  const entries = Object.entries(definition.relations).map(
    ([relation, endpoints]) => {
      const { from, to } = endpoints
      nonEmpty(relation, 'relation')
      types.add(nonEmpty(from, 'from'))
      types.add(nonEmpty(to, 'to'))
      return [relation, Object.freeze({ ...endpoints })] as const
    }
  )

  const history = (service: GraphService) => {
    if (!definition.temporal) return undefined
    if (!service.temporal) {
      throw new Error(
        `Graph '${name}' is temporal, but its graph service has no temporal store`
      )
    }
    return service.temporal
  }

  const graph = {
    name,
    description: definition.description,
    relations: Object.freeze(Object.fromEntries(entries)) as R,
    /** Reference an existing object without storing its data. */
    node<Type extends R[keyof R]['from' | 'to']>(
      type: Type,
      id: string
    ): GraphNode<Type> {
      if (!types.has(type))
        throw new TypeError(`Unknown node type '${type}' in graph '${name}'`)
      return { type, id: nonEmpty(id, 'node id') }
    },
    /** Bind all relations to a host provider and a trusted scope. */
    use(service: GraphService, scope: string): Graph<R, Temporal> {
      nonEmpty(scope, 'scope')
      const store = history(service)
      return Object.fromEntries(
        entries.map(([relation, endpoints]) => {
          const key = Object.freeze({
            graph: name,
            scope,
            relation,
            from: endpoints.from,
            to: endpoints.to,
          })
          return [
            relation,
            store
              ? bindTemporalRelation(store, key)
              : bindRelation(service, key),
          ]
        })
      ) as Graph<R, Temporal>
    },
  }

  type NodeType = R[keyof R]['from' | 'to']

  const removal = (store: TemporalGraphStore): GraphNodeRemoval<NodeType> => {
    const remove =
      (method: 'anonymise' | 'erase') =>
      async (scope: string, node: GraphNode<NodeType>) => {
        nonEmpty(scope, 'scope')
        const { type, id } = graph.node(node?.type, node?.id)
        return store[method]({ graph: name, scope, type }, id)
      }
    return { anonymise: remove('anonymise'), erase: remove('erase') }
  }

  return {
    ...graph,
    /** Bind the provider once. The caller supplies an authorized scope on each use. */
    bind(service: GraphService) {
      const store = history(service)
      return {
        node: graph.node,
        scope: (scope: string) => graph.use(service, scope),
        ...(store && removal(store)),
      } as {
        node: typeof graph.node
        scope: (scope: string) => Graph<R, Temporal>
      } & ([Temporal] extends [true] ? GraphNodeRemoval<NodeType> : unknown)
    },
  }
}
