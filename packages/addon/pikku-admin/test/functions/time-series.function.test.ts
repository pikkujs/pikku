import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { BadRequestError } from '@pikku/core/errors'
import {
  InMemoryTimeSeriesService,
  type TimeSeriesService,
} from '@pikku/core/time-series'

import {
  timeSeriesListScopes,
  type TimeSeriesListScopesInput,
  type TimeSeriesListScopesOutput,
} from '../../src/functions/time-series-list-scopes.function.js'
import {
  timeSeriesOverview,
  type TimeSeriesOverviewInput,
  type TimeSeriesOverviewOutput,
} from '../../src/functions/time-series-overview.function.js'
import {
  timeSeriesReadings,
  type TimeSeriesReadingsInput,
  type TimeSeriesReadingsOutput,
} from '../../src/functions/time-series-readings.function.js'

const call =
  <In, Out>(fn: { func: unknown }) =>
  (timeSeries: TimeSeriesService | undefined, input: In) =>
    (fn.func as (s: object, d: In, w: object) => Promise<Out>)(
      { timeSeries },
      input,
      {}
    )

const list = call<TimeSeriesListScopesInput, TimeSeriesListScopesOutput>(
  timeSeriesListScopes
)
const overview = call<TimeSeriesOverviewInput, TimeSeriesOverviewOutput>(
  timeSeriesOverview
)
const readings = call<TimeSeriesReadingsInput, TimeSeriesReadingsOutput>(
  timeSeriesReadings
)

const berlin = { name: 'shop', scope: 'berlin' }
const visitors = { ...berlin, series: 'visitors' }

const store = async () => {
  const service = new InMemoryTimeSeriesService()
  await service.record(visitors, [
    { at: 0, id: 'a', value: 10 },
    { at: 1, id: 'b', value: 30 },
    { at: 10, id: 'c', value: 5 },
  ])
  await service.record({ ...berlin, series: 'mood' }, [
    { at: 2, id: 'a', value: 'busy' },
  ])
  return service
}

/** A provider written before stores could say what they hold. */
const withoutCatalog = (service: TimeSeriesService): TimeSeriesService => ({
  latest: (key) => service.latest(key),
  at: (key, at) => service.at(key, at),
  range: (key, query) => service.range(key, query),
  aggregate: (key, query) => service.aggregate(key, query),
  record: (key, observations) => service.record(key, observations),
  remove: (key, range) => service.remove(key, range),
  removeScope: (name, scope) => service.removeScope(name, scope),
})

describe('timeSeriesListScopes', () => {
  test('pages with nextCursor until it is null', async () => {
    const service = new InMemoryTimeSeriesService()
    for (const scope of ['a', 'b', 'c']) {
      await service.record({ ...visitors, scope }, [
        { at: 0, id: 'x', value: 1 },
      ])
    }
    const first = await list(service, { limit: 2 })
    assert.deepEqual(first.nextCursor, { name: 'shop', scope: 'b' })
    assert.equal(first.scopes.length, 2)
    const second = await list(service, { limit: 2, cursor: first.nextCursor! })
    assert.deepEqual(second.scopes, [{ name: 'shop', scope: 'c' }])
    assert.equal(second.nextCursor, null)
    assert.equal((await list(service, { limit: 3 })).nextCursor, null)
  })

  test('tells no store from one that cannot be listed', async () => {
    const empty = { listable: false, scopes: [], nextCursor: null }
    assert.deepEqual(await list(undefined, {}), { available: false, ...empty })
    assert.deepEqual(await list(withoutCatalog(await store()), {}), {
      available: true,
      ...empty,
    })
  })

  test('refuses a limit that is not a whole number above 0', async () => {
    for (const limit of [0, -1, 1.5]) {
      await assert.rejects(list(await store(), { limit }), BadRequestError)
    }
  })
})

describe('timeSeriesOverview', () => {
  test('averages numbers and counts text, each with its last reading', async () => {
    const result = await overview(await store(), {
      ...berlin,
      from: 0,
      to: 20,
      points: 2,
    })
    assert.equal(result.interval, 10)
    const bySeries = new Map(result.series.map((s) => [s.series, s]))
    assert.deepEqual(bySeries.get('visitors'), {
      series: 'visitors',
      kind: 'number',
      latest: { at: 10, id: 'c', value: 5 },
      windows: [
        { start: 0, end: 10, value: 20 },
        { start: 10, end: 20, value: 5 },
      ],
      problem: null,
    })
    assert.deepEqual(bySeries.get('mood')!.windows, [
      { start: 0, end: 10, value: 1 },
    ])
  })

  test('says why one series has no windows and still shows the rest', async () => {
    const service = await store()
    await service.record(visitors, [{ at: 3, id: 'd', value: 'closed' }])
    const { series } = await overview(service, { ...berlin, from: 0, to: 20 })
    const mixed = series.find((s) => s.series === 'visitors')!
    assert.match(mixed.problem!, /not of kind 'number'/)
    assert.deepEqual(mixed.windows, [])
    assert.equal(series.find((s) => s.series === 'mood')!.problem, null)
  })

  test('refuses times that are not a window', async () => {
    const service = await store()
    for (const [from, to] of [
      [5, 5],
      [6, 5],
      [0.5, 5],
      [0, Infinity],
    ] as const) {
      await assert.rejects(
        overview(service, { ...berlin, from, to }),
        BadRequestError
      )
    }
  })
})

describe('timeSeriesReadings', () => {
  test('returns a page and says whether more follow', async () => {
    const service = await store()
    const page = await readings(service, {
      ...visitors,
      from: 0,
      to: 20,
      limit: 2,
    })
    assert.deepEqual(
      page.readings.map((reading) => reading.value),
      [10, 30]
    )
    assert.equal(page.more, true)
    const all = await readings(service, { ...visitors, from: 0, to: 20 })
    assert.equal(all.more, false)
    assert.equal(all.readings.length, 3)
  })

  test('says so when the app has no store', async () => {
    assert.deepEqual(
      await readings(undefined, { ...visitors, from: 0, to: 1 }),
      {
        available: false,
        readings: [],
        more: false,
      }
    )
  })
})
