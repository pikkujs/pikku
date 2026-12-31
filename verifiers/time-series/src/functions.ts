import { pikkuSessionlessFunc } from '#pikku/function'
import { wireAddon } from '#pikku/addon'

wireAddon({ name: 'clinic', package: '@pikku/verifier-time-series-addon' })

export const recordHealth = pikkuSessionlessFunc<
  { user: string; heartRate: number; mood: string },
  {
    average: number
    mood: string | null
    pulse: number | null
    names: string[]
    patients: string[]
    covered: boolean[]
    removed: boolean[]
  }
>({
  expose: true,
  func: async ({ timeSeries }, { user, heartRate, mood }, { rpc }) => {
    const series = timeSeries.health.scope(user)
    await series.heartRate.record(heartRate, { at: 1000 })
    await series.mood.record(mood, { at: 1000 })
    const { pulse, names } = await rpc.invoke('clinic:recordPulse', {
      patient: user,
      bpm: heartRate,
    })
    const { patients, covered, removed } = await rpc.invoke(
      'clinic:assignClinician',
      { patient: user, clinician: 'dr-lin' }
    )
    const reader = timeSeries.health.reader(user)
    const [window] = await reader.heartRate.aggregate({
      from: 0,
      to: 3600000,
      interval: '1h',
      aggregation: 'avg',
    })
    return {
      average: window!.value,
      mood: (await reader.mood.latest())?.value ?? null,
      pulse,
      names,
      patients,
      covered,
      removed,
    }
  },
})
