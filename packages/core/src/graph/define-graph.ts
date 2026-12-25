import type { GraphRelationKey, GraphService } from './graph-service.js'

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

export interface GraphRelation<From extends string, To extends string> {
  /** Adds the directed edge. Returns false if it already existed. */
  connect(from: GraphNode<From>, to: GraphNode<To>): Promise<boolean>
  /** Removes the directed edge. Returns false if it was absent. */
  disconnect(from: GraphNode<From>, to: GraphNode<To>): Promise<boolean>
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

export type Graph<R extends GraphRelations> = {
  readonly [K in keyof R]: GraphRelation<R[K]['from'], R[K]['to']>
}

export type GraphDefinition<R extends GraphRelations> = {
  /** Stable namespace shared by all bindings of this graph. */
  readonly name: string
  /** What this graph represents for callers. */
  readonly description?: string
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

const bindRelation = (
  service: GraphService,
  key: GraphRelationKey
): GraphRelation<string, string> => {
  const edge =
    (method: 'connect' | 'disconnect' | 'has') =>
    async (from: GraphNode, to: GraphNode) =>
      service[method](key, endpoint(from, key.from), endpoint(to, key.to))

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
      const ids = await service.related(key, direction, id, depth)
      return ids.map((id) => ({ type: end, id }))
    }

  return {
    connect: edge('connect'),
    disconnect: edge('disconnect'),
    has: edge('has'),
    outgoing: related('outgoing', key.from, key.to),
    incoming: related('incoming', key.to, key.from),
  }
}

/**
 * Declare named, directed relationships once. Bind them to the injected graph
 * service and an authorized scope to read or change edges.
 *
 * @example snippet: graphRelations
 */
export const defineGraph = <const R extends GraphRelations>(
  definition: GraphDefinition<R>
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
    use(service: GraphService, scope: string): Graph<R> {
      nonEmpty(scope, 'scope')
      return Object.fromEntries(
        entries.map(([relation, endpoints]) => [
          relation,
          bindRelation(
            service,
            Object.freeze({
              graph: name,
              scope,
              relation,
              from: endpoints.from,
              to: endpoints.to,
            })
          ),
        ])
      ) as Graph<R>
    },
  }

  return {
    ...graph,
    /** Bind the provider once. The caller supplies an authorized scope on each use. */
    bind(service: GraphService) {
      return {
        node: graph.node,
        scope: (scope: string) => graph.use(service, scope),
      }
    },
  }
}
