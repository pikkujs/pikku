/** The full namespace of one series. Treat every component as an opaque value. */
export type TimeSeriesKey = {
  readonly name: string
  readonly scope: string
  readonly series: string
}

export type TimeSeriesValue = number | string

/** One stored reading. */
export type TimeSeriesObservation<
  Value extends TimeSeriesValue = TimeSeriesValue,
> = {
  /** Epoch milliseconds. */
  readonly at: number
  /** The retry identity, unique within one series. */
  readonly id: string
  readonly value: Value
}

export type TimeSeriesAggregation = 'count' | 'sum' | 'avg' | 'min' | 'max'

/** One window of an aggregate. */
export type TimeSeriesWindow = {
  /** Epoch milliseconds, aligned to the interval, included. */
  readonly start: number
  /** Epoch milliseconds, excluded. */
  readonly end: number
  readonly value: number
}

export type TimeSeriesRangeQuery = {
  /** Included. */
  readonly from: number
  /** Excluded. */
  readonly to: number
  /** Return at most this many, from the start. Absent returns everything. */
  readonly limit?: number
}

export type TimeSeriesAggregateQuery = {
  /** Included. */
  readonly from: number
  /** Excluded. */
  readonly to: number
  /** Window width in milliseconds. Windows align to the Unix epoch. */
  readonly interval: number
  readonly aggregation: TimeSeriesAggregation
  /** The declared kind. A stored value of another kind is a `TypeError`. */
  readonly kind: 'number' | 'string'
}

/**
 * The read side of a time series provider.
 *
 * Observations are ordered by `at`, then by `id` compared by code point.
 * Names, scopes, series and ids are opaque: none of them may reach another
 * one's readings. Core validates arguments before calling a provider.
 */
export interface TimeSeriesReader {
  /** The last observation in order. */
  latest(key: TimeSeriesKey): Promise<TimeSeriesObservation | undefined>
  /** The last observation in order with `at` at or before the given time. */
  at(key: TimeSeriesKey, at: number): Promise<TimeSeriesObservation | undefined>
  /** The observations from `from` up to `to`, in ascending order. */
  range(
    key: TimeSeriesKey,
    query: TimeSeriesRangeQuery
  ): Promise<TimeSeriesObservation[]>
  /**
   * One value per window holding readings from `from` up to `to`, in ascending
   * order. Empty windows are left out.
   */
  aggregate(
    key: TimeSeriesKey,
    query: TimeSeriesAggregateQuery
  ): Promise<TimeSeriesWindow[]>
}

/** One scope of one definition. */
export type TimeSeriesScopeKey = Pick<TimeSeriesKey, 'name' | 'scope'>

/**
 * What a provider holds, for tools that look after an app's data. It crosses
 * every scope, so only hand its answers to someone allowed to see them all.
 */
export interface TimeSeriesCatalog {
  /**
   * Every name and scope with a reading, in one fixed order the provider
   * chooses, starting after `after`. Scopes of one name stay together.
   */
  scopes(query: {
    readonly name?: string
    readonly after?: TimeSeriesScopeKey
    readonly limit: number
  }): Promise<TimeSeriesScopeKey[]>
  /** Every series with a reading in the scope, declared or not, in any order. */
  series(key: TimeSeriesScopeKey): Promise<string[]>
}

/** Storage contract for a time series provider. */
export interface TimeSeriesService extends TimeSeriesReader {
  /** Absent when the provider cannot say what it holds. */
  readonly catalog?: TimeSeriesCatalog
  /**
   * Stores the batch atomically and returns how many were new. The first write
   * with an id wins, also within one batch; a repeat stores nothing.
   */
  record(
    key: TimeSeriesKey,
    observations: readonly TimeSeriesObservation[]
  ): Promise<number>
  /** Removes readings from `from` up to `to`, and returns how many. */
  remove(
    key: TimeSeriesKey,
    range: { readonly from?: number; readonly to?: number }
  ): Promise<number>
  /** Removes every series of one name in one scope, and returns how many. */
  removeScope(name: string, scope: string): Promise<number>
}
