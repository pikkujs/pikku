import type {
  TimeSeriesObservation,
  TimeSeriesWindow,
} from '@pikku/core/time-series'
import { pikkuFunc } from '#pikku/addon/function'
import { alignedInterval, readWindow } from '../lib/time-series.js'

export type TimeSeriesOverviewInput = {
  name: string
  scope: string
  /** Epoch milliseconds, included. */
  from: number
  /** Epoch milliseconds, excluded. */
  to: number
  /** About how many points to draw, at most 500; 24 when absent. */
  points?: number
}

export type TimeSeriesOverviewEntry = {
  series: string
  /** What the last reading holds. */
  kind: 'number' | 'string'
  /** The last reading, whenever it was taken. */
  latest: TimeSeriesObservation
  /** Average per window for numbers, readings per window for text. */
  windows: TimeSeriesWindow[]
  /** Why the windows could not be worked out, or null. */
  problem: string | null
}

export type TimeSeriesOverviewOutput = {
  /** False when the app has no time series store, or it cannot say what it holds. */
  listable: boolean
  /** Width of each window in milliseconds. */
  interval: number
  series: TimeSeriesOverviewEntry[]
}

export const timeSeriesOverview = pikkuFunc<
  TimeSeriesOverviewInput,
  TimeSeriesOverviewOutput
>({
  title: 'Time Series Overview',
  description:
    'Every series one scope of a time series definition holds, each with its last reading and one value per window between two times: the average for numbers, how many readings for text.',
  tags: ['admin:time-series'],
  dynamicServices: ['timeSeries'],
  expose: true,
  scopes: ['admin:timeSeries:read'],
  func: async ({ timeSeries }, { name, scope, points, ...window }) => {
    const { from, to } = readWindow(window)
    const interval = alignedInterval(from, to, points)
    if (!timeSeries?.catalog) {
      return { listable: false, interval, series: [] }
    }
    const names = await timeSeries.catalog.series({ name, scope })
    const entries = await Promise.all(
      names.map(async (series): Promise<TimeSeriesOverviewEntry | null> => {
        const key = { name, scope, series }
        const latest = await timeSeries.latest(key)
        // Its readings were removed since it was listed.
        if (!latest) return null
        const kind = typeof latest.value === 'number' ? 'number' : 'string'
        try {
          const windows = await timeSeries.aggregate(key, {
            from,
            to,
            interval,
            kind,
            aggregation: kind === 'number' ? 'avg' : 'count',
          })
          return { series, kind, latest, windows, problem: null }
        } catch (error) {
          // A series holding both kinds, or a total past a double.
          if (!(error instanceof TypeError || error instanceof RangeError)) {
            throw error
          }
          return { series, kind, latest, windows: [], problem: error.message }
        }
      })
    )
    return {
      listable: true,
      interval,
      series: entries.filter((entry) => entry !== null),
    }
  },
})
