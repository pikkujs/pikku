import { pikkuSessionlessFunc } from '#pikku/addon/function'

export const recordPulse = pikkuSessionlessFunc<
  { patient: string; bpm: number },
  { pulse: number | null }
>({
  expose: true,
  func: async ({ timeSeries }, { patient, bpm }) => {
    const { pulse } = timeSeries.vitals.scope(patient)
    await pulse.record(bpm, { id: 'first', at: 1000 })
    return { pulse: (await pulse.latest())?.value ?? null }
  },
})
