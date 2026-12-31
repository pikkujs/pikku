import { UnauthorizedError } from '#pikku/error'
import { pikkuFunc } from '#pikku/function'

const owner = (userId: string | undefined) => {
  if (!userId) throw new UnauthorizedError('Missing time series owner')
  return userId
}

export const recordWellbeing = pikkuFunc<
  { id: string; at: number; heartRate: number; mood: string },
  { added: boolean }
>({
  expose: true,
  func: async ({ timeSeries }, { id, at, heartRate, mood }, { session }) => {
    const series = timeSeries.wellbeing.scope(owner(session.userId))
    const added = await series.heartRate.record(heartRate, { at, id })
    await series.mood.record(mood, { at, id })
    return { added }
  },
})

export const readWellbeing = pikkuFunc<
  { from: number; to: number },
  { heartRates: number[]; average: number[]; mood: string | null }
>({
  expose: true,
  readonly: true,
  func: async ({ timeSeries }, { from, to }, { session }) => {
    const series = timeSeries.wellbeing.reader(owner(session.userId))
    const readings = await series.heartRate.range({ from, to })
    const windows = await series.heartRate.aggregate({
      from,
      to,
      interval: '1h',
      aggregation: 'avg',
    })
    const mood = await series.mood.latest()
    return {
      heartRates: readings.map((reading) => reading.value),
      average: windows.map((window) => window.value),
      mood: mood?.value ?? null,
    }
  },
})

export const forgetWellbeing = pikkuFunc<void, { removed: number }>({
  expose: true,
  func: async ({ timeSeries }, _, { session }) => ({
    removed: await timeSeries.wellbeing.removeScope(owner(session.userId)),
  }),
})
