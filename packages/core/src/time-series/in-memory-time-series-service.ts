import type {
  TimeSeriesAggregateQuery,
  TimeSeriesCatalog,
  TimeSeriesKey,
  TimeSeriesObservation,
  TimeSeriesRangeQuery,
  TimeSeriesService,
  TimeSeriesWindow,
} from './time-series-service.js'

type Series = {
  name: string
  scope: string
  series: string
  entries: TimeSeriesObservation[]
  ids: Set<string>
}

const compareCodePoints = (a: string, b: string) => {
  for (let i = 0; i < a.length && i < b.length; i++) {
    const difference = a.codePointAt(i)! - b.codePointAt(i)!
    if (difference) return difference
  }
  return a.length - b.length
}

const compare = (a: TimeSeriesObservation, b: TimeSeriesObservation) =>
  a.at - b.at || compareCodePoints(a.id, b.id)

/** The index of the first entry the predicate accepts, in a sorted list. */
const firstWhere = (
  entries: TimeSeriesObservation[],
  accepts: (entry: TimeSeriesObservation) => boolean
) => {
  let low = 0
  let high = entries.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (accepts(entries[middle]!)) high = middle
    else low = middle + 1
  }
  return low
}

const bounds = (
  entries: TimeSeriesObservation[],
  from = -Infinity,
  to = Infinity
) => {
  const start = firstWhere(entries, (entry) => entry.at >= from)
  const end = firstWhere(entries, (entry) => entry.at >= to)
  return [start, Math.max(start, end)] as const
}

/** Process-local time series storage for development and tests. */
export class InMemoryTimeSeriesService implements TimeSeriesService {
  private readonly series = new Map<string, Series>()

  readonly catalog: TimeSeriesCatalog = {
    scopes: async ({ name, after, limit }) => {
      const held = [...this.series.values()].filter(
        (target) =>
          target.entries.length && (name === undefined || target.name === name)
      )
      const scopes = new Map(
        held.map(({ name, scope }) => [
          JSON.stringify([name, scope]),
          { name, scope },
        ])
      )
      const order = (
        a: { name: string; scope: string },
        b: { name: string; scope: string }
      ) =>
        compareCodePoints(a.name, b.name) || compareCodePoints(a.scope, b.scope)
      return [...scopes.values()]
        .sort(order)
        .filter((key) => !after || order(key, after) > 0)
        .slice(0, limit)
    },
    series: async ({ name, scope }) =>
      [...this.series.values()]
        .filter(
          (target) =>
            target.entries.length &&
            target.name === name &&
            target.scope === scope
        )
        .map((target) => target.series),
  }

  private find({ name, scope, series }: TimeSeriesKey) {
    return this.series.get(JSON.stringify([name, scope, series]))
  }

  async record(
    key: TimeSeriesKey,
    observations: readonly TimeSeriesObservation[]
  ) {
    if (!observations.length) return 0
    let target = this.find(key)
    if (!target) {
      target = {
        name: key.name,
        scope: key.scope,
        series: key.series,
        entries: [],
        ids: new Set(),
      }
      this.series.set(JSON.stringify([key.name, key.scope, key.series]), target)
    }
    let stored = 0
    for (const { at, id, value } of observations) {
      if (target.ids.has(id)) continue
      const entry = Object.freeze({ at, id, value })
      const index = firstWhere(
        target.entries,
        (other) => compare(other, entry) > 0
      )
      target.entries.splice(index, 0, entry)
      target.ids.add(id)
      stored++
    }
    return stored
  }

  async latest(key: TimeSeriesKey) {
    return this.find(key)?.entries.at(-1)
  }

  async at(key: TimeSeriesKey, at: number) {
    const entries = this.find(key)?.entries
    if (!entries) return undefined
    return entries[firstWhere(entries, (entry) => entry.at > at) - 1]
  }

  async range(key: TimeSeriesKey, { from, to, limit }: TimeSeriesRangeQuery) {
    const entries = this.find(key)?.entries ?? []
    const [start, end] = bounds(entries, from, to)
    return entries.slice(start, Math.min(end, start + (limit ?? Infinity)))
  }

  async aggregate(
    key: TimeSeriesKey,
    { from, to, interval, aggregation, kind }: TimeSeriesAggregateQuery
  ) {
    const windows = new Map<number, TimeSeriesObservation[]>()
    for (const entry of await this.range(key, { from, to })) {
      if (typeof entry.value !== kind) {
        throw new TypeError(
          `Series '${key.series}' holds values that are not of kind '${kind}'`
        )
      }
      const remainder = entry.at % interval
      const start =
        entry.at - (remainder < 0 ? remainder + interval : remainder)
      const window = windows.get(start)
      if (window) window.push(entry)
      else windows.set(start, [entry])
    }
    return [...windows].map(([start, entries]): TimeSeriesWindow => {
      const values = entries.map((entry) => entry.value as number)
      const sum = () => values.reduce((total, value) => total + value, 0)
      const value =
        aggregation === 'count'
          ? values.length
          : aggregation === 'sum'
            ? sum()
            : aggregation === 'avg'
              ? sum() / values.length
              : values.reduce((a, b) => Math[aggregation](a, b))
      return { start, end: start + interval, value }
    })
  }

  async remove(
    key: TimeSeriesKey,
    { from, to }: { from?: number; to?: number }
  ) {
    const target = this.find(key)
    if (!target) return 0
    const [start, end] = bounds(target.entries, from, to)
    const removed = target.entries.splice(start, end - start)
    for (const { id } of removed) target.ids.delete(id)
    return removed.length
  }

  async removeScope(name: string, scope: string) {
    let removed = 0
    for (const [key, target] of this.series) {
      if (target.name !== name || target.scope !== scope) continue
      removed += target.entries.length
      this.series.delete(key)
    }
    return removed
  }
}
