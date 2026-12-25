import { pikkuSessionlessFunc } from '#pikku/addon/function'

export const recordPulse = pikkuSessionlessFunc<
  { patient: string; bpm: number },
  { pulse: number | null; seesApp: boolean }
>({
  expose: true,
  // Looks for a definition it does not declare.
  dynamicServices: ['timeSeries'],
  func: async ({ timeSeries }, { patient, bpm }) => {
    const { pulse } = timeSeries.vitals.scope(patient)
    await pulse.record(bpm, { id: 'first', at: 1000 })
    return {
      pulse: (await pulse.latest())?.value ?? null,
      // The app's definitions are not the addon's.
      seesApp:
        'health' in timeSeries ||
        Reflect.get(timeSeries, 'health') !== undefined,
    }
  },
})
