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
  { patients: string[]; covered: boolean[]; removed: boolean[] }
>({
  expose: true,
  func: async ({ graph }, { patient, clinician }) => {
    const care = graph.care
    const { sees } = care.scope(patient)
    const who = care.node('clinician', clinician)
    const whom = care.node('patient', patient)
    await sees.connect(who, whom)
    // A shift recorded after it began, read as it was and as it was known.
    const { covers } = graph.shifts.scope(patient)
    await covers.connect(who, whom, { at: 1000 })
    const knownAt = Date.now()
    const covered = [
      await covers.at(999).has(who, whom),
      await covers.at(2000, { knownAt }).has(who, whom),
      await covers.at(2000, { knownAt: 0 }).has(who, whom),
    ]
    // @ts-expect-error an ordinary graph has no history to remove from
    void care.anonymise
    return {
      patients: (await sees.outgoing(who)).map((node) => node.id),
      covered,
      removed: [
        await graph.shifts.anonymise(patient, who),
        await covers.has(who, whom),
        await graph.shifts.erase(patient, whom),
        await graph.shifts.erase(patient, whom),
      ],
    }
  },
})
