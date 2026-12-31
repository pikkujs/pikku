import type {
  GraphCatalog,
  GraphEdge,
  GraphMoment,
  GraphNodeKey,
  GraphPage,
  GraphRelationKey,
  GraphService,
  TemporalGraphCatalog,
  TemporalGraphStore,
} from './graph-service.js'

type Index = Map<string, Set<string>>
type Edges = { outgoing: Index; incoming: Index }

const namespace = ({ graph, scope, relation, from, to }: GraphRelationKey) =>
  JSON.stringify([graph, scope, relation, from, to])

/** The page's items, ordered part by part. Every item has distinct parts. */
const paged = <Key, Item extends Key>(
  items: Item[],
  parts: (key: Key) => string[],
  { after, limit }: GraphPage<Key>
) => {
  const compare = (a: string[], b: string[]) => {
    const i = a.findIndex((part, at) => part !== b[at])
    return i < 0 ? 0 : a[i]! < b[i]! ? -1 : 1
  }
  const start = after && parts(after)
  return items
    .map((item) => ({ item, at: parts(item) }))
    .filter(({ at }) => !start || compare(at, start) > 0)
    .sort((a, b) => compare(a.at, b.at))
    .slice(0, limit)
    .map(({ item }) => item)
}

const pagedRelations = (
  names: Iterable<string>,
  page: GraphPage<GraphRelationKey>
) =>
  paged(
    [...names].map((name): GraphRelationKey => {
      const [graph, scope, relation, from, to] = JSON.parse(name)
      return { graph, scope, relation, from, to }
    }),
    (key) => [key.graph, key.scope, key.relation, key.from, key.to],
    page
  )

const pagedEdges = <Edge extends GraphEdge>(
  edges: Edge[],
  page: GraphPage<GraphEdge>
) => paged(edges, (edge: GraphEdge) => [edge.from, edge.to], page)

const add = (index: Index, source: string, target: string) => {
  const targets = index.get(source)
  if (targets) targets.add(target)
  else index.set(source, new Set([target]))
}

const remove = (index: Index, source: string, target: string) => {
  const targets = index.get(source)
  if (!targets?.delete(target)) return false
  if (targets.size === 0) index.delete(source)
  return true
}

const walk = (
  neighbors: (id: string) => Iterable<string>,
  id: string,
  depth: number
) => {
  const found = new Set(neighbors(id))
  let frontier = [...found]
  for (let hop = 1; hop < depth && frontier.length; hop++) {
    const next: string[] = []
    for (const current of frontier) {
      for (const neighbor of neighbors(current)) {
        if (neighbor === id || found.has(neighbor)) continue
        found.add(neighbor)
        next.push(neighbor)
      }
    }
    frontier = next
  }
  return [...found]
}

/** One change to an edge. An edge keeps its changes in record time order. */
type Change = {
  readonly validAt: number
  readonly recordedAt: number
  readonly connected: boolean
  /** Whether `validAt` had already come when the change was recorded. */
  readonly due: boolean
}
type History = Map<string, Map<string, Change[]>>

/**
 * The change in effect at `validAt`. Without one the moment is now, where a
 * change also counts if it was due when recorded.
 */
const inEffect = (
  changes: readonly Change[],
  now: number,
  { validAt, knownAt = Number.MAX_SAFE_INTEGER }: GraphMoment = {}
) => {
  let latest: Change | undefined
  for (const change of changes) {
    const counts =
      change.validAt <= (validAt ?? now) ||
      (validAt === undefined && change.due)
    if (!counts || change.recordedAt > knownAt) continue
    if (!latest || change.validAt >= latest.validAt) latest = change
  }
  return latest
}

const link = (
  index: History,
  source: string,
  target: string,
  changes: Change[]
) => {
  const targets = index.get(source)
  if (targets) targets.set(target, changes)
  else index.set(source, new Map([[target, changes]]))
}

const changesOf = (index: History, source: string, target: string) => {
  let targets = index.get(source)
  if (!targets) index.set(source, (targets = new Map()))
  let changes = targets.get(target)
  if (!changes) targets.set(target, (changes = []))
  return changes
}

class InMemoryTemporalGraphStore implements TemporalGraphStore {
  private readonly relations = new Map<
    string,
    { outgoing: History; incoming: History }
  >()

  readonly catalog: TemporalGraphCatalog = {
    relations: async (page) =>
      pagedRelations(
        [...this.relations]
          .filter(([, edges]) => edges.outgoing.size)
          .map(([name]) => name),
        page
      ),
    edges: async (key, page, moment) => {
      const now = this.now()
      const index = this.relations.get(namespace(key))?.outgoing ?? new Map()
      const edges = [...(index as History)].flatMap(([from, targets]) =>
        [...targets].flatMap(([to, changes]) => {
          const change = inEffect(changes, now, moment)
          return change?.connected ? [{ from, to, since: change.validAt }] : []
        })
      )
      return pagedEdges(edges, page)
    },
  }

  constructor(private readonly now: () => number) {}

  async connect(key: GraphRelationKey, from: string, to: string, at?: number) {
    return this.record(key, from, to, true, at)
  }

  async disconnect(
    key: GraphRelationKey,
    from: string,
    to: string,
    at?: number
  ) {
    return this.record(key, from, to, false, at)
  }

  async has(
    key: GraphRelationKey,
    from: string,
    to: string,
    moment: GraphMoment
  ) {
    const changes = this.relations
      .get(namespace(key))
      ?.outgoing.get(from)
      ?.get(to)
    return (
      !!changes && (inEffect(changes, this.now(), moment)?.connected ?? false)
    )
  }

  async related(
    key: GraphRelationKey,
    direction: 'outgoing' | 'incoming',
    id: string,
    depth: number,
    moment: GraphMoment
  ) {
    const now = this.now()
    const index = this.relations.get(namespace(key))?.[direction]
    if (!index) return []
    return walk(
      (node) =>
        [...(index.get(node) ?? [])]
          .filter(([, changes]) => inEffect(changes, now, moment)?.connected)
          .map(([neighbor]) => neighbor),
      id,
      depth
    )
  }

  async anonymise(key: GraphNodeKey, id: string) {
    return this.rewrite(key, id, globalThis.crypto.randomUUID())
  }

  async erase(key: GraphNodeKey, id: string) {
    return this.rewrite(key, id)
  }

  /** Rename the node in every edge of it, or drop those edges. */
  private rewrite(
    { graph, scope, type }: GraphNodeKey,
    id: string,
    replacement?: string
  ) {
    let found = false
    for (const [name, edges] of this.relations) {
      const [edgeGraph, edgeScope, , fromType, toType] = JSON.parse(name)
      if (edgeGraph !== graph || edgeScope !== scope) continue
      const next = { outgoing: new Map(), incoming: new Map() }
      for (const [from, targets] of edges.outgoing) {
        for (const [to, changes] of targets) {
          const isFrom = fromType === type && from === id
          const isTo = toType === type && to === id
          if (isFrom || isTo) {
            found = true
            if (replacement === undefined) continue
          }
          const source = isFrom ? replacement! : from
          const target = isTo ? replacement! : to
          link(next.outgoing, source, target, changes)
          link(next.incoming, target, source, changes)
        }
      }
      this.relations.set(name, next)
    }
    return found
  }

  private record(
    key: GraphRelationKey,
    from: string,
    to: string,
    connected: boolean,
    at: number | undefined
  ) {
    const now = this.now()
    const id = namespace(key)
    let edges = this.relations.get(id)
    const changes = edges?.outgoing.get(from)?.get(to) ?? []
    const current = at === undefined ? inEffect(changes, now) : undefined
    const stated =
      at === undefined
        ? (current?.connected ?? false)
        : changes.findLast((change) => change.validAt === at)?.connected
    if (stated === connected) return false
    const last = changes.at(-1)
    const recordedAt = last ? Math.max(now, last.recordedAt + 1) : now
    if (!Number.isSafeInteger(recordedAt)) {
      throw new RangeError('Graph record time is outside the safe integers')
    }
    if (!edges) {
      edges = { outgoing: new Map(), incoming: new Map() }
      this.relations.set(id, edges)
    }
    const outgoing = changesOf(edges.outgoing, from, to)
    outgoing.push({
      // Never before the change it replaces, which a clock behind could be.
      validAt: at ?? Math.max(now, current?.validAt ?? now),
      due: at === undefined || at <= now,
      recordedAt,
      connected,
    })
    // Both directions share one list, so they cannot disagree.
    link(edges.incoming, to, from, outgoing)
    return true
  }
}

/** Process-local graph storage for development and tests. */
export class InMemoryGraphService implements GraphService {
  private readonly relations = new Map<string, Edges>()
  readonly temporal: TemporalGraphStore

  readonly catalog: GraphCatalog = {
    relations: async (page) => pagedRelations(this.relations.keys(), page),
    edges: async (key, page) => {
      const index = this.relations.get(namespace(key))?.outgoing ?? new Map()
      const edges = [...(index as Index)].flatMap(([from, targets]) =>
        [...targets].map((to) => ({ from, to }))
      )
      return pagedEdges(edges, page)
    },
  }

  constructor({ now = Date.now }: { now?: () => number } = {}) {
    this.temporal = new InMemoryTemporalGraphStore(now)
  }

  async connect(key: GraphRelationKey, from: string, to: string) {
    const id = namespace(key)
    let edges = this.relations.get(id)
    if (!edges) {
      edges = { outgoing: new Map(), incoming: new Map() }
      this.relations.set(id, edges)
    }
    if (edges.outgoing.get(from)?.has(to)) return false
    add(edges.outgoing, from, to)
    add(edges.incoming, to, from)
    return true
  }

  async disconnect(key: GraphRelationKey, from: string, to: string) {
    const id = namespace(key)
    const edges = this.relations.get(id)
    if (!edges || !remove(edges.outgoing, from, to)) return false
    remove(edges.incoming, to, from)
    if (edges.outgoing.size === 0) this.relations.delete(id)
    return true
  }

  async has(key: GraphRelationKey, from: string, to: string) {
    return (
      this.relations.get(namespace(key))?.outgoing.get(from)?.has(to) ?? false
    )
  }

  async related(
    key: GraphRelationKey,
    direction: 'outgoing' | 'incoming',
    id: string,
    depth: number
  ) {
    const index = this.relations.get(namespace(key))?.[direction]
    if (!index) return []
    return walk((node) => index.get(node) ?? [], id, depth)
  }
}
