import type { GraphRelationKey, GraphService } from './graph-service.js'

type Index = Map<string, Set<string>>
type Edges = { outgoing: Index; incoming: Index }

const namespace = ({ graph, scope, relation, from, to }: GraphRelationKey) =>
  JSON.stringify([graph, scope, relation, from, to])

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

/** Process-local graph storage for development and tests. */
export class InMemoryGraphService implements GraphService {
  private readonly relations = new Map<string, Edges>()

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
    const found = new Set(index.get(id))
    let frontier = [...found]
    for (let hop = 1; hop < depth && frontier.length; hop++) {
      const next: string[] = []
      for (const current of frontier) {
        for (const neighbor of index.get(current) ?? []) {
          if (neighbor === id || found.has(neighbor)) continue
          found.add(neighbor)
          next.push(neighbor)
        }
      }
      frontier = next
    }
    return [...found]
  }
}
