import { observationId } from './observation-id.js'
import type {
  TimeSeriesAggregation,
  TimeSeriesKey,
  TimeSeriesObservation,
  TimeSeriesService,
  TimeSeriesValue,
  TimeSeriesWindow,
} from './time-series-service.js'

export type TimeSeriesValueKind = 'number' | 'string'

export type TimeSeriesDeclaration = {
  /** The type of every reading in this series. */
  readonly value: TimeSeriesValueKind
  /** What the numbers are measured in, for readers of the definition. */
  readonly unit?: string
  /** What this series represents. */
  readonly description?: string
}

export type TimeSeriesDeclarations = Record<string, TimeSeriesDeclaration>

type ValueOf<Kind extends TimeSeriesValueKind> = Kind extends 'number'
  ? number
  : string

/** Text can only be counted. */
type AggregationOf<Kind extends TimeSeriesValueKind> = [Kind] extends ['number']
  ? TimeSeriesAggregation
  : 'count'

/** Milliseconds, or a whole number of seconds, minutes, hours or 24-hour days. */
export type TimeSeriesInterval = number | `${number}${'s' | 'm' | 'h' | 'd'}`

export interface SeriesReader<Kind extends TimeSeriesValueKind> {
  /** The last reading, ordered by time and then id. */
  latest(): Promise<TimeSeriesObservation<ValueOf<Kind>> | undefined>
  /** The last reading at or before the given epoch milliseconds. */
  at(at: number): Promise<TimeSeriesObservation<ValueOf<Kind>> | undefined>
  /** Readings from `from` up to but not including `to`, oldest first. */
  range(query: {
    from: number
    to: number
    limit?: number
  }): Promise<TimeSeriesObservation<ValueOf<Kind>>[]>
  /** One value per epoch-aligned window that holds a reading. */
  aggregate(query: {
    from: number
    to: number
    interval: TimeSeriesInterval
    aggregation: AggregationOf<Kind>
  }): Promise<TimeSeriesWindow[]>
}

export interface Series<
  Kind extends TimeSeriesValueKind,
> extends SeriesReader<Kind> {
  /**
   * Stores one reading, now unless `at` is given. Returns false if a reading
   * with this `id` was already stored.
   */
  record(
    value: ValueOf<Kind>,
    options?: { at?: number; id?: string }
  ): Promise<boolean>
  /** Stores all the readings or none, and returns how many were new. */
  recordMany(
    readings: readonly {
      value: ValueOf<Kind>
      at: number
      id?: string
    }[]
  ): Promise<number>
  /** Removes readings from `from` up to `to`, or all of them. */
  remove(range?: { from?: number; to?: number }): Promise<number>
}

export type TimeSeries<S extends TimeSeriesDeclarations> = {
  readonly [K in keyof S]: Series<S[K]['value']>
}

export type TimeSeriesReaders<S extends TimeSeriesDeclarations> = {
  readonly [K in keyof S]: SeriesReader<S[K]['value']>
}

export type TimeSeriesDefinition<S extends TimeSeriesDeclarations> = {
  /** Stable namespace shared by all bindings of this definition. */
  readonly name: string
  /** What these series represent for callers. */
  readonly description?: string
  /** Each key names a series and the type of its readings. */
  readonly series: S
}

const UNIT_MS = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }

const nonEmpty = (value: string, field: string) => {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError(`Time series ${field} must be a non-empty string`)
  }
  return value
}

const timestamp = (value: number, field: string) => {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(
      `Time series ${field} must be a safe integer of epoch milliseconds`
    )
  }
  return value
}

const ordered = <T extends { from?: number; to?: number }>(range: T): T => {
  if (range.from !== undefined) timestamp(range.from, 'from')
  if (range.to !== undefined) timestamp(range.to, 'to')
  if (
    range.from !== undefined &&
    range.to !== undefined &&
    range.from > range.to
  ) {
    throw new RangeError("Time series 'from' must not be after 'to'")
  }
  return range
}

const bothEnds = (query: { from: number; to: number }) => {
  timestamp(query.from, 'from')
  timestamp(query.to, 'to')
  return ordered(query)
}

const milliseconds = (interval: TimeSeriesInterval) => {
  let width: unknown = interval
  if (typeof interval === 'string') {
    const match = /^([1-9]\d*)([smhd])$/.exec(interval)
    width = match && Number(match[1]) * UNIT_MS[match[2] as 's']
  }
  if (!Number.isSafeInteger(width) || (width as number) < 1) {
    throw new RangeError(`Invalid time series interval '${interval}'`)
  }
  return width as number
}

const checkValue = <V extends TimeSeriesValue>(
  value: unknown,
  kind: TimeSeriesValueKind,
  series: string
) => {
  if (typeof value !== kind || (kind === 'number' && !Number.isFinite(value))) {
    throw new TypeError(
      `Series '${series}' takes ${kind === 'number' ? 'a finite number' : 'a string'}`
    )
  }
  // -0 does not survive every database.
  return (value === 0 ? 0 : value) as V
}

const readingId = (id: string | undefined) => {
  if (id === undefined) return observationId()
  nonEmpty(id, 'reading id')
  // A lone surrogate has no UTF-8 form, so two ids could be stored as one.
  if (/\p{Surrogate}/u.test(id)) {
    throw new TypeError('Time series reading id must be well-formed Unicode')
  }
  return id
}

const bindReader = (
  service: TimeSeriesService,
  key: TimeSeriesKey,
  kind: TimeSeriesValueKind
): SeriesReader<TimeSeriesValueKind> => {
  const typed = (observation: TimeSeriesObservation) => ({
    at: observation.at,
    id: observation.id,
    value: checkValue(observation.value, kind, key.series),
  })
  const optional = (observation: TimeSeriesObservation | undefined) =>
    observation && typed(observation)

  return {
    latest: async () => optional(await service.latest(key)),
    at: async (at) =>
      optional(await service.at(key, timestamp(at, "'at' query"))),
    range: async (query) => {
      const { from, to, limit } = bothEnds(query) as typeof query
      if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1)) {
        throw new RangeError('Time series limit must be a positive integer')
      }
      return (await service.range(key, { from, to, limit })).map(typed)
    },
    aggregate: async (query) => {
      const { from, to } = bothEnds(query)
      const { aggregation } = query
      const allowed =
        kind === 'number' ? ['count', 'sum', 'avg', 'min', 'max'] : ['count']
      if (!allowed.includes(aggregation)) {
        throw new TypeError(
          `Series '${key.series}' cannot be aggregated with '${aggregation}'`
        )
      }
      const interval = milliseconds(query.interval)
      // Adding a full interval to a negative remainder stays exact.
      const remainder = from % interval
      const first = from - (remainder < 0 ? remainder + interval : remainder)
      if (first < Number.MIN_SAFE_INTEGER) {
        throw new RangeError(
          `The first window of series '${key.series}' starts before the safe integers`
        )
      }
      const windows = await service.aggregate(key, {
        from,
        to,
        interval,
        aggregation,
        kind,
      })
      for (const window of windows) {
        if (!Number.isSafeInteger(window.end)) {
          throw new RangeError(
            `A window of series '${key.series}' ends outside the safe integers`
          )
        }
        if (!Number.isFinite(window.value)) {
          throw new RangeError(
            `The ${aggregation} of series '${key.series}' is out of range`
          )
        }
      }
      return windows
    },
  }
}

const bindSeries = (
  service: TimeSeriesService,
  key: TimeSeriesKey,
  kind: TimeSeriesValueKind
): Series<TimeSeriesValueKind> => {
  const reading = (
    value: unknown,
    at: number,
    id: string | undefined
  ): TimeSeriesObservation => ({
    at: timestamp(at, "'at'"),
    id: readingId(id),
    value: checkValue(value, kind, key.series),
  })

  return {
    ...bindReader(service, key, kind),
    record: async (value, { at = Date.now(), id } = {}) =>
      (await service.record(key, [reading(value, at, id)])) === 1,
    recordMany: async (readings) => {
      const batch = Array.from(readings, ({ value, at, id }) =>
        reading(value, at, id)
      )
      return batch.length ? service.record(key, batch) : 0
    },
    remove: async (range = {}) =>
      service.remove(key, ordered({ from: range.from, to: range.to })),
  }
}

/**
 * Declare named series of readings once. Bind them to the injected time series
 * service and an authorized scope to record, read and aggregate.
 *
 * @example snippet: timeSeriesReadings
 */
export const defineTimeSeries = <const S extends TimeSeriesDeclarations>(
  definition: TimeSeriesDefinition<S>
) => {
  const name = nonEmpty(definition.name, 'name')
  const entries = Object.entries(definition.series).map(
    ([series, declaration]) => {
      nonEmpty(series, 'series name')
      if (declaration.value !== 'number' && declaration.value !== 'string') {
        throw new TypeError(
          `Series '${series}' must declare value 'number' or 'string'`
        )
      }
      return [series, Object.freeze({ ...declaration })] as const
    }
  )

  const bindAll = <Bound>(
    service: TimeSeriesService,
    scope: string,
    bindOne: (
      service: TimeSeriesService,
      key: TimeSeriesKey,
      kind: TimeSeriesValueKind
    ) => Bound
  ) => {
    nonEmpty(scope, 'scope')
    return Object.freeze(
      Object.fromEntries(
        entries.map(([series, { value }]) => [
          series,
          Object.freeze(
            bindOne(
              service,
              Object.freeze({ name, scope, series }),
              value
            ) as object
          ),
        ])
      )
    )
  }

  const timeSeries = {
    name,
    description: definition.description,
    series: Object.freeze(Object.fromEntries(entries)) as S,
    /** Bind every series to a provider and a trusted scope. */
    use(service: TimeSeriesService, scope: string): TimeSeries<S> {
      return bindAll(service, scope, bindSeries) as unknown as TimeSeries<S>
    },
  }

  return {
    ...timeSeries,
    /** Bind the provider once. The caller supplies an authorized scope on each use. */
    bind(service: TimeSeriesService) {
      return {
        scope: (scope: string) => timeSeries.use(service, scope),
        /** A binding that cannot write. */
        reader: (scope: string): TimeSeriesReaders<S> =>
          bindAll(
            service,
            scope,
            bindReader
          ) as unknown as TimeSeriesReaders<S>,
        /** Removes every series of this name in the scope, declared or not. */
        removeScope: async (scope: string) =>
          service.removeScope(name, nonEmpty(scope, 'scope')),
      }
    },
  }
}
