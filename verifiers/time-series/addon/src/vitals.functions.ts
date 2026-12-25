import { pikkuSessionlessFunc } from '#pikku/addon/function'

export const recordPulse = pikkuSessionlessFunc<
  { patient: string; bpm: number },
  { pulse: number | null; names: string[] }
>({
  expose: true,
  // Looks for a definition it does not declare.
  dynamicServices: ['timeSeries'],
  func: async ({ timeSeries }, { patient, bpm }) => {
    const { pulse } = timeSeries.vitals.scope(patient)
    await pulse.record(bpm, { id: 'first', at: 1000 })
    return {
      pulse: (await pulse.latest())?.value ?? null,
      // What the addon sees by name: its own definition and none of the app's.
      names: Object.keys(timeSeries).filter(
        (name) =>
          name in timeSeries && Reflect.get(timeSeries, name) !== undefined
      ),
    }
  },
})

export const assignClinician = pikkuSessionlessFunc<
  { patient: string; clinician: string },
  { patients: string[] }
>({
  expose: true,
  func: async ({ graph }, { patient, clinician }) => {
    const care = graph.care
    const { sees } = care.scope(patient)
    const who = care.node('clinician', clinician)
    await sees.connect(who, care.node('patient', patient))
    return { patients: (await sees.outgoing(who)).map((node) => node.id) }
  },
})
