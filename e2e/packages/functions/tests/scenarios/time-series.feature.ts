import { pikkuFeature, pikkuScenario, pikkuScenarioStep } from '#pikku/scenario'

export const expectsWellbeing = pikkuScenarioStep<
  {
    actual: { heartRates: number[]; average: number[]; mood: string | null }
    heartRates: number[]
    average: number[]
    mood: string | null
  },
  void
>({
  name: 'expectsWellbeing',
  description: 'Checks the exact readings, hourly averages and latest mood',
  default: async (_services, { actual, ...expected }) => {
    const got = JSON.stringify([actual.heartRates, actual.average, actual.mood])
    const want = JSON.stringify([
      expected.heartRates,
      expected.average,
      expected.mood,
    ])
    if (got !== want) throw new Error(`Expected ${want}, got ${got}`)
  },
})

const day = { from: 0, to: 86_400_000 }

export const privateReadingsScenario = pikkuScenario<void, void>({
  title: 'Each person records and reads only their own readings',
  tags: ['scenario', 'time-series'],
  func: async (_services, _data, { scenario, virtualUsers }) => {
    const morning = await scenario.given('a morning reading', 'mintsUniqueId')
    const later = await scenario.given('a later reading', 'mintsUniqueId')
    await scenario.do('the owner starts clean', 'forgetWellbeing', null, {
      virtualUser: virtualUsers.admin,
    })
    await scenario.do('so does the other user', 'forgetWellbeing', null, {
      virtualUser: virtualUsers.guest,
    })

    await scenario.do(
      'the owner records a later reading first',
      'recordWellbeing',
      { id: later.id, at: 120_000, heartRate: 80, mood: 'busy' },
      { virtualUser: virtualUsers.admin }
    )
    await scenario.do(
      'then an earlier one',
      'recordWellbeing',
      { id: morning.id, at: 60_000, heartRate: 60, mood: 'calm' },
      { virtualUser: virtualUsers.admin }
    )
    await scenario.do(
      'and retries it',
      'recordWellbeing',
      { id: morning.id, at: 60_000, heartRate: 60, mood: 'calm' },
      { virtualUser: virtualUsers.admin }
    )
    await scenario.do(
      'the other user records with the same id and time',
      'recordWellbeing',
      { id: morning.id, at: 60_000, heartRate: 100, mood: 'tired' },
      { virtualUser: virtualUsers.guest }
    )

    const mine = await scenario.do(
      'the owner reads the day',
      'readWellbeing',
      day,
      { virtualUser: virtualUsers.admin }
    )
    await scenario.then('they see their own readings', 'expectsWellbeing', {
      actual: mine,
      heartRates: [60, 80],
      average: [70],
      mood: 'busy',
    })
    const theirs = await scenario.do(
      'the other user reads the day',
      'readWellbeing',
      day,
      { virtualUser: virtualUsers.guest }
    )
    await scenario.then('they see only theirs', 'expectsWellbeing', {
      actual: theirs,
      heartRates: [100],
      average: [100],
      mood: 'tired',
    })

    await scenario.do('the owner forgets', 'forgetWellbeing', null, {
      virtualUser: virtualUsers.admin,
    })
    const gone = await scenario.do(
      'the owner reads again',
      'readWellbeing',
      day,
      { virtualUser: virtualUsers.admin }
    )
    await scenario.then('nothing is left', 'expectsWellbeing', {
      actual: gone,
      heartRates: [],
      average: [],
      mood: null,
    })
    const kept = await scenario.do(
      'the other user reads again',
      'readWellbeing',
      day,
      { virtualUser: virtualUsers.guest }
    )
    await scenario.then('their reading is kept', 'expectsWellbeing', {
      actual: kept,
      heartRates: [100],
      average: [100],
      mood: 'tired',
    })
    await scenario.do('the other user forgets', 'forgetWellbeing', null, {
      virtualUser: virtualUsers.guest,
    })
  },
})

export const timeSeriesFeature = pikkuFeature({
  name: 'Private time series',
  description: 'Record and read numbers and text across authenticated requests',
  tags: ['time-series'],
  scenarios: [privateReadingsScenario],
})
