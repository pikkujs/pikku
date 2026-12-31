import {
  pikkuFeature,
  pikkuScenario,
  pikkuScenarioStep,
} from '#pikku/scenarios'

/**
 * A setup step: runs in the scenario process, needs no virtual user, and is
 * never an RPC of the app.
 */
export const hasTwoNumbers = pikkuScenarioStep<
  { label: string },
  { a: number; b: number }
>({
  name: 'hasTwoNumbers',
  description: 'has two numbers to add',
  default: async (_services, { label }) =>
    label === 'pair' ? { a: 4, b: 6 } : { a: 0, b: 0 },
})

/** A check step: also local, and the one that fails the scenario. */
export const seesTheSum = pikkuScenarioStep<
  { sum: number; expected: number },
  { sum: number }
>({
  name: 'seesTheSum',
  description: 'sees the sum it expected',
  default: async (_services, { sum, expected }) => {
    if (sum !== expected) throw new Error(`expected ${expected}, got ${sum}`)
    return { sum }
  },
})

/**
 * given and then run their scenario steps in the scenario process, with no
 * virtual user; only the app call between them goes out as one.
 */
export const localStepsScenario = pikkuScenario({
  title: 'Local setup and check steps (scenario)',
  tags: ['scenario', 'local-steps'],
  func: async (_services, _input, { scenario, virtualUsers }) => {
    const pair = await scenario.given('two numbers', 'hasTwoNumbers', {
      label: 'pair',
    })
    const added = await scenario.do(
      'ada adds them',
      'addNumbers',
      { a: pair.a, b: pair.b },
      { virtualUser: virtualUsers.ada }
    )
    await scenario.then('the sum is ten', 'seesTheSum', {
      sum: added.sum,
      expected: 10,
    })
  },
})

export const onlyLocalStepsScenario = pikkuScenario<void, { sum: number }>({
  title: 'Only local steps (scenario)',
  tags: ['scenario', 'local-steps'],
  func: async (_services, _data, { scenario }) => {
    const pair = await scenario.given('a pair', 'hasTwoNumbers', {
      label: 'pair',
    })
    await scenario.then('the pair sums to ten', 'seesTheSum', {
      sum: pair.a + pair.b,
      expected: 10,
    })
    return { sum: pair.a + pair.b }
  },
})

export const localStepsFeature = pikkuFeature({
  name: 'Local steps',
  description: 'Setup and check steps run locally, between virtual user calls',
  tags: ['local-steps'],
  scenarios: [localStepsScenario, onlyLocalStepsScenario],
})
