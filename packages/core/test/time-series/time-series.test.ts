import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  defineTimeSeries,
  InMemoryTimeSeriesService,
  type TimeSeriesObservation,
} from '../../src/time-series/index.js'
import { observationId } from '../../src/time-series/observation-id.js'
import { getOrCreatePackageSingletonServices } from '../../src/wirings/addon/addon-runner.js'
import { pikkuState, resetPikkuState } from '../../src/pikku-state.js'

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

describe('addon time series', () => {
  test('are bound over the services an addon without a factory gets', async () => {
    resetPikkuState()
    const host = {
      logger: console,
      timeSeries: new InMemoryTimeSeriesService(),
    }
    let bound = 0
    pikkuState(
      'readings-addon',
      'package',
      'bindNamedServices',
      (services: any) => {
        bound++
        return { ...services, marker: true }
      }
    )
    const first: any = await getOrCreatePackageSingletonServices(
      'readings-addon',
      host as any
    )
    const second = await getOrCreatePackageSingletonServices(
      'readings-addon',
      host as any
    )
    assert.equal(first.marker, true)
    assert.equal(second.timeSeries, first.timeSeries)
    assert.equal(bound, 1)
  })

  test('are bound over what an addon factory builds', async () => {
    resetPikkuState()
    const host = {
      logger: console,
      timeSeries: new InMemoryTimeSeriesService(),
    }
    pikkuState('readings-addon', 'package', 'factories', {
      createSingletonServices: async () => ({ logger: console }) as any,
    })
    pikkuState(
      'readings-addon',
      'package',
      'bindNamedServices',
      (services: any, from: any) => ({
        ...services,
        timeSeries: from.timeSeries,
      })
    )
    const services = await getOrCreatePackageSingletonServices(
      'readings-addon',
      host as any
    )
    assert.equal(services.timeSeries, host.timeSeries)
  })
})
