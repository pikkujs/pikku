import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import {
  defineTimeSeries,
  type TimeSeriesKey,
  type TimeSeriesScopeKey,
  type TimeSeriesService,
} from '@pikku/core/time-series'

const health = defineTimeSeries({
  name: 'health',
  series: {
    heartRate: { value: 'number', unit: 'bpm' },
    weight: { value: 'number' },
    mood: { value: 'string' },
  },
})

const HOUR = 3_600_000
const everything = { from: -1e12, to: 1e12 }

/**
 * Conformance suite for `timeSeriesService`. Each test gets a service over
 * storage no other test has written to.
 */
export const defineTimeSeriesServiceTests = (
  name: string,
  create: () => Promise<TimeSeriesService>
): void => {
  describe(`TimeSeriesService [${name}]`, () => {
    const bind = async (scope = 'ada') => {
      const service = await create()
      return { service, ...health.bind(service).scope(scope) }
    }

    test('reads nothing from a series with no readings', async () => {
      const { heartRate } = await bind()
      assert.equal(await heartRate.latest(), undefined)
      assert.equal(await heartRate.at(0), undefined)
      assert.deepEqual(await heartRate.range(everything), [])
      assert.deepEqual(
        await heartRate.aggregate({
          ...everything,
          interval: '1h',
          aggregation: 'count',
        }),
        []
      )
      assert.equal(await heartRate.remove(), 0)
      assert.equal(await heartRate.recordMany([]), 0)
    })

    test('records at the current time unless told otherwise', async () => {
      const { heartRate } = await bind()
      const before = Date.now()
      assert.equal(await heartRate.record(60), true)
      const latest = await heartRate.latest()
      assert.equal(latest!.value, 60)
      assert.ok(latest!.at >= before && latest!.at <= Date.now())
      assert.ok(latest!.id)
    })

    test('keeps every reading made at one time, in recording order', async () => {
      const { heartRate } = await bind()
      for (const value of [1, 2, 3, 4, 5]) {
        await heartRate.record(value, { at: 10 })
      }
      await heartRate.recordMany([6, 7, 8].map((value) => ({ value, at: 10 })))
      const values = (await heartRate.range(everything)).map((o) => o.value)
      assert.deepEqual(values, [1, 2, 3, 4, 5, 6, 7, 8])
      assert.equal((await heartRate.latest())!.value, 8)
      assert.equal((await heartRate.at(10))!.value, 8)
    })

    test('orders ties by code point of their ids', async () => {
      const { heartRate } = await bind()
      // UTF-16 order would put the emoji before U+FFFF, and a locale would
      // fold case or skip punctuation.
      const ids = ['B', 'a', 'a!', 'a"', 'aa', 'z', 'é', '￿', '🐥']
      await heartRate.recordMany(
        [...ids].reverse().map((id, value) => ({ value, at: 5, id }))
      )
      assert.deepEqual(
        (await heartRate.range(everything)).map((o) => o.id),
        ids
      )
      assert.equal((await heartRate.latest())!.id, '🐥')
      assert.equal((await heartRate.at(5))!.id, '🐥')
      assert.deepEqual(
        (await heartRate.range({ ...everything, limit: 2 })).map((o) => o.id),
        ['B', 'a']
      )
    })

    test('orders late arrivals by their own time', async () => {
      const { heartRate } = await bind()
      await heartRate.record(30, { at: 30 })
      await heartRate.record(10, { at: 10 })
      await heartRate.record(20, { at: 20 })
      assert.deepEqual(
        (await heartRate.range(everything)).map((o) => o.at),
        [10, 20, 30]
      )
      assert.equal((await heartRate.latest())!.value, 30)
      assert.equal((await heartRate.at(29))!.value, 20)
      assert.equal((await heartRate.at(20))!.value, 20)
      assert.equal(await heartRate.at(9), undefined)
    })

    test('includes from, excludes to, and limits only when asked', async () => {
      const { heartRate } = await bind()
      await heartRate.recordMany(
        Array.from({ length: 250 }, (_, at) => ({ value: at, at }))
      )
      assert.equal((await heartRate.range({ from: 0, to: 250 })).length, 250)
      assert.deepEqual(
        (await heartRate.range({ from: 10, to: 13 })).map((o) => o.at),
        [10, 11, 12]
      )
      assert.deepEqual(
        (await heartRate.range({ from: 10, to: 13, limit: 1 })).map(
          (o) => o.at
        ),
        [10]
      )
      assert.deepEqual(await heartRate.range({ from: 10, to: 10 }), [])
      assert.deepEqual(
        await heartRate.aggregate({
          from: 10,
          to: 10,
          interval: 1,
          aggregation: 'count',
        }),
        []
      )
      await assert.rejects(heartRate.range({ from: 11, to: 10 }), RangeError)
      await assert.rejects(heartRate.remove({ from: 11, to: 10 }), RangeError)
      await assert.rejects(
        heartRate.range({ from: 0, to: 1, limit: 0 }),
        RangeError
      )
      await assert.rejects(heartRate.at(1.5), RangeError)
    })

    test('stores a retried id once, with its first value', async () => {
      const { heartRate } = await bind()
      assert.equal(await heartRate.record(1, { at: 10, id: 'a' }), true)
      assert.equal(await heartRate.record(2, { at: 99, id: 'a' }), false)
      assert.equal(
        await heartRate.recordMany([
          { value: 3, at: 11, id: 'a' },
          { value: 4, at: 12, id: 'b' },
          { value: 5, at: 13, id: 'b' },
          { value: 6, at: 14 },
        ]),
        2
      )
      assert.deepEqual(
        (await heartRate.range(everything)).map((o) => [o.at, o.value]),
        [
          [10, 1],
          [12, 4],
          [14, 6],
        ]
      )
    })

    test('stores a batch retried in part, and in full, once', async () => {
      const { heartRate } = await bind()
      const batch = Array.from({ length: 230 }, (_, at) => ({
        value: at,
        at,
        id: `reading-${at}`,
      }))
      assert.equal(await heartRate.recordMany(batch.slice(0, 120)), 120)
      assert.equal(await heartRate.recordMany(batch), 110)
      assert.equal(await heartRate.recordMany(batch), 0)
      assert.equal((await heartRate.range(everything)).length, 230)
    })

    test('counts one winner between concurrent retries', async () => {
      const { heartRate } = await bind()
      const stored = await Promise.all(
        Array.from({ length: 10 }, () =>
          heartRate.record(1, { at: 1, id: 'once' })
        )
      )
      assert.equal(stored.filter(Boolean).length, 1)
    })

    test('stores none of a batch with one bad reading', async () => {
      const { heartRate, mood } = await bind()
      const good = Array.from({ length: 150 }, (_, at) => ({ value: 1, at }))
      for (const bad of [
        { value: NaN, at: 1 },
        { value: Infinity, at: 1 },
        { value: -Infinity, at: 1 },
        { value: null as any, at: 1 },
        { value: undefined as any, at: 1 },
        { value: '1' as any, at: 1 },
        { value: 1, at: 1.5 },
        { value: 1, at: undefined as any },
        { value: 1, at: 1, id: '' },
        { value: 1, at: 1, id: '\ud800' },
      ]) {
        await assert.rejects(heartRate.recordMany([...good, bad]))
      }
      await assert.rejects(mood.record(1 as any), TypeError)
      await assert.rejects(mood.record(null as any), TypeError)
      assert.deepEqual(await heartRate.range(everything), [])
      assert.deepEqual(await mood.range(everything), [])
    })

    test('round-trips numbers as doubles', async () => {
      const { heartRate } = await bind()
      const values = [
        0.1,
        -0.30000000000000004,
        1 / 3,
        Number.MAX_SAFE_INTEGER,
        Number.MIN_VALUE,
        1.7976931348623157e308,
        16777217,
        0,
      ]
      await heartRate.recordMany(values.map((value, at) => ({ value, at })))
      assert.deepEqual(
        (await heartRate.range(everything)).map((o) => o.value),
        values
      )
    })

    test('round-trips text that looks like something else', async () => {
      const { mood } = await bind()
      const values = [
        '',
        ' ',
        'true',
        'false',
        'null',
        '123',
        '"quoted"',
        '{"a":1}',
        '[]',
        '2026-01-02T03:04:05.000Z',
        'a\0b',
        "it's 🐥\n",
      ]
      const ids = values.map((value, i) => (value.trim() ? value : `blank${i}`))
      await mood.recordMany(
        values.map((value, at) => ({ value, at, id: ids[at] }))
      )
      const read = await mood.range(everything)
      assert.deepEqual(
        read.map((o) => o.value),
        values
      )
      assert.deepEqual(
        read.map((o) => o.id),
        ids
      )
      assert.equal((await mood.at(0))!.value, '')
    })

    test('aggregates numbers by window', async () => {
      const { heartRate } = await bind()
      await heartRate.recordMany([
        { value: 10, at: 0 },
        { value: 20, at: HOUR - 1 },
        { value: 40, at: HOUR },
        // The third window is empty and is left out.
        { value: 7, at: 3 * HOUR },
      ])
      const expected = {
        count: [2, 1, 1],
        sum: [30, 40, 7],
        avg: [15, 40, 7],
        min: [10, 40, 7],
        max: [20, 40, 7],
      } as const
      for (const [aggregation, values] of Object.entries(expected)) {
        assert.deepEqual(
          await heartRate.aggregate({
            from: 0,
            to: 4 * HOUR,
            interval: '1h',
            aggregation: aggregation as keyof typeof expected,
          }),
          [0, 1, 3].map((hour, i) => ({
            start: hour * HOUR,
            end: (hour + 1) * HOUR,
            value: values[i],
          })),
          aggregation
        )
      }
    })

    test('aligns windows to the epoch, before 1970 too', async () => {
      const { heartRate } = await bind()
      await heartRate.recordMany(
        [-61_000, -60_000, -59_999, -1, 0, 1].map((at) => ({ value: 1, at }))
      )
      assert.deepEqual(
        await heartRate.aggregate({
          from: -120_000,
          to: 60_000,
          interval: '1m',
          aggregation: 'count',
        }),
        [
          { start: -120_000, end: -60_000, value: 1 },
          { start: -60_000, end: 0, value: 3 },
          { start: 0, end: 60_000, value: 2 },
        ]
      )
    })

    test('averages large values without overflowing on the way', async () => {
      const { heartRate } = await bind()
      await heartRate.recordMany([
        { value: 1e160, at: 0 },
        { value: 2e160, at: 1 },
      ])
      const [window] = await heartRate.aggregate({
        from: 0,
        to: 10,
        interval: 10,
        aggregation: 'avg',
      })
      assert.equal(window!.value, 1.5e160)
    })

    test('refuses a total no double holds', async () => {
      const { heartRate } = await bind()
      await heartRate.recordMany(
        [0, 1].map((at) => ({ value: Number.MAX_VALUE, at }))
      )
      for (const aggregation of ['sum', 'avg'] as const) {
        await assert.rejects(
          heartRate.aggregate({
            from: 0,
            to: 10,
            interval: 10,
            aggregation,
          }),
          RangeError,
          aggregation
        )
      }
    })

    test('aligns windows as wide as the safe integers allow', async () => {
      const { heartRate } = await bind()
      const width = Number.MAX_SAFE_INTEGER
      await heartRate.recordMany([-1, 2].map((at) => ({ value: 1, at })))
      assert.deepEqual(
        await heartRate.aggregate({
          from: -10,
          to: 10,
          interval: width,
          aggregation: 'count',
        }),
        [
          { start: -width, end: 0, value: 1 },
          { start: 0, end: width, value: 1 },
        ]
      )
    })

    test('refuses a window starting before the safe integers', async () => {
      const { heartRate } = await bind()
      const from = Number.MIN_SAFE_INTEGER
      await heartRate.record(1, { at: from })
      await assert.rejects(
        heartRate.aggregate({
          from,
          to: from + 10,
          interval: Number.MAX_SAFE_INTEGER - 1,
          aggregation: 'count',
        }),
        { name: 'RangeError', message: /starts before the safe integers/ }
      )
    })

    test('counts only the readings inside the range in an edge window', async () => {
      const { heartRate } = await bind()
      await heartRate.recordMany(
        [0, 99, 100, 150, 199, 200].map((at) => ({ value: at, at }))
      )
      assert.deepEqual(
        await heartRate.aggregate({
          from: 99,
          to: 199,
          interval: 100,
          aggregation: 'sum',
        }),
        [
          { start: 0, end: 100, value: 99 },
          { start: 100, end: 200, value: 250 },
        ]
      )
    })

    test('understands each interval unit', async () => {
      const { heartRate } = await bind()
      await heartRate.record(1, { at: 90_061_001 })
      for (const [interval, width] of [
        ['1s', 1_000],
        ['15m', 900_000],
        ['1h', HOUR],
        ['1d', 24 * HOUR],
        [7, 7],
      ] as const) {
        const [window] = await heartRate.aggregate({
          ...everything,
          interval,
          aggregation: 'count',
        })
        assert.equal(window!.end - window!.start, width)
        assert.equal(window!.start % width, 0)
      }
      for (const interval of [0, -1, 1.5, '1w', '0s', '1.5h', 'h', '']) {
        await assert.rejects(
          heartRate.aggregate({
            ...everything,
            interval: interval as any,
            aggregation: 'count',
          }),
          RangeError,
          String(interval)
        )
      }
    })

    test('only counts text', async () => {
      const { mood } = await bind()
      await mood.recordMany([
        { value: '1', at: 0 },
        { value: '', at: 1 },
      ])
      assert.deepEqual(
        await mood.aggregate({
          from: 0,
          to: 10,
          interval: 10,
          aggregation: 'count',
        }),
        [{ start: 0, end: 10, value: 2 }]
      )
      for (const aggregation of ['sum', 'avg', 'min', 'max', 'median']) {
        await assert.rejects(
          mood.aggregate({
            from: 0,
            to: 10,
            interval: 10,
            aggregation: aggregation as any,
          }),
          TypeError,
          aggregation
        )
      }
    })

    test('refuses to read a series as another kind', async () => {
      const service = await create()
      const before = defineTimeSeries({
        name: 'n',
        series: { s: { value: 'string' } },
      })
      await before.use(service, 'x').s.record('12', { at: 1 })
      const after = defineTimeSeries({
        name: 'n',
        series: { s: { value: 'number' } },
      }).use(service, 'x').s
      await assert.rejects(after.latest(), TypeError)
      await assert.rejects(after.at(1), TypeError)
      await assert.rejects(after.range(everything), TypeError)
      for (const aggregation of ['count', 'sum'] as const) {
        await assert.rejects(
          after.aggregate({ ...everything, interval: 10, aggregation }),
          TypeError
        )
      }
    })

    test('removes a half-open range, or the whole series', async () => {
      const { heartRate } = await bind()
      const fill = () =>
        heartRate.recordMany(
          [0, 1, 2, 3, 4].map((at) => ({ value: at, at, id: `${at}` }))
        )
      const left = async () =>
        (await heartRate.range(everything)).map((o) => o.at)
      await fill()
      assert.equal(await heartRate.remove({ from: 2, to: 2 }), 0)
      assert.equal(await heartRate.remove({ from: 1, to: 3 }), 2)
      assert.deepEqual(await left(), [0, 3, 4])
      assert.equal(await heartRate.remove({ from: 4 }), 1)
      assert.equal(await heartRate.remove({ to: 3 }), 1)
      assert.deepEqual(await left(), [3])
      assert.equal(await heartRate.remove(), 1)
      // A removed id can be recorded again.
      assert.equal(await fill(), 5)
    })

    test('removes a whole scope, including series no longer declared', async () => {
      const service = await create()
      const series = health.bind(service)
      const old = defineTimeSeries({
        name: 'health',
        series: { retired: { value: 'number' } },
      }).use(service, 'ada').retired
      await old.record(1)
      await series.scope('ada').heartRate.record(1)
      await series.scope('ada').mood.record('ok')
      await series.scope('bob').mood.record('ok')
      assert.equal(await series.removeScope('ada'), 3)
      assert.equal(await series.removeScope('ada'), 0)
      assert.equal(await old.latest(), undefined)
      assert.equal(await series.scope('ada').mood.latest(), undefined)
      assert.equal((await series.scope('bob').mood.latest())!.value, 'ok')
    })

    test('a reader reads and cannot write', async () => {
      const service = await create()
      await health.use(service, 'ada').heartRate.record(1, { at: 1 })
      const { heartRate } = health.bind(service).reader('ada')
      assert.deepEqual(Object.keys(heartRate).sort(), [
        'aggregate',
        'at',
        'latest',
        'range',
      ])
      assert.ok(Object.isFrozen(heartRate))
      assert.equal((await heartRate.latest())!.value, 1)
      assert.equal((await heartRate.range(everything)).length, 1)
    })

    test('rejects an empty scope', async () => {
      const service = await create()
      const series = health.bind(service)
      for (const scope of ['', '  ']) {
        assert.throws(() => series.scope(scope), TypeError)
        assert.throws(() => series.reader(scope), TypeError)
        await assert.rejects(series.removeScope(scope), TypeError)
      }
    })

    describe('catalog', () => {
      const reading = [{ at: 1, id: 'a', value: 1 }]
      const held = async (t: { skip(reason: string): void }) => {
        const service = await create()
        if (!service.catalog) t.skip('this provider has no catalog')
        return { service, catalog: service.catalog }
      }
      const spell = ({ name, scope }: { name: string; scope: string }) =>
        JSON.stringify([name, scope])

      test('pages through every name and scope once', async (t) => {
        const { service, catalog } = await held(t)
        if (!catalog) return
        assert.deepEqual(await catalog.scopes({ limit: 10 }), [])
        const expected = ['health', 'Health', 'true', '%'].flatMap((name) =>
          ['ada', 'Ada', 'a"b', 'é', '🐥', '1'].map((scope) => ({
            name,
            scope,
          }))
        )
        for (const key of expected) {
          for (const series of ['pulse', 'mood']) {
            await service.record({ ...key, series }, reading)
          }
        }
        const whole = await catalog.scopes({ limit: 100 })
        assert.deepEqual(whole.map(spell).sort(), expected.map(spell).sort())
        const paged: TimeSeriesScopeKey[] = []
        let after: TimeSeriesScopeKey | undefined
        do {
          const page = await catalog.scopes({ after, limit: 5 })
          assert.ok(page.length <= 5)
          paged.push(...page)
          after = page.at(-1)
        } while (after)
        assert.deepEqual(paged, whole)
        // Scopes of one name stay together.
        const names = whole.map((key) => key.name)
        assert.deepEqual(
          names.filter((name, i) => name !== names[i - 1]).length,
          4
        )
        assert.deepEqual(
          await catalog.scopes({ name: 'health', limit: 100 }),
          whole.filter((key) => key.name === 'health')
        )
      })

      test('lists the series of one scope, and forgets removed ones', async (t) => {
        const { service, catalog } = await held(t)
        if (!catalog) return
        const ada = { name: 'health', scope: 'ada' }
        for (const series of ['pulse', 'mood', 'true']) {
          await service.record({ ...ada, series }, reading)
        }
        await service.record(
          { name: 'health', scope: 'bob', series: 'x' },
          reading
        )
        await service.record(
          { name: 'other', scope: 'ada', series: 'y' },
          reading
        )
        assert.deepEqual((await catalog.series(ada)).sort(), [
          'mood',
          'pulse',
          'true',
        ])
        await service.remove({ ...ada, series: 'mood' }, {})
        assert.deepEqual((await catalog.series(ada)).sort(), ['pulse', 'true'])
        await service.removeScope('health', 'ada')
        assert.deepEqual(await catalog.series(ada), [])
        assert.deepEqual(await catalog.scopes({ name: 'health', limit: 10 }), [
          { name: 'health', scope: 'bob' },
        ])
      })
    })

    for (const field of ['name', 'scope', 'series'] as const) {
      test(`isolates the same ids and times in another ${field}`, async () => {
        const service = await create()
        const mine: TimeSeriesKey = { name: 'n', scope: 's', series: 'a' }
        const bindKey = ({ name, scope, series }: TimeSeriesKey) =>
          defineTimeSeries({
            name,
            series: { [series]: { value: 'number' } },
          }).bind(service)
        const series = (key: TimeSeriesKey) =>
          bindKey(key).scope(key.scope)[key.series]!
        // Values that would collide if a key were joined into one string.
        for (const other of ['other', 'S', `${mine[field]}"`, '%', 'true']) {
          const theirs = { ...mine, [field]: other }
          const [a, b] = [series(mine), series(theirs)]
          await a.remove()
          await b.remove()
          assert.equal(await a.record(1, { at: 5, id: 'same' }), true)
          assert.equal(await b.record(2, { at: 5, id: 'same' }), true)
          await b.record(3, { at: 9, id: 'theirs' })
          assert.equal((await a.latest())!.value, 1)
          assert.equal((await a.at(100))!.value, 1)
          assert.deepEqual(
            (await a.range(everything)).map((o) => o.value),
            [1]
          )
          assert.deepEqual(
            await a.aggregate({
              from: 0,
              to: 10,
              interval: 10,
              aggregation: 'sum',
            }),
            [{ start: 0, end: 10, value: 1 }]
          )
          assert.equal(await a.record(4, { at: 6, id: 'theirs' }), true)
          assert.equal(await a.recordMany([{ value: 9, at: 7, id: 'same' }]), 0)
          assert.equal(await a.remove({ from: 0, to: 6 }), 1)
          assert.equal((await b.range(everything)).length, 2)
          assert.equal(await a.remove(), 1)
          assert.equal((await b.range(everything)).length, 2)
          if (field !== 'series') {
            await a.record(1)
            assert.equal(await bindKey(mine).removeScope(mine.scope), 1)
            assert.equal((await b.range(everything)).length, 2)
          }
        }
      })
    }
  })
}
