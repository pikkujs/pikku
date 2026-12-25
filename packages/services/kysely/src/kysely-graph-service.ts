import type { GraphRelationKey, GraphService } from '@pikku/core/graph'
import { sql, type Kysely } from 'kysely'
import type { KyselyPikkuDB } from './kysely-tables.js'
import { graphSchema, requirePikkuSchema } from './schema/index.js'

const namespace = (key: GraphRelationKey) => ({
  graph: key.graph,
  scope: key.scope,
  relation: key.relation,
  fromType: key.from,
  toType: key.to,
})

// Preserve opaque IDs through SerializePlugin, including "true", dates and JSON.
const edge = (key: GraphRelationKey, from: string, to: string) => ({
  ...namespace(key),
  sourceId: JSON.stringify(from),
  targetId: JSON.stringify(to),
})

/** Directed relationships stored in the project's SQLite or PostgreSQL database. */
export class KyselyGraphService implements GraphService {
  constructor(private readonly db: Kysely<KyselyPikkuDB>) {}

  async init(): Promise<void> {
    await requirePikkuSchema(this.db, graphSchema)
  }

  async connect(key: GraphRelationKey, from: string, to: string) {
    const result = await this.db
      .insertInto('pikkuGraphEdges')
      .values(edge(key, from, to))
      .onConflict((conflict) => conflict.doNothing())
      .executeTakeFirst()
    return result.numInsertedOrUpdatedRows === 1n
  }

  async disconnect(key: GraphRelationKey, from: string, to: string) {
    const result = await this.db
      .deleteFrom('pikkuGraphEdges')
      .where((eb) => eb.and(edge(key, from, to)))
      .executeTakeFirst()
    return result.numDeletedRows === 1n
  }

  async has(key: GraphRelationKey, from: string, to: string) {
    const row = await this.db
      .selectFrom('pikkuGraphEdges')
      .select('sourceId')
      .where((eb) => eb.and(edge(key, from, to)))
      .executeTakeFirst()
    return row !== undefined
  }

  async related(
    key: GraphRelationKey,
    direction: 'outgoing' | 'incoming',
    id: string,
    depth: number
  ): Promise<string[]> {
    const start = JSON.stringify(id)
    const edges = this.db
      .selectFrom('pikkuGraphEdges')
      .where((eb) => eb.and(namespace(key)))
      .select(
        direction === 'outgoing'
          ? ['sourceId as origin', 'targetId as destination']
          : ['targetId as origin', 'sourceId as destination']
      )
    const first = this.db
      .selectFrom(edges.as('edge'))
      .select('destination as endpoint')
      .where('origin', '=', start)

    if (depth === 1) {
      return (await first.execute()).map((row) => JSON.parse(row.endpoint))
    }

    // A shortest path never needs more hops than there are edges. Limit the
    // count itself so a shallow walk only inspects up to depth keys.
    const limit = this.db
      .selectFrom(edges.limit(depth).as('sample'))
      .select((eb) => eb.fn.countAll<number>().as('hops'))

    // UNION collapses competing paths at each hop. Only the first hop may
    // return the starting node, for an explicit self-edge.
    const rows = await this.db
      .withRecursive('walk(endpoint, hop)', (qb) =>
        qb
          .selectFrom(first.as('first'))
          .select(['endpoint', sql<number>`1`.as('hop')])
          .union(
            qb
              .selectFrom('walk')
              .innerJoin(edges.as('edge'), 'edge.origin', 'walk.endpoint')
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
}
