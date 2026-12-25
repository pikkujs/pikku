import type {
  GraphMoment,
  GraphRelationKey,
  TemporalGraphStore,
} from '@pikku/core/graph'
import { sql, type Kysely, type RawBuilder } from 'kysely'
import { graphEdge, graphNamespace, walkGraph } from './kysely-graph-walk.js'
import { appNowMs } from './kysely-lease-clock.js'
import type { KyselyPikkuDB } from './kysely-tables.js'
import { isPostgres } from './schema/compile-tables.js'

// statement_timestamp() is one instant for every row and hop of a statement.
const postgresNowMs = () =>
  sql<number>`floor(extract(epoch from statement_timestamp()) * 1000)::bigint`

// Each retry means another writer of the same edge got a record in.
const WRITE_ATTEMPTS = 100

/** Edge history in an append-only table. See {@link TemporalGraphStore}. */
export class KyselyTemporalGraphStore implements TemporalGraphStore {
  private readonly clock: () => RawBuilder<number>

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
      .where('validAt', '<=', validAt ?? this.clock())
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
    return walkGraph(
      this.db,
      this.edgesInEffect(key, direction, moment),
      id,
      depth
    )
  }

  /** One row per edge connected at the moment: its latest record says so. */
  private edgesInEffect(
    key: GraphRelationKey,
    direction: 'outgoing' | 'incoming',
    { validAt, knownAt }: GraphMoment
  ) {
    const at = validAt ?? this.clock()
    const { graph, scope, relation, fromType, toType } = graphNamespace(key)
    return this.db
      .selectFrom('pikkuGraphHistory as record')
      .where('record.graph', '=', graph)
      .where('record.scope', '=', scope)
      .where('record.relation', '=', relation)
      .where('record.fromType', '=', fromType)
      .where('record.toType', '=', toType)
      .where('record.validAt', '<=', at)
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
              .where('newer.validAt', '<=', at)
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
      .select(
        direction === 'outgoing'
          ? ['record.sourceId as origin', 'record.targetId as destination']
          : ['record.targetId as origin', 'record.sourceId as destination']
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
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
      const last = await history
        .select(['revision', 'recordedAt'])
        .orderBy('revision', 'desc')
        .limit(1)
        .executeTakeFirst()
      // The time is read after the revision, so it is not earlier than the
      // default time of any record counted there.
      const now = this.clock()
      const stated = (
        at === undefined
          ? history.where('validAt', '<=', now).orderBy('validAt', 'desc')
          : history.where('validAt', '=', at)
      )
        .select('connected')
        .orderBy('recordedAt', 'desc')
        .limit(1)
      const state = await this.db
        .selectNoFrom([now.as('now'), stated.as('connected')])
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
          revision: Number(last?.revision ?? 0) + 1,
          validAt: at ?? clock,
          recordedAt: last
            ? Math.max(clock, Number(last.recordedAt) + 1)
            : clock,
          connected: connected ? 1 : 0,
        })
        .onConflict((conflict) => conflict.doNothing())
        .executeTakeFirst()
      if (result.numInsertedOrUpdatedRows === 1n) return true
    }
    throw new Error(
      `Graph history of '${key.relation}' changed on every one of ${WRITE_ATTEMPTS} attempts to write it`
    )
  }
}
