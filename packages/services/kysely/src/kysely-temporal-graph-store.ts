import type {
  GraphMoment,
  GraphNodeKey,
  GraphRelationKey,
  TemporalGraphCatalog,
  TemporalGraphStore,
} from '@pikku/core/graph'
import { sql, type Kysely, type RawBuilder, type SqlBool } from 'kysely'
import { edgeAfter, listRelations } from './kysely-graph-catalog.js'
import { graphEdge, graphNamespace, walkGraph } from './kysely-graph-walk.js'
import { appNowMs } from './kysely-lease-clock.js'
import type { KyselyPikkuDB } from './kysely-tables.js'
import { isPostgres } from './schema/compile-tables.js'

// statement_timestamp() is one instant for every row and hop of a statement.
const postgresNowMs = () =>
  sql<number>`floor(extract(epoch from statement_timestamp()) * 1000)::bigint`

// Each retry means another writer of the same edge got a record in.
const WRITE_ATTEMPTS = 100
const MAX_BACKOFF_MS = 200

const backoff = (attempt: number) =>
  new Promise((resolve) =>
    setTimeout(resolve, Math.random() * Math.min(MAX_BACKOFF_MS, 2 ** attempt))
  )

/**
 * Whether a record counts at `validAt`. Without one the moment is now, where a
 * record also counts if it was `due` when written: a clock that has since
 * stepped back, or runs behind another writer's, must not hide it.
 */
const inEffect = (
  table: '' | 'record.' | 'newer.',
  validAt: number | undefined,
  now: RawBuilder<number>
) => {
  const column = sql.ref(`${table}validAt`)
  return validAt === undefined
    ? sql<SqlBool>`(${column} <= ${now} or ${sql.ref(`${table}due`)} = 1)`
    : sql<SqlBool>`${column} <= ${validAt}`
}

/** Edge history in one table, a row per change. See {@link TemporalGraphStore}. */
export class KyselyTemporalGraphStore implements TemporalGraphStore {
  private readonly clock: () => RawBuilder<number>

  readonly catalog: TemporalGraphCatalog = {
    relations: (page) => listRelations(this.db, 'pikkuGraphHistory', page),
    edges: async (key, { after, limit }, moment) => {
      const rows = await this.edgesInEffect(key, moment)
        .$if(after !== undefined, (query) =>
          query.where(edgeAfter(['record.sourceId', 'record.targetId'], after!))
        )
        .select(['record.sourceId', 'record.targetId', 'record.validAt'])
        .orderBy('record.sourceId')
        .orderBy('record.targetId')
        .limit(limit)
        .execute()
      return rows.map((row) => ({
        from: JSON.parse(row.sourceId),
        to: JSON.parse(row.targetId),
        since: Number(row.validAt),
      }))
    },
  }

  constructor(
    private readonly db: Kysely<KyselyPikkuDB>,
    now?: () => number
  ) {
    const databaseClock = isPostgres(db) ? postgresNowMs : appNowMs
    this.clock = now
      ? () => sql<number>`cast(${now()} as bigint)`
      : databaseClock
  }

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
    { validAt, knownAt }: GraphMoment
  ) {
    const row = await this.db
      .selectFrom('pikkuGraphHistory')
      .select('connected')
      .where((eb) => eb.and(graphEdge(key, from, to)))
      .where(inEffect('', validAt, this.clock()))
      .$if(knownAt !== undefined, (query) =>
        query.where('recordedAt', '<=', knownAt!)
      )
      .orderBy('validAt', 'desc')
      .orderBy('recordedAt', 'desc')
      .limit(1)
      .executeTakeFirst()
    return Number(row?.connected ?? 0) === 1
  }

  async related(
    key: GraphRelationKey,
    direction: 'outgoing' | 'incoming',
    id: string,
    depth: number,
    moment: GraphMoment
  ) {
    const edges = this.edgesInEffect(key, moment).select(
      direction === 'outgoing'
        ? ['record.sourceId as origin', 'record.targetId as destination']
        : ['record.targetId as origin', 'record.sourceId as destination']
    )
    return walkGraph(this.db, edges, id, depth)
  }

  // One statement each, so it applies whole, also in a caller's transaction.
  async anonymise(key: GraphNodeKey, id: string) {
    const replacement = JSON.stringify(globalThis.crypto.randomUUID())
    const { source, target } = this.ends(key, id)
    const result = await this.db
      .updateTable('pikkuGraphHistory')
      .set((eb) => ({
        sourceId: eb
          .case()
          .when(eb.and(source))
          .then(replacement)
          .else(eb.ref('sourceId'))
          .end(),
        targetId: eb
          .case()
          .when(eb.and(target))
          .then(replacement)
          .else(eb.ref('targetId'))
          .end(),
      }))
      .where('graph', '=', key.graph)
      .where('scope', '=', key.scope)
      .where((eb) => eb.or([eb.and(source), eb.and(target)]))
      .executeTakeFirst()
    return result.numUpdatedRows > 0n
  }

  async erase(key: GraphNodeKey, id: string) {
    const { source, target } = this.ends(key, id)
    const result = await this.db
      .deleteFrom('pikkuGraphHistory')
      .where('graph', '=', key.graph)
      .where('scope', '=', key.scope)
      .where((eb) => eb.or([eb.and(source), eb.and(target)]))
      .executeTakeFirst()
    return result.numDeletedRows > 0n
  }

  /** What makes each end of a record this node. IDs of other types differ. */
  private ends({ type }: GraphNodeKey, id: string) {
    const encoded = JSON.stringify(id)
    return {
      source: { fromType: type, sourceId: encoded },
      target: { toType: type, targetId: encoded },
    }
  }

  /** One row per edge connected at the moment: its latest record says so. */
  private edgesInEffect(
    key: GraphRelationKey,
    { validAt, knownAt }: GraphMoment
  ) {
    const now = this.clock()
    const { graph, scope, relation, fromType, toType } = graphNamespace(key)
    return this.db
      .selectFrom('pikkuGraphHistory as record')
      .where('record.graph', '=', graph)
      .where('record.scope', '=', scope)
      .where('record.relation', '=', relation)
      .where('record.fromType', '=', fromType)
      .where('record.toType', '=', toType)
      .where(inEffect('record.', validAt, now))
      .where('record.connected', '=', 1)
      .$if(knownAt !== undefined, (query) =>
        query.where('record.recordedAt', '<=', knownAt!)
      )
      .where((outer) =>
        outer.not(
          outer.exists(
            outer
              .selectFrom('pikkuGraphHistory as newer')
              .select('newer.revision')
              .where('newer.graph', '=', graph)
              .where('newer.scope', '=', scope)
              .where('newer.relation', '=', relation)
              .where('newer.fromType', '=', fromType)
              .where('newer.toType', '=', toType)
              .whereRef('newer.sourceId', '=', 'record.sourceId')
              .whereRef('newer.targetId', '=', 'record.targetId')
              .where(inEffect('newer.', validAt, now))
              .where((eb) =>
                eb(
                  eb.refTuple('newer.validAt', 'newer.recordedAt'),
                  '>',
                  eb.refTuple('record.validAt', 'record.recordedAt')
                )
              )
              .$if(knownAt !== undefined, (query) =>
                query.where('newer.recordedAt', '<=', knownAt!)
              )
          )
        )
      )
  }

  /**
   * Append one record if it says something new. Every record of an edge takes
   * the next revision, so a writer that decided on stale history collides on
   * the primary key and decides again.
   */
  private async record(
    key: GraphRelationKey,
    from: string,
    to: string,
    connected: boolean,
    at: number | undefined
  ) {
    const edge = graphEdge(key, from, to)
    const history = this.db
      .selectFrom('pikkuGraphHistory')
      .where((eb) => eb.and(edge))
    const newest = history.orderBy('revision', 'desc').limit(1)
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
      const now = this.clock()
      const stated = (
        at === undefined
          ? history
              .where(inEffect('', undefined, now))
              .orderBy('validAt', 'desc')
          : history.where('validAt', '=', at)
      )
        .orderBy('recordedAt', 'desc')
        .limit(1)
      const state = await this.db
        .selectNoFrom([
          now.as('now'),
          newest.select('revision').as('revision'),
          newest.select('recordedAt').as('recordedAt'),
          stated.select('connected').as('connected'),
          stated.select('validAt').as('validAt'),
        ])
        .executeTakeFirstOrThrow()

      // With no record the edge is disconnected now, and unstated at `at`.
      const current =
        state.connected === null
          ? at === undefined
            ? false
            : undefined
          : Number(state.connected) === 1
      if (current === connected) return false

      const clock = Number(state.now)
      const result = await this.db
        .insertInto('pikkuGraphHistory')
        .values({
          ...edge,
          revision: Number(state.revision ?? 0) + 1,
          // Never before the record it changes, which a clock behind could be.
          validAt: at ?? Math.max(clock, Number(state.validAt ?? clock)),
          recordedAt:
            state.recordedAt === null
              ? clock
              : Math.max(clock, Number(state.recordedAt) + 1),
          connected: connected ? 1 : 0,
          due: at === undefined || at <= clock ? 1 : 0,
        })
        .onConflict((conflict) => conflict.doNothing())
        .executeTakeFirst()
      if (result.numInsertedOrUpdatedRows === 1n) return true
      await backoff(attempt)
    }
    throw new Error(
      `Graph history of '${key.relation}' changed on every one of ${WRITE_ATTEMPTS} attempts to write it`
    )
  }
}
