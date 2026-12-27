import type {
  TimeSeriesAggregateQuery,
  TimeSeriesCatalog,
  TimeSeriesKey,
  TimeSeriesObservation,
  TimeSeriesRangeQuery,
  TimeSeriesService,
  TimeSeriesValue,
  TimeSeriesWindow,
} from '@pikku/core/time-series'
import { sql, type Kysely } from 'kysely'
import type { KyselyPikkuDB, PikkuTimeSeriesTable } from './kysely-tables.js'
import { requirePikkuSchema, timeSeriesSchema } from './schema/index.js'

/** Rows per insert, well inside every driver's parameter limit. */
const BATCH_SIZE = 100

const namespace = ({ name, scope, series }: TimeSeriesKey) => ({
  name: JSON.stringify(name),
  scope: JSON.stringify(scope),
  series: JSON.stringify(series),
})

// Three octal digits per UTF-8 byte: digits sort by code point under any
// collation, and no id reads as a boolean, date or JSON to SerializePlugin.
const encodeId = (id: string) =>
  Array.from(new TextEncoder().encode(id), (byte) =>
    byte.toString(8).padStart(3, '0')
  ).join('')

const decodeId = (encoded: string) =>
  new TextDecoder('utf-8', { ignoreBOM: true }).decode(
    Uint8Array.from({ length: encoded.length / 3 }, (_, i) =>
      parseInt(encoded.slice(i * 3, i * 3 + 3), 8)
    )
  )

const row = (
  key: TimeSeriesKey,
  { at, id, value }: TimeSeriesObservation
): PikkuTimeSeriesTable => ({
  ...namespace(key),
  at,
  id: encodeId(id),
  numberValue: typeof value === 'number' ? value : null,
  textValue: typeof value === 'string' ? JSON.stringify(value) : null,
})

// A CoercionPlugin converts any result column whose name it knows from the
// app's tables, so nothing is read under a name an app would give a column.
const readingColumns = [
  'at as pikkuTimeSeriesAt',
  'id as pikkuTimeSeriesId',
  'numberValue as pikkuTimeSeriesNumber',
  'textValue as pikkuTimeSeriesText',
] as const

const observation = (stored: {
  pikkuTimeSeriesAt: number | string | bigint
  pikkuTimeSeriesId: string
  pikkuTimeSeriesNumber: number | null
  pikkuTimeSeriesText: string | null
}): TimeSeriesObservation => ({
  at: Number(stored.pikkuTimeSeriesAt),
  id: decodeId(stored.pikkuTimeSeriesId),
  value: (stored.pikkuTimeSeriesNumber !== null
    ? Number(stored.pikkuTimeSeriesNumber)
    : JSON.parse(stored.pikkuTimeSeriesText!)) as TimeSeriesValue,
})

const value = sql.ref('value')
const aggregates = {
  count: sql<number>`count(${value})`,
  sum: sql<number>`sum(${value})`,
  // Divided afterwards: PostgreSQL's avg overflows on values it can total.
  avg: sql<number>`sum(${value})`,
  min: sql<number>`min(${value})`,
  max: sql<number>`max(${value})`,
}

/** Time series stored in the project's SQLite or PostgreSQL database. */
export class KyselyTimeSeriesService implements TimeSeriesService {
  constructor(private readonly db: Kysely<KyselyPikkuDB>) {}

  // Each key is one seek into the primary key, so a page costs the same however
  // many readings each series holds. `distinct` would read all of them.
  readonly catalog: TimeSeriesCatalog = {
    scopes: async ({ name, after, limit }) => {
      const found: { name: string; scope: string }[] = []
      let last = after && {
        name: JSON.stringify(after.name),
        scope: JSON.stringify(after.scope),
      }
      while (found.length < limit) {
        let next = this.db
          .selectFrom('pikkuTimeSeries')
          .select([
            'name as pikkuTimeSeriesName',
            'scope as pikkuTimeSeriesScope',
          ])
          .orderBy('name')
          .orderBy('scope')
          .limit(1)
        if (name !== undefined) {
          next = next.where('name', '=', JSON.stringify(name))
        }
        if (last) {
          next = next.where(
            sql<boolean>`(${sql.ref('name')}, ${sql.ref('scope')}) > (${last.name}, ${last.scope})`
          )
        }
        const row = await next.executeTakeFirst()
        if (!row) break
        last = {
          name: row.pikkuTimeSeriesName,
          scope: row.pikkuTimeSeriesScope,
        }
        found.push({
          name: JSON.parse(last.name),
          scope: JSON.parse(last.scope),
        })
      }
      return found
    },
    series: async ({ name, scope }) => {
      const found: string[] = []
      let last: string | undefined
      while (true) {
        let next = this.db
          .selectFrom('pikkuTimeSeries')
          .select('series as pikkuTimeSeriesSeries')
          .where('name', '=', JSON.stringify(name))
          .where('scope', '=', JSON.stringify(scope))
          .orderBy('series')
          .limit(1)
        if (last !== undefined) next = next.where('series', '>', last)
        const row = await next.executeTakeFirst()
        if (!row) return found
        last = row.pikkuTimeSeriesSeries
        found.push(JSON.parse(last))
      }
    },
  }

  async init(): Promise<void> {
    await requirePikkuSchema(this.db, timeSeriesSchema)
  }

  async record(
    key: TimeSeriesKey,
    observations: readonly TimeSeriesObservation[]
  ) {
    const unique = new Map<string, PikkuTimeSeriesTable>()
    for (const reading of observations) {
      if (!unique.has(reading.id)) unique.set(reading.id, row(key, reading))
    }
    // Writers that insert overlapping ids in one order cannot deadlock.
    const rows = [...unique.keys()].sort().map((id) => unique.get(id)!)
    if (!rows.length) return 0

    const insert = async (db: Kysely<KyselyPikkuDB>) => {
      let stored = 0
      for (let start = 0; start < rows.length; start += BATCH_SIZE) {
        const result = await db
          .insertInto('pikkuTimeSeries')
          .values(rows.slice(start, start + BATCH_SIZE))
          .onConflict((conflict) => conflict.doNothing())
          .executeTakeFirst()
        stored += Number(result.numInsertedOrUpdatedRows ?? 0)
      }
      return stored
    }

    return rows.length <= BATCH_SIZE || this.db.isTransaction
      ? insert(this.db)
      : this.db.transaction().execute(insert)
  }

  private readings(key: TimeSeriesKey) {
    return this.db
      .selectFrom('pikkuTimeSeries')
      .where((eb) => eb.and(namespace(key)))
  }

  private async last(key: TimeSeriesKey, upTo?: number) {
    let query = this.readings(key)
      .select(readingColumns)
      .orderBy('at', 'desc')
      .orderBy('id', 'desc')
      .limit(1)
    if (upTo !== undefined) query = query.where('at', '<=', upTo)
    const found = await query.executeTakeFirst()
    return found && observation(found)
  }

  async latest(key: TimeSeriesKey) {
    return this.last(key)
  }

  async at(key: TimeSeriesKey, at: number) {
    return this.last(key, at)
  }

  async range(key: TimeSeriesKey, { from, to, limit }: TimeSeriesRangeQuery) {
    let query = this.readings(key)
      .select(readingColumns)
      .where('at', '>=', from)
      .where('at', '<', to)
      .orderBy('at')
      .orderBy('id')
    if (limit !== undefined) query = query.limit(limit)
    return (await query.execute()).map(observation)
  }

  async aggregate(
    key: TimeSeriesKey,
    { from, to, interval, aggregation, kind }: TimeSeriesAggregateQuery
  ): Promise<TimeSeriesWindow[]> {
    const width = sql<number>`cast(${interval} as bigint)`
    const at = sql.ref('at')
    // Floor, not truncation, so windows before 1970 align the same way.
    const windows = this.readings(key)
      .where('at', '>=', from)
      .where('at', '<', to)
      .select([
        sql<number>`${at} - ((${at} % ${width}) + ${width}) % ${width}`.as(
          'start'
        ),
        kind === 'number' ? 'numberValue as value' : 'textValue as value',
      ])

    const rows = await this.db
      .selectFrom(windows.as('reading'))
      .select((eb) => [
        'start as pikkuTimeSeriesStart',
        eb.fn.countAll().as('pikkuTimeSeriesTotal'),
        eb.fn.count('value').as('pikkuTimeSeriesMatching'),
        aggregates[aggregation].as('pikkuTimeSeriesResult'),
      ])
      .groupBy('start')
      .orderBy('start')
      .execute()
      .catch((error: { code?: string }) => {
        // numeric_value_out_of_range: PostgreSQL refuses an infinite sum.
        if (error.code !== '22003') throw error
        throw new RangeError(
          `The ${aggregation} of series '${key.series}' is out of range`,
          { cause: error }
        )
      })

    return rows.map((window) => {
      const matching = Number(window.pikkuTimeSeriesMatching)
      if (Number(window.pikkuTimeSeriesTotal) !== matching) {
        throw new TypeError(
          `Series '${key.series}' holds values that are not of kind '${kind}'`
        )
      }
      const start = Number(window.pikkuTimeSeriesStart)
      // SQLite answers NULL when its running sum overflows to NaN.
      const result =
        window.pikkuTimeSeriesResult === null
          ? NaN
          : Number(window.pikkuTimeSeriesResult)
      return {
        start,
        end: start + interval,
        value: aggregation === 'avg' ? result / matching : result,
      }
    })
  }

  async remove(
    key: TimeSeriesKey,
    { from, to }: { from?: number; to?: number }
  ) {
    let query = this.db
      .deleteFrom('pikkuTimeSeries')
      .where((eb) => eb.and(namespace(key)))
    if (from !== undefined) query = query.where('at', '>=', from)
    if (to !== undefined) query = query.where('at', '<', to)
    return Number((await query.executeTakeFirst()).numDeletedRows)
  }

  async removeScope(name: string, scope: string) {
    const result = await this.db
      .deleteFrom('pikkuTimeSeries')
      .where('name', '=', JSON.stringify(name))
      .where('scope', '=', JSON.stringify(scope))
      .executeTakeFirst()
    return Number(result.numDeletedRows)
  }
}
