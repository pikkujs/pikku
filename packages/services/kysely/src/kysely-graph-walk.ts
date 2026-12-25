import type { GraphRelationKey } from '@pikku/core/graph'
import { sql, type Kysely, type SelectQueryBuilder } from 'kysely'
import type { KyselyPikkuDB } from './kysely-tables.js'

export const graphNamespace = (key: GraphRelationKey) => ({
  graph: key.graph,
  scope: key.scope,
  relation: key.relation,
  fromType: key.from,
  toType: key.to,
})

// Preserve opaque IDs through SerializePlugin, including "true", dates and JSON.
export const graphEdge = (key: GraphRelationKey, from: string, to: string) => ({
  ...graphNamespace(key),
  sourceId: JSON.stringify(from),
  targetId: JSON.stringify(to),
})

/**
 * Follow `edges`, one row per directed edge, from `id` in one statement, so
 * every hop sees the same snapshot.
 */
export const walkGraph = async (
  db: Kysely<KyselyPikkuDB>,
  edges: SelectQueryBuilder<any, any, { origin: string; destination: string }>,
  id: string,
  depth: number
): Promise<string[]> => {
  const start = JSON.stringify(id)
  const first = db
    .selectFrom(edges.as('edge'))
    .select('destination as endpoint')
    .where('origin', '=', start)

  if (depth === 1) {
    return (await first.execute()).map((row) => JSON.parse(row.endpoint))
  }

  // A shortest path never needs more hops than there are edges. Limit the
  // count itself so a shallow walk only inspects up to depth keys.
  const limit = db
    .selectFrom(edges.limit(depth).as('sample'))
    .select((eb) => eb.fn.countAll<number>().as('hops'))

  // UNION collapses competing paths at each hop. Only the first hop may
  // return the starting node, for an explicit self-edge.
  const rows = await db
    .withRecursive('walk(endpoint, hop)', (qb) =>
      qb
        .selectFrom(first.as('first'))
        .select(['endpoint', sql<number>`1`.as('hop')])
        .union(
          qb
            .selectFrom('walk')
            // SQLite keeps a cross join's order. Left to choose, without
            // ANALYZE it scans every edge for each step.
            .crossJoin(edges.as('edge'))
            .whereRef('edge.origin', '=', 'walk.endpoint')
            .select([
              'edge.destination as endpoint',
              sql<number>`hop + 1`.as('hop'),
            ])
            .where('walk.hop', '<', limit)
            .where('edge.destination', '!=', start)
        )
    )
    .selectFrom('walk')
    .select('endpoint')
    .distinct()
    .execute()
  return rows.map((row) => JSON.parse(row.endpoint))
}
