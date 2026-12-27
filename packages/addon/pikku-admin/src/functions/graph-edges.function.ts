import type { GraphEdge } from '@pikku/core/graph'
import { BadRequestError } from '@pikku/core/errors'
import { pikkuFunc } from '#pikku/addon/function'
import { pageSize } from '../lib/page-size.js'

const MAX_EDGES = 1000

export type GraphEdgesInput = {
  graph: string
  scope: string
  relation: string
  /** The type of thing at the source. */
  from: string
  /** The type of thing at the target. */
  to: string
  /** As `graphListRelations` reports it. */
  temporal: boolean
  /** Epoch milliseconds to read history at; now when absent. */
  validAt?: number
  /** Epoch milliseconds; ignores what was recorded later. */
  knownAt?: number
  /** The `nextCursor` of the page before. */
  cursor?: GraphEdge
  /** At most 1000; 50 when absent. */
  limit?: number
}

export type StoredGraphEdge = GraphEdge & {
  /** When it took effect, or null for a graph that keeps no history. */
  since: number | null
}

export type GraphEdgesOutput = {
  /** False when the app has no such store, or it cannot say what it holds. */
  listable: boolean
  edges: StoredGraphEdge[]
  /** Pass as `cursor` for the next page; null at the end. */
  nextCursor: GraphEdge | null
}

export const graphEdges = pikkuFunc<GraphEdgesInput, GraphEdgesOutput>({
  title: 'Graph Edges',
  description:
    'What one stored relationship links, a page of IDs at a time. For a graph that keeps history, the links in effect at a moment and since when.',
  tags: ['admin:graph'],
  dynamicServices: ['graph'],
  expose: true,
  scopes: ['admin:graph:read'],
  func: async (
    { graph: store },
    { temporal, validAt, knownAt, cursor, limit, ...key }
  ) => {
    const size = pageSize(limit, MAX_EDGES)
    const times = [validAt, knownAt].filter((time) => time !== undefined)
    if (times.length && !temporal) {
      throw new BadRequestError('This graph keeps no history to read')
    }
    if (!times.every(Number.isSafeInteger)) {
      throw new BadRequestError(
        'validAt and knownAt must be whole epoch milliseconds'
      )
    }
    const page = { after: cursor, limit: size + 1 }
    const found: StoredGraphEdge[] | undefined = temporal
      ? await store?.temporal?.catalog?.edges(key, page, { validAt, knownAt })
      : (await store?.catalog?.edges(key, page))?.map((edge) => ({
          ...edge,
          since: null,
        }))
    if (!found) return { listable: false, edges: [], nextCursor: null }
    const edges = found.slice(0, size)
    const last = edges[size - 1]
    return {
      listable: true,
      edges,
      nextCursor:
        found.length > size && last ? { from: last.from, to: last.to } : null,
    }
  },
})
