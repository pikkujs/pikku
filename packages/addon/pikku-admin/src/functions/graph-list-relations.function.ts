import type { GraphRelationKey } from '@pikku/core/graph'
import { pikkuFunc } from '#pikku/addon/function'
import { pageSize } from '../lib/page-size.js'

export type StoredGraphRelation = GraphRelationKey & {
  /** Whether these edges keep their history. */
  temporal: boolean
}

export type GraphListRelationsInput = {
  /** The `nextCursor` of the page before. */
  cursor?: StoredGraphRelation
  /** At most 200; 50 when absent. */
  limit?: number
}

export type GraphListRelationsOutput = {
  /** False when the app has no graph store. */
  available: boolean
  /** False when the app's store cannot say what it holds. */
  listable: boolean
  /** Each relation and scope with edges, those that keep history last. */
  relations: StoredGraphRelation[]
  /** Pass as `cursor` for the next page; null at the end. */
  nextCursor: StoredGraphRelation | null
}

// knowledge: decisions/time-series-are-read-only-if-the-app-has-a-store.md
export const graphListRelations = pikkuFunc<
  GraphListRelationsInput,
  GraphListRelationsOutput
>({
  title: 'List Graph Relations',
  description:
    'Lists which relationships the app stores, between which types of thing and for which scopes, a page at a time. Reports available: false when the app has no graph store, and listable: false when its store cannot say what it holds.',
  tags: ['admin:graph'],
  dynamicServices: ['graph'],
  expose: true,
  scopes: ['admin:graph:read'],
  func: async ({ graph }, { cursor, limit }) => {
    const size = pageSize(limit)
    const stores = [
      { temporal: false, catalog: graph?.catalog },
      { temporal: true, catalog: graph?.temporal?.catalog },
    ]
    const found: StoredGraphRelation[] = []
    for (const { temporal, catalog } of stores) {
      if (!catalog || (cursor?.temporal && !temporal)) continue
      const page = await catalog.relations({
        after: cursor?.temporal === temporal ? cursor : undefined,
        limit: size + 1 - found.length,
      })
      found.push(...page.map((key) => ({ ...key, temporal })))
      if (found.length > size) break
    }
    const relations = found.slice(0, size)
    return {
      available: Boolean(graph),
      listable: stores.some(({ catalog }) => catalog),
      relations,
      nextCursor: found.length > size ? relations[size - 1]! : null,
    }
  },
})
