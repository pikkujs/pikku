import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  defineTimeSeries,
  InMemoryTimeSeriesService,
  type TimeSeriesObservation,
} from '../../src/time-series/index.js'
import { observationId } from '../../src/time-series/observation-id.js'

const health = defineTimeSeries({
  name: 'health',
  description: 'What a person measures',
  series: {
    heartRate: { value: 'number', unit: 'bpm' },
    mood: { value: 'string' },
  },
})

// Compiled by the type tests; the calls in it must not compile.
export async function typed(service: InMemoryTimeSeriesService) {
  const { heartRate, mood } = health.use(service, 'ada')
  const numbers: TimeSeriesObservation<number>[] = await heartRate.range({
    from: 0,
    to: 1,
  })
  const text: string | undefined = (await mood.latest())?.value
  await heartRate.aggregate({
    from: 0,
    to: 1,
    interval: '15m',
    aggregation: 'avg',
  })
  await mood.aggregate({
    from: 0,
    to: 1,
    interval: 1000,
    aggregation: 'count',
  })
  // @ts-expect-error a heart rate is a number
  await heartRate.record('72')
  // @ts-expect-error a mood is text
  await mood.recordMany([{ value: 1, at: 1 }])
  // @ts-expect-error text cannot be averaged
  await mood.aggregate({ from: 0, to: 1, interval: 1, aggregation: 'avg' })
  // @ts-expect-error there are no calendar units
  await mood.aggregate({ from: 0, to: 1, interval: '1w', aggregation: 'count' })
  // @ts-expect-error a range needs both ends
  await heartRate.range({ from: 0 })
  const reader = health.bind(service).reader('ada')
  // @ts-expect-error a reader cannot write
  await reader.heartRate.record(1)
  // @ts-expect-error a reader cannot remove
  await reader.mood.remove()
  // @ts-expect-error the definition has no such series
  health.use(service, 'ada').steps
  return { numbers, text }
}

describe('defineTimeSeries', () => {
  test('refuses a definition it cannot type', () => {
    for (const definition of [
      { name: '', series: {} },
      { name: 'x', series: { '': { value: 'number' } } },
      { name: 'x', series: { a: { value: 'boolean' } } },
    ]) {
      assert.throws(() => defineTimeSeries(definition as any), TypeError)
    }
  })

  test('only populated windows require a representable end timestamp', async () => {
    const { heartRate } = health.use(new InMemoryTimeSeriesService(), 'ada')
    const range = {
      from: Number.MAX_SAFE_INTEGER - 1,
      to: Number.MAX_SAFE_INTEGER,
      aggregation: 'count' as const,
    }
    assert.deepEqual(await heartRate.aggregate({ ...range, interval: 3 }), [])
    await heartRate.recordMany([{ at: range.from, value: 76 }])
    const [window] = await heartRate.aggregate({ ...range, interval: 1 })
    assert.equal(window!.end, range.to)
    await assert.rejects(
      heartRate.aggregate({ ...range, interval: 3 }),
      RangeError
    )
  })

  test('refuses to return a total no number holds', async () => {
    const { heartRate } = health.use(new InMemoryTimeSeriesService(), 'ada')
    await heartRate.recordMany(
      [1, 2].map((at) => ({ value: Number.MAX_VALUE, at }))
    )
    await assert.rejects(
      heartRate.aggregate({
        from: 0,
        to: 10,
        interval: 10,
        aggregation: 'sum',
      }),
      RangeError
    )
  })

  test('stores negative zero as zero', async () => {
    const { heartRate } = health.use(new InMemoryTimeSeriesService(), 'ada')
    await heartRate.record(-0)
    assert.ok(Object.is((await heartRate.latest())!.value, 0))
  })

  test('generates ids that sort in the order they were made', () => {
    const ids = Array.from({ length: 10_000 }, observationId)
    assert.deepEqual([...ids].sort(), ids)
    assert.equal(new Set(ids).size, ids.length)
  })
})
