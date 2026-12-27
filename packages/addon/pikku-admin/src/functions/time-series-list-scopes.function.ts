import type { TimeSeriesScopeKey } from '@pikku/core/time-series'
import { pikkuFunc } from '#pikku/addon/function'
import { pageSize } from '../lib/time-series.js'

export type TimeSeriesListScopesInput = {
  /** Only scopes of the definition with this name. */
  name?: string
  /** The `nextCursor` of the page before. */
  cursor?: TimeSeriesScopeKey
  /** At most 200; 50 when absent. */
  limit?: number
}

export type TimeSeriesListScopesOutput = {
  /** False when the app has no time series store. */
  available: boolean
  /** False when the app's store cannot say what it holds. */
  listable: boolean
  /** Each definition and scope that holds readings, ordered by name, then scope. */
  scopes: TimeSeriesScopeKey[]
  /** Pass as `cursor` for the next page; null at the end. */
  nextCursor: TimeSeriesScopeKey | null
}

// knowledge: decisions/time-series-are-read-only-if-the-app-has-a-store.md
export const timeSeriesListScopes = pikkuFunc<
  TimeSeriesListScopesInput,
  TimeSeriesListScopesOutput
>({
  title: 'List Time Series Scopes',
  description:
    'Lists which time series definitions hold readings and for which scopes, a page at a time. Reports available: false when the app has no time series store, and listable: false when its store cannot say what it holds.',
  tags: ['admin:time-series'],
  dynamicServices: ['timeSeries'],
  expose: true,
  scopes: ['admin:timeSeries:read'],
  func: async ({ timeSeries }, { name, cursor, limit }) => {
    const catalog = timeSeries?.catalog
    if (!catalog) {
      return {
        available: Boolean(timeSeries),
        listable: false,
        scopes: [],
        nextCursor: null,
      }
    }
    const size = pageSize(limit)
    const found = await catalog.scopes({ name, after: cursor, limit: size + 1 })
    const scopes = found.slice(0, size)
    return {
      available: true,
      listable: true,
      scopes,
      nextCursor: found.length > size ? scopes[size - 1]! : null,
    }
  },
})
