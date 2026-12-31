import type {
  GraphCatalog,
  GraphRelationKey,
  GraphService,
  TemporalGraphStore,
} from '@pikku/core/graph'
import type { Kysely } from 'kysely'
import { edgeAfter, listRelations } from './kysely-graph-catalog.js'
import { graphEdge, graphNamespace, walkGraph } from './kysely-graph-walk.js'
import type { KyselyPikkuDB } from './kysely-tables.js'
import { KyselyTemporalGraphStore } from './kysely-temporal-graph-store.js'
import { graphSchema, requirePikkuSchema } from './schema/index.js'

/** Directed relationships stored in the project's SQLite or PostgreSQL database. */
export class KyselyGraphService implements GraphService {
  readonly temporal: TemporalGraphStore

  readonly catalog: GraphCatalog = {
    relations: (page) => listRelations(this.db, 'pikkuGraphEdges', page),
    edges: async (key, { after, limit }) => {
      const rows = await this.db
        .selectFrom('pikkuGraphEdges')
        .where((eb) => eb.and(graphNamespace(key)))
        .$if(after !== undefined, (query) =>
          query.where(edgeAfter(['sourceId', 'targetId'], after!))
        )
        .select(['sourceId', 'targetId'])
        .orderBy('sourceId')
        .orderBy('targetId')
        .limit(limit)
        .execute()
      return rows.map((row) => ({
        from: JSON.parse(row.sourceId),
        to: JSON.parse(row.targetId),
      }))
    },
  }

  /**
   * `now` replaces the clock temporal history is written and read on. By
   * default postgres uses the database's clock and SQLite the process's.
   */
  constructor(
    private readonly db: Kysely<KyselyPikkuDB>,
    options: { now?: () => number } = {}
  ) {
    this.temporal = new KyselyTemporalGraphStore(db, options.now)
  }

  async init(): Promise<void> {
    await requirePikkuSchema(this.db, graphSchema)
  }

  async connect(key: GraphRelationKey, from: string, to: string) {
    const result = await this.db
      .insertInto('pikkuGraphEdges')
      .values(graphEdge(key, from, to))
      .onConflict((conflict) => conflict.doNothing())
      .executeTakeFirst()
    return result.numInsertedOrUpdatedRows === 1n
  }

  async disconnect(key: GraphRelationKey, from: string, to: string) {
    const result = await this.db
      .deleteFrom('pikkuGraphEdges')
      .where((eb) => eb.and(graphEdge(key, from, to)))
      .executeTakeFirst()
    return result.numDeletedRows === 1n
  }

  async has(key: GraphRelationKey, from: string, to: string) {
    const row = await this.db
      .selectFrom('pikkuGraphEdges')
      .select('sourceId')
      .where((eb) => eb.and(graphEdge(key, from, to)))
      .executeTakeFirst()
    return row !== undefined
  }

  async related(
    key: GraphRelationKey,
    direction: 'outgoing' | 'incoming',
    id: string,
    depth: number
  ): Promise<string[]> {
    const edges = this.db
      .selectFrom('pikkuGraphEdges')
      .where((eb) => eb.and(graphNamespace(key)))
      .select(
        direction === 'outgoing'
          ? ['sourceId as origin', 'targetId as destination']
          : ['targetId as origin', 'sourceId as destination']
      )
    return walkGraph(this.db, edges, id, depth)
  }
}
