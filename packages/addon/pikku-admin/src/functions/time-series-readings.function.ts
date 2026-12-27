import type { TimeSeriesObservation } from '@pikku/core/time-series'
import { pikkuFunc } from '#pikku/addon/function'
import { pageSize } from '../lib/page-size.js'
import { readWindow } from '../lib/time-series.js'

export type TimeSeriesReadingsInput = {
  name: string
  scope: string
  series: string
  /** Epoch milliseconds, included. */
  from: number
  /** Epoch milliseconds, excluded. */
  to: number
  /** At most 200; 50 when absent. */
  limit?: number
}

export type TimeSeriesReadingsOutput = {
  /** False when the app has no time series store. */
  available: boolean
  /** Oldest first. */
  readings: TimeSeriesObservation[]
  /** Whether more readings follow within the two times. */
  more: boolean
}

export const timeSeriesReadings = pikkuFunc<
  TimeSeriesReadingsInput,
  TimeSeriesReadingsOutput
>({
  title: 'Time Series Readings',
  description:
    'The readings of one series between two times, oldest first, each with when it was taken and its value.',
  tags: ['admin:time-series'],
  dynamicServices: ['timeSeries'],
  expose: true,
  scopes: ['admin:timeSeries:read'],
  func: async ({ timeSeries }, { name, scope, series, limit, ...window }) => {
    const { from, to } = readWindow(window)
    if (!timeSeries) return { available: false, readings: [], more: false }
    const size = pageSize(limit)
    const found = await timeSeries.range(
      { name, scope, series },
      { from, to, limit: size + 1 }
    )
    return {
      available: true,
      readings: found.slice(0, size),
      more: found.length > size,
    }
  },
})
